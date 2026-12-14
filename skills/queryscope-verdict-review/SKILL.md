---
name: queryscope-verdict-review
description: Review settled and in-flight SEO experiments in QueryScope, read recrawl-gated Difference-in-Differences (DiD) verdicts against placebo false-positive rates, close ready changes, and summarize what actually moved clicks. Use when the user asks how their SEO changes performed, wants to review verdicts, or asks what settled in QueryScope.
---

# QueryScope Verdict Review

Read the causal scoreboard honestly, close settled experiments, and turn real outcomes into the next iteration.

## Step 1: Pull Ready and Open Changes + Placebo Calibration

1. Resolve `site_id`:
   - MCP: `sites(action="list")`
   - REST: `GET /v2/sites`
2. List ready single-URL changes and ready multi-URL experiments (settled and awaiting review):
   - MCP: `changes(site_id=SITE_ID, action="list", status="ready", limit=50)` and `changes(site_id=SITE_ID, action="experiment_list", status="ready", limit=50)`
   - REST: `GET /v2/sites/{SITE_ID}/changes?status=ready&limit=50` and `GET /v2/sites/{SITE_ID}/experiments?status=ready&limit=50`
3. Also list currently active changes (`waiting_crawl` and `settling`) to check for stalled recrawls:
   - MCP: `changes(site_id=SITE_ID, action="list", status="waiting_crawl")` and `status="settling"`
4. Check the site's empirical false-positive rate:
   - MCP: `changes(site_id=SITE_ID, action="placebo")`
   - REST: `GET /v2/sites/{SITE_ID}/placebo`

## Step 2: Inspect Full DiD Verdicts for Each Ready Change

For each single-URL change in `status="ready"`:
- MCP: `changes(site_id=SITE_ID, action="get", change_id=CHANGE_ID)`
- REST: `GET /v2/sites/{SITE_ID}/changes/{CHANGE_ID}`

For each multi-URL experiment in `status="ready"`:
- MCP: `changes(site_id=SITE_ID, action="experiment_get", experiment_id=EXP_ID)`
- REST: `GET /v2/sites/{SITE_ID}/experiments/{EXP_ID}` (check `did_lift_pct`, `permutation_p_value`, and `observed_mde_pct_80_power`)

Read every field carefully:
- `verdict`, `confidence`, and `reason`: `unreadable` is an honest outcome, never spin it as a win. Check `reason` to distinguish `insufficient_signal` / `unstable_baseline` (volume too thin or noisy), `google_core_update_overlap` (`confounded_by_google_update: true`, see `google_updates_overlap`), and `unread_release` (no Googlebot recrawl within 56 days).
- `seen_on` vs `changed_at` (how long Google took to recrawl)
- Rest-of-site click DiD control and rank-band control figures
- `outside_edits` (whether unrelated edits contaminated the window)
- `prediction` and `brier_score` (how calibrated the ex-ante forecast was)
- Compare any claimed positive verdict against the site's `placebo` false-positive rate.

## Step 3: Close Reviewed Changes (With User Confirmation)

When the user approves closing a `ready` change or experiment (freezes the verdict snapshot and clears the review queue):
- Single-URL MCP: `changes(site_id=SITE_ID, action="update", change_id=CHANGE_ID, update_action="close", note="Reviewed verdict")`
- Single-URL REST: `PATCH /v2/sites/{SITE_ID}/changes/{CHANGE_ID}` with `{"action": "close", "note": "Reviewed verdict"}`
- Experiment MCP: `changes(site_id=SITE_ID, action="experiment_update", experiment_id=EXP_ID, update_action="close")`
- Experiment REST: `PATCH /v2/sites/{SITE_ID}/experiments/{EXP_ID}` with `{"action": "close"}`

If an open change or experiment in `waiting_crawl` was reverted or deployed in error, use `update_action="cancel"` (releases all child locks atomically for experiments).

## Step 4: Check Recent Unread Events (Optional)

If the workflow does not use a webhook receiver, poll `/v2/events` for `change.settled`, `experiment.settled`, `page.deindexed`, `site.volatility_alert`, or `ai.citation_lost`:
- MCP: `webhooks(action="events", site_id=SITE_ID, events=["change.settled", "experiment.settled", "page.deindexed", "site.volatility_alert"])`
- REST: `GET /v2/events?site_id={SITE_ID}&type=change.settled,experiment.settled,page.deindexed,site.volatility_alert`

## Output Format

Present a concise scoreboard table:
- `page_url` | `change_type` | `seen_on` | `verdict` | `DiD delta` | `outside_edits` | `brier_score`

Follow with:
1. **Noise check:** site placebo FPR and whether any Google ranking update overlapped the window.
2. **What to keep, revert, or leave alone:** concrete next call per page (for `unreadable`, say "too thin to call" rather than guessing).
3. **Stalled recrawls:** any `waiting_crawl` changes waiting > 14 days (offer to run `indexing(action="inspect")` or `indexing(action="ping")`).

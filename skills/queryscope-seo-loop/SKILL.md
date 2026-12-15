---
name: queryscope-seo-loop
description: Run a complete, lock-safe SEO improvement loop using QueryScope. Pulls the site brief, skips locked URLs under active measurement, inspects a target page dossier, proposes or applies one focused edit, and logs the change with an ex-ante prediction so QueryScope tracks recrawl and causal DiD lift. Use when the user asks to run an SEO loop, find and fix SEO anomalies, optimize pages with QueryScope, or check what SEO work to ship next.
---

# QueryScope SEO Loop

Run one disciplined SEO experiment cycle backed by QueryScope's search warehouse, settling locks, and recrawl-gated causal scoreboard.

## Prerequisites

- Either the QueryScope MCP server (`https://mcp.queryscope.dev/mcp`) is connected, OR `QUERYSCOPE_API_KEY` (`qs_live_...`) is set in the environment for REST calls to `https://api.queryscope.dev`.
- If neither is configured, stop and tell the user to run:
  ```bash
  # Interactive OAuth 2.1 (recommended for local IDEs)
  claude mcp add --transport http queryscope https://mcp.queryscope.dev/mcp

  # Or headless Bearer key for CI/agents:
  # claude mcp add --transport http queryscope https://mcp.queryscope.dev/mcp --header "Authorization: Bearer qs_live_YOUR_KEY"
  ```
  Keys are created at `https://queryscope.dev/developers`.

## Hard Rules

1. **One change per unlocked URL.** Never edit a URL that has an active settling lock (`waiting_crawl` or `settling`) unless the user explicitly tells you to break the lock. If an unrelated edit lands on a locked URL, record it with `outside_edit` instead of logging a competing experiment.
2. **Page-level for volume, query-level for intent.** Use `overview` and `pages` for clicks, impressions, and deltas. Never sum `queries` rows into site or page totals (Google Search Console drops rare queries for privacy).
3. **Stop at the click.** Reason about indexation, impressions, CTR, position, clicks, and AI citations. Never claim an SEO edit will lift signups or revenue.
4. **Always send an `Idempotency-Key`** on mutating calls (`changes` log, `indexing` inspect/ping, `serp/read`, `ai-citations/probe`) so retries never duplicate records or burn BYOK credits.

## Step 1: Resolve the Site and Pull the Daily Brief

1. List connected sites and pick the matching `site_id`:
   - MCP: `sites(action="list")`
   - REST: `GET /v2/sites`
2. Pull the one-call brief (use `compact=true` and `exclude_locked=true` to save context tokens and hide already-locked URLs):
   - MCP: `search_data(site_id=SITE_ID, view="brief", window_days=28, limit=25, compact=true, exclude_locked=true)`
   - REST: `GET /v2/sites/{SITE_ID}/brief?window_days=28&limit=25&compact=true&exclude_locked=true`

From the brief, note:
- **Data freshness (`data_freshness`):** Check `stale_hours` and `cursors`. If `stale_hours > 48` or `cursors.gsc_pages.status === "error"`, stop and flag the sync issue instead of acting on stale telemetry.
- **Freeze signals (`freeze_signals`):** If `recommended_freeze` is true (`core_update_active` in `rolling_out`/`settling`, `spam_update_active`, or `volatility_triggered`), or `data_anomalies_count > 0`, pause high-risk edits and flag it first.
- **Active locks (`locks_summary` / `locks`):** Every URL currently in `waiting_crawl` or `settling`. Exclude these from candidate selection.
- **Placebo false-positive rate (FPR):** Note the site's calibrated noise floor.
- **Candidate signals:** `decaying_pages`, `ctr_outliers`, `cannibalization`, `lost_queries`, `indexing_issues`, and `ai_citation_gaps`.

## Step 2: Select One High-Signal Unlocked URL

Pick the single highest-impact **unlocked** URL (or present the top 3 candidates and let the user pick if they did not specify one):
- Favor pages with meaningful volume (>= 100 impressions in the 28-day window; thinner pages often settle `unreadable`).
- Verify the lock directly before touching the page:
  - MCP: `sites(action="locks", site_id=SITE_ID, page_url=TARGET_URL)`
  - REST: `GET /v2/sites/{SITE_ID}/locks?page_url={TARGET_URL}`

## Step 3: Pull the Page Dossier

Before reading code or drafting any edit, fetch the full dossier for the chosen URL:
- MCP: `search_data(site_id=SITE_ID, view="page_dossier", url=TARGET_URL, compact=true)`
- REST: `GET /v2/sites/{SITE_ID}/page-dossier?url={TARGET_URL}&compact=true`

Inspect:
- 28-day vs 90-day clicks, impressions, CTR, and position trend
- Top queries (alignment and intent)
- URL inspection state (`verdict`, `coverage_state`, `canonical_mismatch`, `rich_result_issues`)
- Recent changes and past verdicts on this URL (do not repeat a change that already failed)
- Stored SERP snapshots and AI citations (if BYOK providers are configured)

Optional: if you need live SERP/AIO context and the workspace has BYOK DataForSEO configured, check stored history first (`external_search(action="serp_history", ...)`) before spending a live call (`external_search(action="serp_read", ...)`). If BYOK is not configured, follow the `recovery_hint` and skip it cleanly.

## Step 4: Inspect the Live Page / Source and Run the 2-Stage Fact-Locked Draft

Do not jump straight from raw telemetry into editing copy. Split planning from writing so facts stay grounded and voice stays human:

1. **Stage 1 (Fact-Locked Plan, before writing prose):**
   - Read the actual source file (in the repo) or live page (in the CMS) for `TARGET_URL`.
   - Pick **one clear change type**: `title`, `copy`, `schema`, `internal_links`, `new_page`, `technical`, or `custom`.
   - Classify the page genre (`ctr_title_meta`, `alternative_comparison`, `how_to_guide`, `glossary_reference`, `editorial_refresh`, or `internal_link_edit`).
   - Lock the exact facts verified in the repo, live page, or dossier (`verified_facts_to_use`), list anything you must not guess (`forbidden_claims`), and note any existing caveats/disclaimers to keep intact (`preserve_verbatim`).
2. **Stage 2 (Genre-Matched Realization):**
   - Pull 1-2 short section examples from the site's best existing human-written pages in the **same genre** (do not anchor long-form guides or comparisons with transactional emails or generic templates).
   - Draft the smallest, sharpest edit from the Stage 1 plan. Avoid bold feature-colon-benefit list triplets (`**Label:** ...`), em/en dashes, and textbook filler intros.
   - For net-new structured pages (e.g. Markdown with YAML frontmatter or CMS/code data arrays), separate clean prose fields from file serialization so dates (`published` / `checked`) and syntax never break.
3. **4-Gate Binary Self-Check (before showing the diff):**
   - `fact_grounded`: zero invented numbers, prices, URLs, or rival specs?
   - `voice_human`: matches the site's human genre voice with zero AI cliches or spec-sheet triplets?
   - `scope_exact`: one change type on the exact unlocked `TARGET_URL`, no deleted disclaimers, no truncated text?
   - `format_clean`: valid markup/escaping and zero accidental `noindex`?
4. Show the exact diff and rationale, and get user confirmation before deploying or publishing (unless the user explicitly asked for autonomous execution).

## Step 5: Verify Live and Log the Change to Start the Recrawl Clock

Right after the change is deployed to production:
1. **Verify the live URL** before logging: confirm HTTP `200`, the updated title/markup renders, the canonical tag matches `TARGET_URL`, and no accidental `noindex` was introduced. If verification fails, roll back instead of logging.
2. Log the change in QueryScope:
- MCP:
  ```json
  changes(
    site_id=SITE_ID,
    action="log",
    page_url=TARGET_URL,
    change_type="title",
    summary="Rewrite title and H1 to match top non-brand query intent",
    target_queries=["query one", "query two"],
    prediction={ "direction": "improved", "probability": 0.65 },
    auto_ping_indexnow=true,
    idempotency_key="seo-loop-YYYYMMDD-<slug>"
  )
  ```
- REST: `POST /v2/sites/{SITE_ID}/changes` with header `Idempotency-Key: seo-loop-YYYYMMDD-<slug>`.

Notes:
- Keep `prediction.probability` honest and calibrated (0.50 to 0.75 for typical SEO edits; QueryScope scores predictions with Brier score).
- `auto_ping_indexnow: true` pings IndexNow automatically if the site has `indexnow_key` configured.
- QueryScope starts the measurement clock on `seen_on` (when Google's `last_crawl_time` moves past `changed_at`), not the commit timestamp.

## Output Format

End with a compact summary:
- **Target URL & signal:** what the brief/dossier showed (exact numbers)
- **Edit shipped:** what changed and where
- **Change ID & lock:** returned `change_id`, `status` (`waiting_crawl`), `horizon_days`, and your logged `prediction`
- **Next step:** tell the user when to run `queryscope-verdict-review` (or note that a `change.settled` webhook / `/v2/events` entry will fire once the window closes)

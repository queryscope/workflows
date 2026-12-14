---
name: queryscope-split-test
description: Run a multi-URL SEO split test (Variant vs. matched Holdout Control) using QueryScope's Experiments API. Checks update freezes, runs dry_run preflight MDE and outlier-skew checks, locks both arms atomically, and evaluates pooled cohort DiD with URL-level permutation inference. Use when the user wants to split test an SEO template change across 50+ URLs (e.g., Shopify PDPs, Webflow CMS collections, programmatic pages) with QueryScope.
---

# QueryScope Multi-URL Split Test

Test a template-level SEO change across a matched Variant vs. Holdout Control split backed by QueryScope's settling locks and pooled cohort DiD scoreboard.

## Prerequisites & Power Floor

- QueryScope MCP (`https://mcp.queryscope.dev/mcp`) or `QUERYSCOPE_API_KEY` (`qs_live_...`) for `https://api.queryscope.dev`.
- **Empirical power floor:** Multi-URL click split tests need **>= 50 comparable unlocked URLs (25+ variant, 25+ control)** and **>= 2,000 clicks/28d** inside the tested template pool for <= 20% MDE at 80% power over 28 days. Below that floor, run single-URL experiments (`queryscope-seo-loop`) instead of a click split test.
- **Same template only:** Never mix page types (e.g., blog posts vs. product pages) in the same split.

## Step 1: Resolve Site, Check Freeze Signals, and Pull Template URLs

1. Resolve `site_id`:
   - MCP: `sites(action="list")`
   - REST: `GET /v2/sites`
2. Pull the site brief and check `data_freshness` and `freeze_signals`:
   - MCP: `search_data(site_id=SITE_ID, view="brief", window_days=28, compact=true)`
   - REST: `GET /v2/sites/{SITE_ID}/brief?window_days=28&compact=true`
   - If `freeze_signals.recommended_freeze` is true (active Google Core/Spam update or volatility alert) or `data_freshness.stale_hours > 48`, stop and wait until settled.
3. Pull unlocked candidate URLs for the target template prefix (90-day baseline):
   - MCP: `search_data(site_id=SITE_ID, view="pages", path_prefix="/products/", from="<90d ago>", to="<3d ago>", locked=false, sort="clicks", limit=500)`
   - REST: `GET /v2/sites/{SITE_ID}/pages?path_prefix=/products/&from=...&to=...&locked=false&sort=clicks&limit=500`

## Step 2: Stratify 50/50 and Run `dry_run=true` Preflight

1. Exclude any single outlier URL that holds > 25% of the pool's clicks (outliers inflate variance and dominate the pooled lift).
2. Sort the remaining unlocked URLs by baseline clicks descending and assign pairs alternately (1->variant, 2->control, 3->control, 4->variant, ...) into disjoint `variant_urls` and `control_urls` (up to 250 URLs per arm).
3. Run QueryScope's built-in preflight (`dry_run: true`) before touching any code or CMS:
   - MCP:
     ```json
     changes(
       site_id=SITE_ID,
       action="experiment_create",
       name="PDP title keyword prefix test",
       hypothesis="Adding primary category keyword before brand lifts clicks",
       change_type="title",
       variant_urls=[...],
       control_urls=[...],
       horizon_days=28,
       dry_run=true
     )
     ```
   - REST: `POST /v2/sites/{SITE_ID}/experiments` with `"dry_run": true`.
4. Check `data.preflight`:
   - `power_tier`: proceed on `"readable"` (`>= 2,000` clicks/28d, `>= 50` URLs). Warn the user explicitly if `"low_power"` or `"underpowered"`.
   - `click_balance_ratio`: target `0.85` to `1.15`.
   - `variant_top1_click_share_pct` / `control_top1_click_share_pct`: keep below `25%`.
   - Show the user the exact split summary and wait for confirmation before deploying.

## Step 3: Ship to `variant_urls` Only, Verify Live, and Lock Both Arms

1. Deploy the single pre-registered change **ONLY to `variant_urls`**. Never touch `control_urls`.
2. Spot-check live HTTP `200`, rendered markup, and canonical tags on sample `variant_urls`.
3. Create the experiment in QueryScope (locks all `variant_urls` in `waiting_crawl` and all `control_urls` as `holdout` locks atomically in one call):
   - MCP: `changes(site_id=SITE_ID, action="experiment_create", name=..., hypothesis=..., change_type=..., variant_urls=[...], control_urls=[...], horizon_days=28, prediction={"direction": "improved", "probability": 0.65}, auto_ping_indexnow=true, idempotency_key="exp-YYYYMMDD-<slug>")`
   - REST: `POST /v2/sites/{SITE_ID}/experiments` with `Idempotency-Key`.

QueryScope anchors the experiment once >= 50% of `variant_urls` are recrawled by Googlebot, suppresses per-URL webhook noise, and emits one `experiment.settled` webhook (or `/v2/events` entry) when the 28-day post window settles.

## Step 4: Read Pooled Cohort Verdict and Promote or Revert

1. Fetch the experiment evaluation:
   - MCP: `changes(site_id=SITE_ID, action="experiment_get", experiment_id=EXP_ID)`
   - REST: `GET /v2/sites/{SITE_ID}/experiments/{EXP_ID}`
2. Inspect `live_evaluation` (or frozen `verdict_snapshot_json`):
   - `verdict` (`improved`, `declined`, `flat`, `unreadable`) and `reason`
   - `figures.did_lift_pct`, `figures.permutation_p_value` (URL-level randomization inference), `figures.observed_mde_pct_80_power`, and `brier_score`
3. Act on the verdict with user approval:
   - `improved` (`permutation_p_value <= 0.05`): roll the change out to `control_urls` too, then close via `changes(action="experiment_update", experiment_id=EXP_ID, update_action="close")`.
   - `declined`: revert `variant_urls`, then close.
   - `flat` or `unreadable`: report honestly without spinning; keep or revert based on UX, then close.
   - To abort mid-flight and release all locks immediately: `changes(action="experiment_update", experiment_id=EXP_ID, update_action="cancel")`.

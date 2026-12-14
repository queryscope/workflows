---
name: queryscope-page-audit
description: Deep-dive audit a single URL using QueryScope's page dossier, URL inspection state, active settling locks, and optional BYOK SERP/AI citation history. Use when the user asks to audit a page, diagnose why a URL lost traffic or CTR, check why a page is not indexed, or inspect a URL before editing it.
---

# QueryScope Page Audit

Diagnose one URL with QueryScope's stored search data, indexation history, and experiment ledger before deciding whether to edit it.

## Step 1: Identify the Site and Exact URL

1. Resolve `site_id`:
   - MCP: `sites(action="list")`
   - REST: `GET /v2/sites`
2. Normalize the target URL to the exact canonical URL stored in Search Console (matching protocol, `www` vs apex, and trailing slash).

## Step 2: Pull the One-Call Page Dossier

- MCP: `search_data(site_id=SITE_ID, view="page_dossier", url=TARGET_URL)`
- REST: `GET /v2/sites/{SITE_ID}/page-dossier?url={TARGET_URL}`

This single call returns:
- 28-day and 90-day page totals and daily trend (authoritative for volume)
- Top queries driving impressions and clicks (for alignment/intent only; never sum query rows as page totals)
- Latest Google URL Inspection verdict, coverage state, canonical mismatch, and rich result issues
- Active settling lock (if any)
- Recent logged changes and their DiD verdicts
- Stored SERP/AI Overview snapshots and LLM citation snapshots (when BYOK is configured)

## Step 3: Check Guardrails and Secondary Signals

1. **If the URL is locked (`waiting_crawl` or `settling`):** State the active change ID and `lock_until` date up front. Warn the user not to edit the page until it settles, or to record `outside_edit` if an urgent fix cannot wait.
2. **If indexation is degraded or stale:** Trigger a live Google URL Inspection (1-10 URLs):
   - MCP: `indexing(site_id=SITE_ID, action="inspect", urls=[TARGET_URL], idempotency_key="inspect-YYYYMMDD-<slug>")`
   - REST: `POST /v2/sites/{SITE_ID}/indexing/inspect`
3. **If cannibalization is suspected:** Check which other pages rank for the primary query:
   - MCP: `search_data(site_id=SITE_ID, view="pages_queries", query=TOP_QUERY)`
   - REST: `GET /v2/sites/{SITE_ID}/pages/queries?query={TOP_QUERY}`
4. **If comparing against the live SERP (optional BYOK):** Check cached history first via `external_search(site_id=SITE_ID, action="serp_history", query=TOP_QUERY)` before calling `action="serp_read"`.

## Step 4: Read the Actual Page Before Diagnosing

Open the local source file (or fetch the live page HTML) to verify title tag, meta description, H1, canonical tag, main content, and internal links. Never guess what is on the page from query data alone.

## Output Format

Return a short, structured audit:
1. **Status & Lock:** Indexed/not indexed, canonical check, and whether a settling lock is active.
2. **Numbers (28d vs 90d):** Clicks, impressions, CTR, average position from page-level data.
3. **Root Cause:** Exact mismatch between what Google shows the page for (queries, SERP, AI Overview/citations) and what the page currently says or signals technically.
4. **Single Recommended Action:** One concrete `change_type` (`title`, `copy`, `schema`, `internal_links`, `new_page`, `technical`, `custom`, or `do nothing` if volume is too thin or the page is locked).

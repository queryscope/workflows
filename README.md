# QueryScope Open-Source Workflows

Plug-and-play AI agent skills, n8n templates, and GitHub Actions for [QueryScope](https://queryscope.dev).

QueryScope handles the layer below your workflow: archived Google Search Console and Bing Webmaster Tools history, URL settling locks, Standard Webhooks, and recrawl-gated Difference-in-Differences (DiD) verdicts. This repository holds the open-source layer above it so your existing AI agent or automation runner can execute the full SEO loop with zero custom glue.

## 1. Agent Skills (Claude Code, Cursor, Codex, Windsurf, Copilot, Gemini CLI)

Install the four `SKILL.md` workflows using the open Agent Skills standard:

```bash
# 1. Connect the QueryScope MCP server (interactive OAuth 2.1)
claude mcp add --transport http queryscope https://mcp.queryscope.dev/mcp

# (Or headless Bearer key for CI/agents: add --header "Authorization: Bearer qs_live_YOUR_KEY")

# 2. Install the skills into your agent
npx skills add queryscope/workflows
```

*(Or copy `skills/*` into `.claude/skills/` or `.agents/skills/`.)*

Included skills:
- `skills/queryscope-seo-loop/`: pulls `/brief`, skips locked URLs, reads `/page-dossier`, runs a 2-stage fact-locked plan -> genre-matched realization with a 4-gate binary self-check, and logs `POST /changes` with an ex-ante prediction and `Idempotency-Key`.
- `skills/queryscope-split-test/`: runs `dry_run=true` preflight MDE and outlier-skew checks, locks up to 250 `variant_urls` + 250 `control_urls` (holdouts) atomically via `POST /experiments`, and reads pooled cohort DiD verdicts with URL-level permutation p-values (for high-volume templates >= 50 URLs and >= 2,000 clicks/28d).
- `skills/queryscope-page-audit/`: deep-dives one URL using `/page-dossier`, URL inspection, cannibalization check, and optional BYOK SERP history.
- `skills/queryscope-verdict-review/`: reads settled single-URL and multi-URL experiment DiD verdicts, compares against the site's weekly placebo false-positive rate, and closes reviewed changes/experiments.

## 2. n8n Templates

Import any `.json` file from `n8n/` directly into your n8n canvas and set the environment variables listed below:

| File | What it does | Required n8n env vars |
|---|---|---|
| `n8n/daily-brief-slack.json` | Weekday 07:00 digest of clicks, impressions, active locks, anomalies, and indexing issues. | `QUERYSCOPE_API_KEY`, `QUERYSCOPE_SITE_ID`, `SLACK_WEBHOOK_URL` |
| `n8n/verdict-webhook-report.json` | Receives QueryScope Standard Webhooks, verifies the `v1` HMAC-SHA256 signature and 5-minute replay window, and posts to Slack. | `QUERYSCOPE_WEBHOOK_SECRET`, `SLACK_WEBHOOK_URL` |
| `n8n/anomaly-to-draft.json` | Weekly 2-stage loop: pulls `/brief`, picks the first unlocked anomaly, fetches `/page-dossier`, runs a Stage 1 fact-locked brief + Stage 2 genre-matched draft with your own LLM key, runs a $0 prose/safety lint, and posts it to Slack for approval. | `QUERYSCOPE_API_KEY`, `QUERYSCOPE_SITE_ID`, `OPENAI_API_KEY`, `SLACK_WEBHOOK_URL` |

## 3. GitHub Actions

- `github-actions/check-seo-locks-on-pr.yml`: PR-time lock guard. Checks `queryscope-url:` lines against `GET /v2/sites/{site}/locks` before merge so edits do not accidentally contaminate running experiments (override with `queryscope-outside-edit: true`).
- `github-actions/log-seo-change-on-merge.yml`: Copy to `.github/workflows/queryscope-log-on-merge.yml` in your site repository and set `QUERYSCOPE_API_KEY` and `QUERYSCOPE_SITE_ID` in GitHub Secrets. Supports multiple `queryscope-url:` lines, optional `queryscope-queries:` and `queryscope-prediction:`, and automatically falls back to `outside_edit` on HTTP `409 url_locked`.

When a PR body includes:

```text
queryscope-url: https://yourdomain.com/pricing
queryscope-type: title
queryscope-summary: Align title tag with top non-brand query
queryscope-queries: pricing, enterprise plan
queryscope-prediction: improved:0.65
```

merging to `main` automatically logs the change to `POST /v2/sites/{site}/changes` with `auto_ping_indexnow: true` and an idempotency key tied to the PR number and merge SHA.

## Contract Tests

Verify all n8n JSON code nodes against live QueryScope v2 payload schemas:

```bash
node --test tests/contract.test.mjs
```

## API & MCP Reference

- OpenAPI 3.1 spec: `https://api.queryscope.dev/openapi.json`
- Agent docs: `https://api.queryscope.dev/v2/llms.txt`
- MCP server: `https://mcp.queryscope.dev/mcp`
- API keys & BYOK providers: `https://queryscope.dev/developers`

## License

MIT. Maintained by the QueryScope team.

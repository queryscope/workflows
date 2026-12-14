# QueryScope Open-Source Workflows

Plug-and-play AI agent skills, n8n templates, and GitHub Actions for [QueryScope](https://queryscope.dev).

QueryScope handles the layer below your workflow: archived Google Search Console and Bing Webmaster Tools history, URL settling locks, Standard Webhooks, and recrawl-gated Difference-in-Differences (DiD) verdicts. This repository holds the open-source layer above it so your existing AI agent or automation runner can execute the full SEO loop with zero custom glue.

## 1. Agent Skills (Claude Code, Cursor, Codex, Windsurf, Copilot, Gemini CLI)

Install the three `SKILL.md` workflows using the open Agent Skills standard:

```bash
# 1. Connect the QueryScope MCP server (Claude Code example)
claude mcp add --transport http queryscope https://mcp.queryscope.dev/mcp \
  --header "Authorization: Bearer qs_live_YOUR_KEY"

# 2. Install the skills into your agent
npx skills add queryscope/workflows
```

*(Or copy `skills/*` into `.claude/skills/` or `.agents/skills/`.)*

Included skills:
- `skills/queryscope-seo-loop/`: pulls `/brief`, skips locked URLs, reads `/page-dossier`, applies one focused edit, and logs `POST /changes` with an ex-ante prediction and `Idempotency-Key`.
- `skills/queryscope-page-audit/`: deep-dives one URL using `/page-dossier`, URL inspection, cannibalization check, and optional BYOK SERP history.
- `skills/queryscope-verdict-review/`: reads settled DiD verdicts, compares against the site's weekly placebo false-positive rate, and closes reviewed changes.

## 2. n8n Templates

Import any `.json` file from `n8n/` directly into your n8n canvas and set the environment variables listed below:

| File | What it does | Required n8n env vars |
|---|---|---|
| `n8n/daily-brief-slack.json` | Weekday 07:00 digest of clicks, impressions, active locks, anomalies, and indexing issues. | `QUERYSCOPE_API_KEY`, `QUERYSCOPE_SITE_ID`, `SLACK_WEBHOOK_URL` |
| `n8n/verdict-webhook-report.json` | Receives QueryScope Standard Webhooks, verifies the `v1` HMAC-SHA256 signature and 5-minute replay window, and posts to Slack. | `QUERYSCOPE_WEBHOOK_SECRET`, `SLACK_WEBHOOK_URL` |
| `n8n/anomaly-to-draft.json` | Weekly loop: pulls `/brief`, picks the first unlocked anomaly, fetches `/page-dossier`, drafts one focused fix with your own LLM key, and posts it for approval. | `QUERYSCOPE_API_KEY`, `QUERYSCOPE_SITE_ID`, `OPENAI_API_KEY`, `SLACK_WEBHOOK_URL` |

## 3. GitHub Actions

Copy `github-actions/log-seo-change-on-merge.yml` to `.github/workflows/queryscope-log-on-merge.yml` in your site repository and set `QUERYSCOPE_API_KEY` and `QUERYSCOPE_SITE_ID` in GitHub Secrets.

When a PR body includes:

```text
queryscope-url: https://yourdomain.com/pricing
queryscope-type: title
queryscope-summary: Align title tag with top non-brand query
```

merging to `main` automatically logs the change to `POST /v2/sites/{site}/changes` with `auto_ping_indexnow: true` and an idempotency key tied to the PR number and merge SHA.

## API & MCP Reference

- OpenAPI 3.1 spec: `https://api.queryscope.dev/openapi.json`
- Agent docs: `https://api.queryscope.dev/v2/llms.txt`
- MCP server: `https://mcp.queryscope.dev/mcp`
- API keys & BYOK providers: `https://queryscope.dev/developers`

## License

MIT. Maintained by the QueryScope team.

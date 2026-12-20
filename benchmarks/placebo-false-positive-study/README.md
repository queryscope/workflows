# Placebo False-Positive Benchmark: Naive Before/After vs. Rest-of-Site DiD

Reproducible zero-dependency benchmark showing how often untouched URLs (zero SEO edits made) trigger false "win" or "drop" verdicts under realistic weekly seasonality and site-wide Google update shocks (+/-22%).

## Run Locally

```bash
node run-benchmark.mjs
```

## Observed Results (Seed `20261220`, 500 Placebo Trials per Bucket)

| URL Traffic Bucket | Naive 28d Before/After False Positives | Rest-of-Site DiD + Noise-Floor False Positives | Honestly Flagged `unreadable` |
|---|---|---|---|
| Low-traffic URL (~35 clicks / 28d) | **57.4%** | **1.2%** | 94.2% |
| Mid-traffic URL (~200 clicks / 28d) | **35.0%** | **6.8%** | 0.0% |
| Established URL (~800 clicks / 28d) | **34.6%** | **0.6%** | 0.0% |

## Why This Matters

Most SEO dashboards and stateless GSC MCP wrappers evaluate an edit by comparing 28 days before vs. 28 days after on the edited URL alone. When a site experiences normal seasonal drift or a Google core update, or when a URL sits below the statistical noise floor, naive before/after comparisons produce high false-positive rates on untouched pages.

QueryScope combines:
1. **Rest-of-site Difference-in-Differences (DiD)** subtracting site-wide shocks,
2. **Recrawl-gated settling locks (`409 url_locked`)** so edits do not overlap, and
3. **Honest `unreadable` verdicts** when a URL's traffic is too thin to separate signal from noise.

Try the browser-side noise-floor checker on your own Google Search Console export (zero uploads): [https://queryscope.dev/tools/gsc-noise-floor-checker](https://queryscope.dev/tools/gsc-noise-floor-checker).

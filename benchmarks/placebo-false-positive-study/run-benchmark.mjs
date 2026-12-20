#!/usr/bin/env node
/**
 * Reproducible Placebo False-Positive Benchmark (zero dependencies).
 *
 * Simulates untouched URLs (zero SEO edits made) under realistic weekly seasonality,
 * site-wide Google update shocks, and Poisson click noise, then compares:
 *   1. Naive 28-day before/after % change (|delta| >= 15% flagged as "lift/drop")
 *   2. Difference-in-Differences (DiD) against the rest-of-site control + noise-floor gate
 *
 * Run: node run-benchmark.mjs
 */

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function poisson(lambda, rng) {
  if (lambda <= 0) return 0;
  if (lambda > 30) {
    // Normal approximation for larger daily means
    const u1 = Math.max(1e-12, rng());
    const u2 = rng();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    return Math.max(0, Math.round(lambda + Math.sqrt(lambda) * z));
  }
  const L = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= rng();
  } while (p > L);
  return k - 1;
}

const rng = mulberry32(20261220);
const TRIALS_PER_BUCKET = 500;
const BUCKETS = [
  { name: 'Low-traffic URL (~35 clicks / 28d)', dailyMean: 1.25 },
  { name: 'Mid-traffic URL (~200 clicks / 28d)', dailyMean: 7.15 },
  { name: 'Established URL (~800 clicks / 28d)', dailyMean: 28.6 },
];

const SITE_CONTROL_DAILY_MEAN = 450; // ~12,600 clicks / 28d site control

const summary = [];

for (const bucket of BUCKETS) {
  let naiveFp = 0;
  let didFp = 0;
  let didUnreadable = 0;

  for (let t = 0; t < TRIALS_PER_BUCKET; t++) {
    // Random site-wide trend or Google core update shift between pre and post (-22% to +22%)
    const siteShock = 1 + (rng() * 0.44 - 0.22);

    let urlPre = 0;
    let urlPost = 0;
    let ctrlPre = 0;
    let ctrlPost = 0;

    for (let d = 0; d < 28; d++) {
      const dowMult = d % 7 === 5 || d % 7 === 6 ? 0.72 : 1.1;
      urlPre += poisson(bucket.dailyMean * dowMult, rng);
      ctrlPre += poisson(SITE_CONTROL_DAILY_MEAN * dowMult, rng);

      urlPost += poisson(bucket.dailyMean * dowMult * siteShock, rng);
      ctrlPost += poisson(SITE_CONTROL_DAILY_MEAN * dowMult * siteShock, rng);
    }

    // 1. Naive before/after: flags |% change| >= 15% as a "verdict"
    const naiveRatio = urlPre > 0 ? (urlPost - urlPre) / urlPre : 0;
    if (Math.abs(naiveRatio) >= 0.15) {
      naiveFp++;
    }

    // 2. DiD against rest-of-site control + MDE noise-floor gate
    const minClicks = Math.min(urlPre, urlPost);
    const mde = minClicks >= 10 ? 2.8 * Math.sqrt(2 / Math.max(1, urlPre)) : Infinity;
    if (minClicks < 10 || mde > 0.6) {
      didUnreadable++;
      continue;
    }

    const expectedPost = urlPre * (ctrlPost / Math.max(1, ctrlPre));
    const didLift = (urlPost - expectedPost) / Math.max(1, expectedPost);
    // Require lift to clear the 95% Poisson SE band around DiD expectation
    const se = Math.sqrt(1 / Math.max(1, urlPre) + 1 / Math.max(1, urlPost) + 1 / Math.max(1, ctrlPre) + 1 / Math.max(1, ctrlPost));
    const z = Math.abs(Math.log(Math.max(1, urlPost) / Math.max(1, expectedPost))) / se;
    if (z >= 1.96 && Math.abs(didLift) >= 0.15) {
      didFp++;
    }
  }

  summary.push({
    bucket: bucket.name,
    trials: TRIALS_PER_BUCKET,
    naive_false_positive_pct: Number(((naiveFp / TRIALS_PER_BUCKET) * 100).toFixed(1)),
    did_false_positive_pct: Number(((didFp / TRIALS_PER_BUCKET) * 100).toFixed(1)),
    did_honest_unreadable_pct: Number(((didUnreadable / TRIALS_PER_BUCKET) * 100).toFixed(1)),
  });
}

console.log(JSON.stringify({ seed: 20261220, generated: '2026-12-20', results: summary }, null, 2));

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function loadN8nWorkflow(relPath) {
  const full = path.join(rootDir, relPath);
  const raw = fs.readFileSync(full, 'utf8');
  return JSON.parse(raw);
}

function runN8nCodeNode(workflow, nodeId, { inputItem, env = {}, staticData = {}, namedInputs = {} }) {
  const node = workflow.nodes.find((n) => n.id === nodeId);
  assert.ok(node, `Node ${nodeId} not found`);
  const code = node.parameters.jsCode;
  const fn = new Function(
    'require',
    '$input',
    '$env',
    '$getWorkflowStaticData',
    '$',
    code,
  );
  const $input = { first: () => inputItem };
  const $getWorkflowStaticData = () => staticData;
  const $ = (name) => ({ first: () => namedInputs[name] });
  const req = (mod) => {
    if (mod === 'crypto') return crypto;
    throw new Error(`Unexpected require(${mod})`);
  };
  return fn(req, $input, env, $getWorkflowStaticData, $);
}

test('n8n templates never reference stale brief.active_locks key', () => {
  for (const file of ['n8n/daily-brief-slack.json', 'n8n/anomaly-to-draft.json']) {
    const raw = fs.readFileSync(path.join(rootDir, file), 'utf8');
    assert.equal(raw.includes('active_locks'), false, `${file} must not reference brief.active_locks`);
  }
});

test('daily-brief-slack reads locks_summary / locks and renders freeze banner', () => {
  const wf = loadN8nWorkflow('n8n/daily-brief-slack.json');
  const out = runN8nCodeNode(wf, 'qs-brief-format', {
    inputItem: {
      json: {
        data: {
          domain: 'example.com',
          freeze_signals: { core_update_active: true, core_update_name: 'December 2026 core update', volatility_triggered: false },
          ready_changes_count: 2,
          locks_summary: { total: 51, waiting_crawl: 3, settling: 48, stalled_14d: 1 },
          overview: { totals: { clicks: 120, impressions: 4500 } },
          anomalies: { decaying_pages: [{ page_url: 'https://example.com/a', click_change_pct: -35, locked: false }], ctr_outliers: [] },
          indexing_issues: [],
        },
      },
    },
  });
  assert.equal(out.length, 1);
  assert.match(out[0].json.text, /Active locks: 51/);
  assert.match(out[0].json.text, /Ready verdicts: 2/);
  assert.match(out[0].json.text, /December 2026 core update/);
  assert.match(out[0].json.text, /Stalled recrawls/);
});

test('anomaly-to-draft freezes during active Core Update and skips locked URLs', () => {
  const wf = loadN8nWorkflow('n8n/anomaly-to-draft.json');

  // 1. Freeze when Core Update is active
  const frozen = runN8nCodeNode(wf, 'qs-loop-pick', {
    inputItem: {
      json: {
        data: {
          freeze_signals: { core_update_active: true, volatility_triggered: false },
          locks: [],
          anomalies: { ctr_outliers: [{ page_url: 'https://example.com/a', impressions: 500, locked: false }] },
        },
      },
    },
  });
  assert.deepEqual(frozen, []);

  // 2. Skip locked URLs and low-impression URLs, pick unlocked >= 100 impressions
  const picked = runN8nCodeNode(wf, 'qs-loop-pick', {
    inputItem: {
      json: {
        data: {
          freeze_signals: { core_update_active: false, volatility_triggered: false },
          locks: [{ page_url: 'https://example.com/locked' }],
          anomalies: {
            ctr_outliers: [
              { page_url: 'https://example.com/locked', impressions: 900, locked: true },
              { page_url: 'https://example.com/thin', impressions: 25, locked: false },
              { page_url: 'https://example.com/winner', impressions: 350, locked: false },
            ],
            decaying_pages: [],
          },
        },
      },
    },
  });
  assert.equal(picked.length, 1);
  assert.equal(picked[0].json.target_url, 'https://example.com/winner');
});

test('verdict-webhook-report verifies HMAC, rejects non-numeric ts, deduplicates webhook-id, and routes events', () => {
  const wf = loadN8nWorkflow('n8n/verdict-webhook-report.json');
  const rawSecret = crypto.randomBytes(24).toString('base64');
  const secret = `whsec_${rawSecret}`;
  const nowSec = Math.floor(Date.now() / 1000);
  const bodyObj = {
    id: 'msg_01test123',
    type: 'site.volatility_alert',
    domain: 'example.com',
    data: { change_pct: -38.5, threshold_pct: 25 },
  };
  const rawBody = JSON.stringify(bodyObj);
  const sign = (id, ts, raw) => {
    const sig = crypto
      .createHmac('sha256', Buffer.from(rawSecret, 'base64'))
      .update(`${id}.${ts}.${raw}`)
      .digest('base64');
    return `v1,${sig}`;
  };

  // Non-numeric timestamp must throw
  assert.throws(() =>
    runN8nCodeNode(wf, 'qs-wh-verify', {
      inputItem: {
        json: {
          headers: { 'webhook-id': 'msg_bad', 'webhook-timestamp': 'not-a-number', 'webhook-signature': 'v1,abc' },
          body: bodyObj,
        },
        binary: { data: { data: Buffer.from(rawBody).toString('base64') } },
      },
      env: { QUERYSCOPE_WEBHOOK_SECRET: secret },
    }),
  );

  // Valid delivery succeeds and formats change_pct
  const staticData = {};
  const validItem = {
    json: {
      headers: {
        'webhook-id': 'msg_01test123',
        'webhook-timestamp': String(nowSec),
        'webhook-signature': sign('msg_01test123', String(nowSec), rawBody),
      },
      body: bodyObj,
    },
    binary: { data: { data: Buffer.from(rawBody).toString('base64') } },
  };

  const first = runN8nCodeNode(wf, 'qs-wh-verify', {
    inputItem: validItem,
    env: { QUERYSCOPE_WEBHOOK_SECRET: secret },
    staticData,
  });
  assert.equal(first.length, 1);
  assert.match(first[0].json.text, /-38\.5%/);

  // Duplicate webhook-id is silently suppressed
  const second = runN8nCodeNode(wf, 'qs-wh-verify', {
    inputItem: validItem,
    env: { QUERYSCOPE_WEBHOOK_SECRET: secret },
    staticData,
  });
  assert.deepEqual(second, []);
});

test('GitHub Actions workflows exist and include lock-guard and outside_edit fallback', () => {
  const mergeWf = fs.readFileSync(path.join(rootDir, 'github-actions/log-seo-change-on-merge.yml'), 'utf8');
  const lockWf = fs.readFileSync(path.join(rootDir, 'github-actions/check-seo-locks-on-pr.yml'), 'utf8');
  assert.match(mergeWf, /outside_edit/);
  assert.match(mergeWf, /active_change_id/);
  assert.match(lockWf, /\/locks\?page_url=/);
});

test('anomaly-to-draft freezes on recommended_freeze / spam_update_active and aborts on stale telemetry', () => {
  const wf = loadN8nWorkflow('n8n/anomaly-to-draft.json');
  const candidate = { page_url: 'https://example.com/a', impressions: 500, locked: false };

  const spamFrozen = runN8nCodeNode(wf, 'qs-loop-pick', {
    inputItem: {
      json: {
        data: {
          freeze_signals: { recommended_freeze: true, spam_update_active: true },
          data_freshness: { stale_hours: 4, cursors: { gsc_pages: { status: 'ok' } } },
          anomalies: { ctr_outliers: [candidate] },
        },
      },
    },
  });
  assert.deepEqual(spamFrozen, []);

  const staleBlocked = runN8nCodeNode(wf, 'qs-loop-pick', {
    inputItem: {
      json: {
        data: {
          freeze_signals: { recommended_freeze: false },
          data_freshness: { stale_hours: 72, cursors: { gsc_pages: { status: 'ok' } } },
          anomalies: { ctr_outliers: [candidate] },
        },
      },
    },
  });
  assert.deepEqual(staleBlocked, []);

  const cursorErrBlocked = runN8nCodeNode(wf, 'qs-loop-pick', {
    inputItem: {
      json: {
        data: {
          freeze_signals: { recommended_freeze: false },
          data_freshness: { stale_hours: 6, cursors: { gsc_pages: { status: 'error' } } },
          anomalies: { ctr_outliers: [candidate] },
        },
      },
    },
  });
  assert.deepEqual(cursorErrBlocked, []);
});

test('daily-brief-slack surfaces stale telemetry, cursor errors, spam updates, and core update phase', () => {
  const wf = loadN8nWorkflow('n8n/daily-brief-slack.json');
  const out = runN8nCodeNode(wf, 'qs-brief-format', {
    inputItem: {
      json: {
        data: {
          domain: 'example.com',
          data_freshness: { stale_hours: 48, cursors: { gsc_pages: { status: 'error' } } },
          freeze_signals: {
            core_update_active: true,
            core_update_name: 'December 2026 core update',
            core_update_phase: 'settling',
            spam_update_active: true,
            spam_update_name: 'December 2026 spam update',
            volatility_triggered: false,
          },
          overview: { totals: { clicks: 50, impressions: 1000 } },
          anomalies: { decaying_pages: [], ctr_outliers: [] },
          indexing_issues: [],
        },
      },
    },
  });
  assert.match(out[0].json.text, /Stale telemetry.*48h/);
  assert.match(out[0].json.text, /Sync cursor error.*gsc_pages/);
  assert.match(out[0].json.text, /settling/);
  assert.match(out[0].json.text, /December 2026 spam update/);
});

test('verdict-webhook-report includes reason for unreadable Core Update verdicts', () => {
  const wf = loadN8nWorkflow('n8n/verdict-webhook-report.json');
  const rawSecret = crypto.randomBytes(24).toString('base64');
  const nowSec = Math.floor(Date.now() / 1000);
  const bodyObj = {
    id: 'msg_01coreoverlap',
    type: 'change.settled',
    domain: 'example.com',
    data: {
      page_url: 'https://example.com/pricing',
      verdict: 'unreadable',
      reason: 'google_core_update_overlap',
    },
  };
  const rawBody = JSON.stringify(bodyObj);
  const sig = crypto
    .createHmac('sha256', Buffer.from(rawSecret, 'base64'))
    .update(`msg_01coreoverlap.${nowSec}.${rawBody}`)
    .digest('base64');

  const out = runN8nCodeNode(wf, 'qs-wh-verify', {
    inputItem: {
      json: {
        headers: {
          'webhook-id': 'msg_01coreoverlap',
          'webhook-timestamp': String(nowSec),
          'webhook-signature': `v1,${sig}`,
        },
        body: bodyObj,
      },
      binary: { data: { data: Buffer.from(rawBody).toString('base64') } },
    },
    env: { QUERYSCOPE_WEBHOOK_SECRET: `whsec_${rawSecret}` },
    staticData: {},
  });
  assert.equal(out.length, 1);
  assert.match(out[0].json.text, /\*unreadable\* \[google_core_update_overlap\]/);
});

test('verdict-webhook-report formats experiment.settled cohort verdicts with DiD lift and permutation p-value', () => {
  const wf = loadN8nWorkflow('n8n/verdict-webhook-report.json');
  const rawSecret = crypto.randomBytes(24).toString('base64');
  const nowSec = Math.floor(Date.now() / 1000);
  const bodyObj = {
    id: 'msg_01expsettled',
    type: 'experiment.settled',
    domain: 'shop.example.com',
    data: {
      experiment_id: '01m9exp123',
      name: 'PDP title keyword prefix test',
      verdict: 'improved',
      brier_score: 0.09,
      figures: {
        did_lift_pct: 18.4,
        permutation_p_value: 0.012,
      },
    },
  };
  const rawBody = JSON.stringify(bodyObj);
  const sig = crypto
    .createHmac('sha256', Buffer.from(rawSecret, 'base64'))
    .update(`msg_01expsettled.${nowSec}.${rawBody}`)
    .digest('base64');

  const out = runN8nCodeNode(wf, 'qs-wh-verify', {
    inputItem: {
      json: {
        headers: {
          'webhook-id': 'msg_01expsettled',
          'webhook-timestamp': String(nowSec),
          'webhook-signature': `v1,${sig}`,
        },
        body: bodyObj,
      },
      binary: { data: { data: Buffer.from(rawBody).toString('base64') } },
    },
    env: { QUERYSCOPE_WEBHOOK_SECRET: `whsec_${rawSecret}` },
    staticData: {},
  });
  assert.equal(out.length, 1);
  assert.match(out[0].json.text, /PDP title keyword prefix test/);
  assert.match(out[0].json.text, /\+18\.4%/);
  assert.match(out[0].json.text, /p=0\.0120/);
  assert.match(out[0].json.text, /Ready to promote to control/);
});

test('anomaly-to-draft uses 2-stage fact-locked planning + realization and deterministic prose lint catches AI tells', () => {
  const wf = loadN8nWorkflow('n8n/anomaly-to-draft.json');
  const planNode = wf.nodes.find((n) => n.id === 'qs-loop-plan');
  const realizeNode = wf.nodes.find((n) => n.id === 'qs-loop-llm');
  const lintNode = wf.nodes.find((n) => n.id === 'qs-loop-lint');
  assert.ok(planNode, 'Stage 1 planner node qs-loop-plan must exist');
  assert.ok(realizeNode, 'Stage 2 realizer node qs-loop-llm must exist');
  assert.ok(lintNode, 'Deterministic lint node qs-loop-lint must exist');

  // Clean draft passes QA lint
  const cleanOut = runN8nCodeNode(wf, 'qs-loop-lint', {
    inputItem: {
      json: {
        choices: [
          {
            message: {
              content: JSON.stringify({
                change_type: 'title',
                summary: 'Tighten title for static Astro form query',
                target_queries: ['astro static contact form'],
                proposed_edit: 'Astro Static Contact Form: Zero Server or Adapter',
                prediction: { direction: 'improved', probability: 0.6 },
              }),
            },
          },
        ],
      },
    },
    env: { QUERYSCOPE_SITE_ID: '01site123' },
    namedInputs: {
      'Pick First Unlocked Anomaly': { json: { target_url: 'https://example.com/guides/astro' } },
    },
  });
  assert.equal(cleanOut.length, 1);
  assert.equal(cleanOut[0].json.lint_passed, true);
  assert.match(cleanOut[0].json.text, /QA Lint: PASS/);

  // Draft with em dash, AI cliche, and bold-colon triplets is flagged
  const badOut = runN8nCodeNode(wf, 'qs-loop-lint', {
    inputItem: {
      json: {
        choices: [
          {
            message: {
              content: JSON.stringify({
                change_type: 'copy',
                summary: 'Seamless upgrade \u2014 game-changer',
                target_queries: ['astro form'],
                proposed_edit: '- **Fast setup**: Quick.\n- **Easy scaling**: Simple.',
                prediction: { direction: 'improved', probability: 0.6 },
              }),
            },
          },
        ],
      },
    },
    env: { QUERYSCOPE_SITE_ID: '01site123' },
    namedInputs: {
      'Pick First Unlocked Anomaly': { json: { target_url: 'https://example.com/guides/astro' } },
    },
  });
  assert.equal(badOut.length, 1);
  assert.equal(badOut[0].json.lint_passed, false);
  assert.equal(badOut[0].json.lint_warnings.length, 3);
  assert.match(badOut[0].json.text, /QA Lint: REVIEW NEEDED/);
});

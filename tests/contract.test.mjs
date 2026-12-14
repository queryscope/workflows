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

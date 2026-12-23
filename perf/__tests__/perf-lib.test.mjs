import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  compareReports,
  computeStats,
  evaluateBudgets,
  formatBytes,
  formatMs,
  loadBudgets,
  renderMarkdownTable,
  validateBudgetsConfig,
} from '../perf-lib.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BUDGETS_PATH = path.resolve(__dirname, '..', 'budgets.json');

test('computeStats handles empty and single-element arrays', () => {
  assert.deepEqual(computeStats([]), {
    count: 0,
    min: 0,
    max: 0,
    mean: 0,
    p50: 0,
    p75: 0,
    p95: 0,
    p99: 0,
    sd: 0,
  });

  assert.deepEqual(computeStats([42]), {
    count: 1,
    min: 42,
    max: 42,
    mean: 42,
    p50: 42,
    p75: 42,
    p95: 42,
    p99: 42,
    sd: 0,
  });
});

test('computeStats computes sorted percentiles and sample sd without mutating input', () => {
  const input = [100, 10, 50, 20, 40, 30, 60, 80, 70, 90, 0];
  const snapshot = [...input];
  const stats = computeStats(input);

  assert.deepEqual(input, snapshot);
  assert.equal(stats.count, 11);
  assert.equal(stats.min, 0);
  assert.equal(stats.max, 100);
  assert.equal(stats.mean, 50);
  assert.equal(stats.p50, 50);
  assert.equal(stats.p75, 75);
  assert.equal(stats.p95, 95);
  assert.equal(stats.p99, 99);
  assert.ok(stats.sd > 33 && stats.sd < 34);
});

test('computeStats filters out non-finite values', () => {
  const stats = computeStats([10, Number.NaN, 20, Number.POSITIVE_INFINITY, 30]);
  assert.equal(stats.count, 3);
  assert.equal(stats.mean, 20);
  assert.equal(stats.p50, 20);
});

test('evaluateBudgets enforces max, min, and rejects missing/NaN values', () => {
  const result = evaluateBudgets(
    {
      lcpMs: 1200,
      fps: 55,
      bad: Number.NaN,
      slow: 500,
      lowOps: 100,
    },
    [
      { metric: 'lcpMs', max: 2000, unit: 'ms' },
      { metric: 'fps', min: 50, unit: 'fps' },
      { metric: 'bad', max: 10, unit: 'ms' },
      { metric: 'missing', max: 10, unit: 'ms' },
      { metric: 'slow', max: 300, unit: 'ms' },
      { metric: 'lowOps', min: 200, unit: 'ops/s' },
    ],
  );

  assert.equal(result.passed, false);
  assert.equal(result.checks.length, 6);
  assert.equal(result.failures.length, 4);
  assert.deepEqual(
    result.failures.map((f) => f.metric),
    ['bad', 'missing', 'slow', 'lowOps'],
  );
  assert.equal(result.checks[0].marginPct, 40);
  assert.equal(result.checks[1].marginPct, 10);
});

test('evaluateBudgets passes when all thresholds are met at boundary', () => {
  const result = evaluateBudgets(
    { cls: 0.02, rps: 100 },
    [
      { metric: 'cls', max: 0.02 },
      { metric: 'rps', min: 100 },
    ],
  );
  assert.equal(result.passed, true);
  assert.equal(result.failures.length, 0);
});

test('compareReports detects lower-is-better and higher-is-better regressions', () => {
  const diff = compareReports(
    {
      latencyMs: 120,
      bundleBytes: 800,
      fps: 40,
      rps: 130,
      unchangedMs: 102,
    },
    {
      latencyMs: 100,
      bundleBytes: 1000,
      fps: 60,
      rps: 100,
      unchangedMs: 100,
    },
    {
      regressionThresholdPct: 15,
      improvementThresholdPct: 10,
      directions: {
        fps: 'higher',
        rps: 'higher',
      },
    },
  );

  assert.deepEqual(
    diff.regressions.map((r) => r.metric),
    ['latencyMs', 'fps'],
  );
  assert.deepEqual(
    diff.improvements.map((r) => r.metric),
    ['bundleBytes', 'rps'],
  );
  assert.deepEqual(
    diff.unchanged.map((r) => r.metric),
    ['unchangedMs'],
  );
});

test('formatBytes, formatMs, and renderMarkdownTable format cleanly', () => {
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KiB');
  assert.equal(formatBytes(2 * 1024 * 1024), '2.00 MiB');
  assert.equal(formatMs(0.25), '250 us');
  assert.equal(formatMs(4.25), '4.25 ms');
  assert.equal(formatMs(42.5), '42.5 ms');
  assert.equal(formatMs(1250), '1.25 s');

  const md = renderMarkdownTable(['A', 'B'], [['x|y', 1]]);
  assert.equal(md, '| A | B |\n| --- | --- |\n| x\\|y | 1 |');
});

test('validateBudgetsConfig rejects malformed configs and accepts perf/budgets.json', () => {
  assert.equal(validateBudgetsConfig(null).valid, false);
  assert.equal(validateBudgetsConfig({}).valid, false);

  const bad = validateBudgetsConfig({
    bundle: [{ metric: 'a', max: -1 }, { metric: 'a', min: 10, max: 5 }, {}],
    engine: [{ metric: 'x' }],
    api: [],
    apiLive: [],
    web: [],
    webLive: [],
  });
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.length >= 4);

  const real = loadBudgets(BUDGETS_PATH);
  assert.ok(real.bundle.length > 0);
  assert.ok(real.engine.length > 0);
  assert.ok(real.api.length > 0);
  assert.ok(real.web.length > 0);
});

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  evaluateBudgets,
  loadBudgets,
  writeJsonReport,
} from './perf-lib.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const BUDGETS_PATH = path.join(__dirname, 'budgets.json');

const IS_QUICK = process.env.PERF_QUICK === '1';
const IS_LIVE = process.env.PERF_LIVE === '1' || Boolean(process.env.PERF_BASE_URL?.trim());
const REPORT_PATH = path.join(
  ROOT_DIR,
  'reports',
  'perf',
  IS_LIVE ? 'web-live.json' : 'web.json',
);

export default class WebPerfReporter {
  constructor() {
    this.metrics = {};
    this.details = {};
    this.testFailed = false;
  }

  onTestEnd(_test, result) {
    if (result.status === 'failed' || result.status === 'timedOut') {
      this.testFailed = true;
    }
    for (const att of result.attachments || []) {
      if (att.name !== 'perf-data' || !att.body) continue;
      try {
        const parsed = JSON.parse(att.body.toString('utf8'));
        if (parsed.metrics && typeof parsed.metrics === 'object') {
          Object.assign(this.metrics, parsed.metrics);
        }
        if (parsed.section && parsed.details !== undefined) {
          this.details[parsed.section] = parsed.details;
        }
      } catch {
        // Ignore malformed attachment
      }
    }
  }

  onEnd() {
    const budgets = loadBudgets(BUDGETS_PATH);
    const specs = IS_LIVE ? budgets.webLive : budgets.web;
    const evaluation = evaluateBudgets(this.metrics, specs);
    const directions = {};
    for (const key of Object.keys(this.metrics)) {
      directions[key] = key.endsWith('Fps') ? 'higher' : 'lower';
    }

    const report = {
      suite: IS_LIVE ? 'web-live' : 'web',
      timestamp: new Date().toISOString(),
      mode: IS_QUICK ? 'quick' : 'full',
      baseUrl: process.env.PERF_BASE_URL || process.env.E2E_BASE_URL || 'local',
      passed: !this.testFailed && evaluation.passed,
      metrics: this.metrics,
      directions,
      details: this.details,
      budgets: evaluation,
    };

    writeJsonReport(REPORT_PATH, report);

    console.log(`\n=== Web Performance Report (${report.suite}, ${report.mode}) ===`);
    for (const c of evaluation.checks) {
      const target = c.max !== null ? `<= ${c.max}${c.unit}` : `>= ${c.min}${c.unit}`;
      console.log(
        `  [${c.passed ? 'PASS' : 'FAIL'}] ${c.label}: ${c.actual ?? 'n/a'}${c.unit} (budget ${target})`,
      );
    }
    console.log(`Report written: ${REPORT_PATH}`);

    if (!evaluation.passed) {
      console.error('\n[perf:web] FAILED budget checks:');
      for (const f of evaluation.failures) {
        console.error(`  - ${f.label}: ${f.reason}`);
      }
      process.exitCode = 1;
    }
  }
}

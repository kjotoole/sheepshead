import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  compareReports,
  formatBytes,
  formatMs,
  formatNumber,
  readJsonFile,
  renderMarkdownTable,
  writeJsonReport,
} from '../perf/perf-lib.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);
const ROOT_DIR = path.resolve(__dirname, '..');
const REPORTS_DIR = path.join(ROOT_DIR, 'reports', 'perf');
const PLAYWRIGHT_CLI = require.resolve('@playwright/test/cli');
const DEFAULT_PORT = Number(process.env.PERF_PORT || 4174);

function parseArgs(argv) {
  const opts = {
    suite: 'all',
    quick: process.env.PERF_QUICK === '1',
    baseUrl: (process.env.PERF_BASE_URL || '').trim(),
    comparePath: '',
    saveBaselinePath: '',
  };
  for (const arg of argv) {
    if (arg.startsWith('--suite=')) opts.suite = arg.slice('--suite='.length).trim();
    else if (arg === '--quick') opts.quick = true;
    else if (arg.startsWith('--base-url=')) opts.baseUrl = arg.slice('--base-url='.length).trim();
    else if (arg.startsWith('--compare=')) opts.comparePath = arg.slice('--compare='.length).trim();
    else if (arg.startsWith('--save-baseline=')) opts.saveBaselinePath = arg.slice('--save-baseline='.length).trim();
  }
  return opts;
}

function runCommand(command, args, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: ROOT_DIR,
      stdio: 'inherit',
      env: { ...process.env, ...env },
      shell: false,
    });
    child.on('close', (code) => resolve(code ?? 1));
    child.on('error', () => resolve(1));
  });
}

function runNpmScript(scriptName, env = {}) {
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  return new Promise((resolve) => {
    const child = spawn(npmCmd, ['run', scriptName], {
      cwd: ROOT_DIR,
      stdio: 'inherit',
      env: { ...process.env, ...env },
      shell: process.platform === 'win32',
    });
    child.on('close', (code) => resolve(code ?? 1));
    child.on('error', () => resolve(1));
  });
}

function runTsc(projectFile) {
  const tscBin = require.resolve('typescript/bin/tsc');
  return runCommand(process.execPath, [tscBin, '-p', projectFile]);
}

async function waitForHealth(url, timeoutMs = 15_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/health`);
      if (res.ok) return true;
    } catch {
      // Retry until ready
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}

async function runWebSuite(opts) {
  const baseEnv = {
    PERF_QUICK: opts.quick ? '1' : '0',
    ...(opts.baseUrl ? { PERF_BASE_URL: opts.baseUrl, PERF_LIVE: '1' } : {}),
  };

  if (opts.baseUrl) {
    return runCommand(
      process.execPath,
      [PLAYWRIGHT_CLI, 'test', '--config=playwright.perf.config.ts'],
      baseEnv,
    );
  }

  const distIndex = path.join(ROOT_DIR, 'dist', 'index.html');
  if (!fs.existsSync(distIndex)) {
    console.error(`[run-perf] Missing ${distIndex}. Run "npm run build:web" first.`);
    return 1;
  }

  const localBaseURL = `http://127.0.0.1:${DEFAULT_PORT}`;
  const server = spawn(process.execPath, ['scripts/serve-e2e.mjs'], {
    cwd: ROOT_DIR,
    stdio: ['pipe', 'ignore', 'inherit'],
    env: { ...process.env, E2E_PORT: String(DEFAULT_PORT) },
  });

  const stopServer = () => {
    try {
      server.stdin?.end();
    } catch {
      // Ignore
    }
    try {
      server.kill('SIGTERM');
    } catch {
      // Ignore
    }
  };

  try {
    const healthy = await waitForHealth(localBaseURL);
    if (!healthy) {
      console.error(`[run-perf] Local perf server at ${localBaseURL} failed health check.`);
      return 1;
    }
    return await runCommand(
      process.execPath,
      [PLAYWRIGHT_CLI, 'test', '--config=playwright.perf.config.ts'],
      { ...baseEnv, E2E_BASE_URL: localBaseURL },
    );
  } finally {
    stopServer();
  }
}

function formatMetricValue(key, val) {
  if (typeof val !== 'number' || !Number.isFinite(val)) return 'n/a';
  if (key.endsWith('Bytes')) return formatBytes(val);
  if (key.endsWith('Ms')) return formatMs(val);
  if (key.endsWith('opsSec') || key.endsWith('Rps')) return formatNumber(val, 1);
  if (key.endsWith('Fps')) return `${val.toFixed(1)} fps`;
  if (key.endsWith('cls') || key.endsWith('Cls')) return val.toFixed(4);
  return String(val);
}

function buildSummary(suiteResults, opts) {
  const combinedMetrics = {};
  const combinedDirections = {};
  const suiteReports = {};
  const mdParts = [
    '# Performance Suite Summary',
    '',
    `- **Timestamp**: ${new Date().toISOString()}`,
    `- **Mode**: ${opts.quick ? 'quick' : 'full'} (${opts.suite})`,
    `- **Overall Status**: ${suiteResults.every((r) => r.exitCode === 0) ? 'PASS' : 'FAIL'}`,
    '',
    renderMarkdownTable(
      ['Suite', 'Status', 'Duration', 'Report'],
      suiteResults.map((r) => [
        r.name,
        r.exitCode === 0 ? 'PASS' : 'FAIL',
        formatMs(r.durationMs),
        path.relative(ROOT_DIR, r.reportPath).split(path.sep).join('/'),
      ]),
    ),
    '',
  ];

  for (const r of suiteResults) {
    if (!fs.existsSync(r.reportPath)) continue;
    const json = readJsonFile(r.reportPath);
    suiteReports[r.name] = json;
    if (json.metrics) {
      for (const [k, v] of Object.entries(json.metrics)) {
        if (typeof v === 'number' && Number.isFinite(v)) {
          combinedMetrics[`${r.name}.${k}`] = v;
        }
      }
    }
    if (json.directions) {
      for (const [k, d] of Object.entries(json.directions)) {
        combinedDirections[`${r.name}.${k}`] = d;
      }
    }

    if (json.budgets?.checks?.length) {
      mdParts.push(`## ${r.name} Budgets`);
      mdParts.push('');
      mdParts.push(
        renderMarkdownTable(
          ['Metric', 'Actual', 'Budget', 'Margin', 'Status'],
          json.budgets.checks.map((c) => {
            const actualStr =
              c.unit === 'B'
                ? formatBytes(c.actual)
                : c.unit === 'ms'
                  ? formatMs(c.actual)
                  : `${c.actual ?? 'n/a'}${c.unit ? ` ${c.unit}` : ''}`;
            const budgetStr =
              c.max !== null
                ? `<= ${c.unit === 'B' ? formatBytes(c.max) : c.unit === 'ms' ? formatMs(c.max) : `${c.max}${c.unit ? ` ${c.unit}` : ''}`}`
                : `>= ${c.unit === 'B' ? formatBytes(c.min) : c.unit === 'ms' ? formatMs(c.min) : `${c.min}${c.unit ? ` ${c.unit}` : ''}`}`;
            return [
              c.label,
              actualStr,
              budgetStr,
              c.marginPct !== null ? `${c.marginPct > 0 ? '+' : ''}${c.marginPct}%` : 'n/a',
              c.passed ? 'PASS' : 'FAIL',
            ];
          }),
        ),
      );
      mdParts.push('');
    }
  }

  let comparison = null;
  if (opts.comparePath) {
    const baselinePath = path.resolve(ROOT_DIR, opts.comparePath);
    if (fs.existsSync(baselinePath)) {
      const baseline = readJsonFile(baselinePath);
      const baseMetrics = baseline.combinedMetrics || baseline.metrics || {};
      comparison = compareReports(combinedMetrics, baseMetrics, {
        directions: combinedDirections,
      });
      mdParts.push('## Baseline Comparison');
      mdParts.push('');
      if (comparison.regressions.length === 0 && comparison.improvements.length === 0) {
        mdParts.push('No regressions (>=15%) or improvements (<= -10%) detected vs baseline.');
      } else {
        const rows = [
          ...comparison.regressions.map((x) => [
            x.metric,
            formatMetricValue(x.metric, x.baseline),
            formatMetricValue(x.metric, x.current),
            `${x.deltaPct > 0 ? '+' : ''}${x.deltaPct}%`,
            'REGRESSION',
          ]),
          ...comparison.improvements.map((x) => [
            x.metric,
            formatMetricValue(x.metric, x.baseline),
            formatMetricValue(x.metric, x.current),
            `${x.deltaPct > 0 ? '+' : ''}${x.deltaPct}%`,
            'IMPROVED',
          ]),
        ];
        mdParts.push(renderMarkdownTable(['Metric', 'Baseline', 'Current', 'Delta', 'Status'], rows));
      }
      mdParts.push('');
    } else {
      console.warn(`[run-perf] Baseline file not found: ${baselinePath}`);
    }
  }

  const summary = {
    timestamp: new Date().toISOString(),
    suite: opts.suite,
    mode: opts.quick ? 'quick' : 'full',
    passed: suiteResults.every((r) => r.exitCode === 0),
    suites: suiteResults.map((r) => ({
      name: r.name,
      passed: r.exitCode === 0,
      exitCode: r.exitCode,
      durationMs: Number(r.durationMs.toFixed(1)),
      reportPath: r.reportPath,
    })),
    combinedMetrics,
    directions: combinedDirections,
    comparison,
  };

  return { summary, markdown: mdParts.join('\n') };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const validSuites = new Set(['all', 'bundle', 'engine', 'api', 'web', 'live']);
  if (!validSuites.has(opts.suite)) {
    console.error(`[run-perf] Unknown --suite=${opts.suite}. Use: all, bundle, engine, api, web, live`);
    process.exit(1);
  }
  if (opts.suite === 'live' && !opts.baseUrl) {
    console.error('[run-perf] --suite=live requires PERF_BASE_URL or --base-url=https://...');
    process.exit(1);
  }

  const envQuick = { PERF_QUICK: opts.quick ? '1' : '0' };
  const suiteResults = [];

  async function execSuite(name, reportFile, fn) {
    const t0 = performance.now();
    let exitCode = await fn();
    const durationMs = performance.now() - t0;
    const reportPath = path.join(REPORTS_DIR, reportFile);
    if (exitCode === 0 && fs.existsSync(reportPath)) {
      const parsed = readJsonFile(reportPath);
      if (parsed.passed === false) {
        exitCode = 1;
      }
    }
    suiteResults.push({
      name,
      exitCode,
      durationMs,
      reportPath,
    });
  }

  if (opts.suite === 'all' || opts.suite === 'bundle') {
    await execSuite('bundle', 'bundle.json', () =>
      runCommand(process.execPath, ['perf/bundle.perf.mjs'], envQuick),
    );
  }

  if (opts.suite === 'all' || opts.suite === 'engine') {
    await execSuite('engine', 'engine.json', async () => {
      const compileCode = await runTsc('tsconfig.test.json');
      if (compileCode !== 0) return compileCode;
      return runCommand(process.execPath, ['perf/engine.perf.mjs'], envQuick);
    });
  }

  if (opts.suite === 'all' || opts.suite === 'api') {
    await execSuite('api', 'api.json', async () => {
      const buildCode = await runTsc('tsconfig.server.json');
      if (buildCode !== 0) return buildCode;
      return runCommand(process.execPath, ['perf/api-load.perf.mjs'], envQuick);
    });
  }

  if (opts.suite === 'all' || opts.suite === 'web') {
    await execSuite('web', 'web.json', () => runWebSuite({ ...opts, baseUrl: '' }));
  }

  if (opts.suite === 'live') {
    await execSuite('api-live', 'api-live.json', () =>
      runCommand(process.execPath, ['perf/api-load.perf.mjs', `--base-url=${opts.baseUrl}`], envQuick),
    );
    await execSuite('web-live', 'web-live.json', () => runWebSuite(opts));
  }

  // Keep helper unused warning clear if npm scripts are invoked later
  void runNpmScript;

  const { summary, markdown } = buildSummary(suiteResults, opts);
  const summaryJsonPath = path.join(REPORTS_DIR, 'summary.json');
  const summaryMdPath = path.join(REPORTS_DIR, 'summary.md');
  writeJsonReport(summaryJsonPath, summary);
  fs.mkdirSync(REPORTS_DIR, { recursive: true });
  fs.writeFileSync(summaryMdPath, markdown + '\n', 'utf8');

  if (opts.saveBaselinePath) {
    const dest = path.resolve(ROOT_DIR, opts.saveBaselinePath);
    writeJsonReport(dest, summary);
    console.log(`[run-perf] Baseline saved to ${dest}`);
  }

  console.log('\n' + markdown);
  console.log(`Summary written: ${summaryJsonPath} & ${summaryMdPath}`);

  if (!summary.passed) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('[run-perf] Fatal error:', err);
  process.exit(1);
});

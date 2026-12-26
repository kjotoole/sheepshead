#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);
const ROOT_DIR = path.resolve(__dirname, '..');
const REPORT_DIR = path.join(ROOT_DIR, 'reports', 'wcag');
const PORT = Number(process.env.WCAG_PORT || 4181);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const PLAYWRIGHT_CLI = require.resolve('@playwright/test/cli');

const args = new Set(process.argv.slice(2));
const tokensOnly = args.has('--tokens-only');
const webOnly = args.has('--web-only');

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

function runTokens() {
  const res = spawnSync(process.execPath, [path.join(__dirname, 'validate-wcag-tokens.mjs')], {
    cwd: ROOT_DIR,
    stdio: 'inherit',
  });
  return res.status ?? 1;
}

function runPlaywrightWcag() {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [
        PLAYWRIGHT_CLI,
        'test',
        'e2e/wcag.spec.ts',
        '--project=chromium',
        `--reporter=list,${path.join(__dirname, 'wcag-reporter.mjs')}`,
      ],
      {
        cwd: ROOT_DIR,
        stdio: 'inherit',
        env: { ...process.env, E2E_BASE_URL: BASE_URL },
      },
    );
    child.on('close', (code) => resolve(code ?? 1));
    child.on('error', () => resolve(1));
  });
}

async function runWeb() {
  const distIndex = path.join(ROOT_DIR, 'dist', 'index.html');
  if (!fs.existsSync(distIndex)) {
    console.error(`[run-wcag] Missing ${distIndex}. Run "npm run build:web" first.`);
    return 1;
  }

  const server = spawn(process.execPath, ['scripts/serve-e2e.mjs'], {
    cwd: ROOT_DIR,
    stdio: ['pipe', 'ignore', 'inherit'],
    env: { ...process.env, E2E_PORT: String(PORT) },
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

  process.on('SIGINT', () => {
    stopServer();
    process.exit(130);
  });
  process.on('SIGTERM', () => {
    stopServer();
    process.exit(143);
  });

  try {
    const healthy = await waitForHealth(BASE_URL);
    if (!healthy) {
      console.error(`[run-wcag] Local E2E server at ${BASE_URL} failed health check.`);
      return 1;
    }
    return await runPlaywrightWcag();
  } finally {
    stopServer();
  }
}

async function main() {
  fs.mkdirSync(REPORT_DIR, { recursive: true });
  let exitCode = 0;

  if (!webOnly) {
    const tCode = runTokens();
    if (tCode !== 0) exitCode = tCode;
  }
  if (!tokensOnly) {
    const wCode = await runWeb();
    if (wCode !== 0) exitCode = wCode;
  }

  const tokensPath = path.join(REPORT_DIR, 'tokens.json');
  const webPath = path.join(REPORT_DIR, 'web.json');
  const summary = {
    timestamp: new Date().toISOString(),
    passed: exitCode === 0,
    tokens: fs.existsSync(tokensPath) ? JSON.parse(fs.readFileSync(tokensPath, 'utf8')) : null,
    web: fs.existsSync(webPath) ? JSON.parse(fs.readFileSync(webPath, 'utf8')) : null,
  };
  fs.writeFileSync(path.join(REPORT_DIR, 'summary.json'), JSON.stringify(summary, null, 2));

  process.exit(exitCode);
}

main().catch((err) => {
  console.error('[run-wcag] Error:', err);
  process.exit(1);
});

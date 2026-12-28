import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createIsolatedPlaywrightEnv } from './playwright-env.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);
const ROOT_DIR = path.resolve(__dirname, '..');
const PORT = Number(process.env.E2E_PORT || 4173);
const externalBaseURL = process.env.E2E_BASE_URL?.trim();
const localBaseURL = `http://127.0.0.1:${PORT}`;
const PLAYWRIGHT_CLI = require.resolve('@playwright/test/cli');
const extraArgs = process.argv.slice(2);

async function waitForHealth(url, timeoutMs = 15_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/health`);
      if (res.ok) return true;
    } catch {
      // Retry until server listens
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}

function runPlaywright(baseURL, runnerEnv) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [PLAYWRIGHT_CLI, 'test', ...extraArgs], {
      cwd: ROOT_DIR,
      stdio: 'inherit',
      env: { ...runnerEnv, E2E_BASE_URL: baseURL },
    });
    child.on('close', (code) => resolve(code ?? 1));
    child.on('error', () => resolve(1));
  });
}

async function main() {
  const isolated = createIsolatedPlaywrightEnv({ prefix: 'e2e' });

  if (externalBaseURL) {
    try {
      const code = await runPlaywright(externalBaseURL, isolated.runnerEnv);
      process.exitCode = code;
    } finally {
      await isolated.cleanup();
    }
    return;
  }

  const distIndex = path.join(ROOT_DIR, 'dist', 'index.html');
  if (!fs.existsSync(distIndex)) {
    await isolated.cleanup();
    console.error(`[run-e2e] Missing ${distIndex}. Run "npm run build:web" first.`);
    process.exit(1);
  }
  const serverEngineEntry = path.join(ROOT_DIR, '.server-dist', 'engine', 'online.js');
  if (!fs.existsSync(serverEngineEntry)) {
    await isolated.cleanup();
    console.error(`[run-e2e] Missing ${serverEngineEntry}. Run "npm run build:server" first.`);
    process.exit(1);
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
      // Ignore closed stdin
    }
    try {
      server.kill('SIGTERM');
    } catch {
      // Ignore exited server
    }
  };

  process.on('SIGINT', () => {
    stopServer();
    void isolated.cleanup().finally(() => process.exit(130));
  });
  process.on('SIGTERM', () => {
    stopServer();
    void isolated.cleanup().finally(() => process.exit(143));
  });

  try {
    const healthy = await waitForHealth(localBaseURL);
    if (!healthy) {
      console.error(`[run-e2e] Local E2E server at ${localBaseURL} failed health check.`);
      process.exitCode = 1;
      return;
    }
    const code = await runPlaywright(localBaseURL, isolated.runnerEnv);
    process.exitCode = code;
  } finally {
    stopServer();
    await isolated.cleanup();
  }
}

main().catch((err) => {
  console.error('[run-e2e] Error:', err);
  process.exit(1);
});

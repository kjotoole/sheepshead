import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startMockKeycloakIdp } from './mock-keycloak-idp.mjs';
import {
  createIsolatedPlaywrightEnv,
  findAvailablePort,
  resolvePreferredE2EPort,
} from './playwright-env.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);
const ROOT_DIR = path.resolve(__dirname, '..');
const HOST = (process.env.E2E_HOST || '127.0.0.1').trim();
const externalBaseURL = process.env.E2E_BASE_URL?.trim();
const PLAYWRIGHT_CLI = require.resolve('@playwright/test/cli');
const extraArgs = process.argv.slice(2);

async function waitForHealth(url, timeoutMs = 15_000, hasExited = () => false) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (hasExited()) return false;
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

  const { port: preferredPort, explicit } = resolvePreferredE2EPort({
    argv: extraArgs,
    env: process.env,
  });
  const port = await findAvailablePort(preferredPort, {
    host: HOST,
    allowFallback: !explicit,
  });
  const localBaseURL = `http://${HOST}:${port}`;
  let mockIdp = null;
  let keycloakEnv = {};
  if (!process.env.AUTH_KEYCLOAK_ISSUER) {
    mockIdp = await startMockKeycloakIdp({ host: HOST, port: 0 });
    keycloakEnv = {
      AUTH_KEYCLOAK_ID: mockIdp.clientId,
      AUTH_KEYCLOAK_SECRET: mockIdp.clientSecret,
      AUTH_KEYCLOAK_ISSUER: mockIdp.issuer,
      ALLOW_KEYCLOAK_TEST_PROVIDER: '1',
      TEST_KEYCLOAK_USERNAME: process.env.TEST_KEYCLOAK_USERNAME || 'bob',
      TEST_KEYCLOAK_PASSWORD: process.env.TEST_KEYCLOAK_PASSWORD || 'sheepshead-test-pass',
    };
  } else {
    keycloakEnv = {
      ALLOW_KEYCLOAK_TEST_PROVIDER: '1',
      TEST_KEYCLOAK_USERNAME: process.env.TEST_KEYCLOAK_USERNAME || 'bob',
      TEST_KEYCLOAK_PASSWORD: process.env.TEST_KEYCLOAK_PASSWORD || 'sheepshead-test-pass',
    };
  }

  const server = spawn(process.execPath, ['scripts/serve-e2e.mjs'], {
    cwd: ROOT_DIR,
    stdio: ['pipe', 'ignore', 'inherit'],
    env: { ...process.env, ...keycloakEnv, E2E_PORT: String(port), E2E_HOST: HOST },
  });

  let serverExited = false;
  server.on('exit', () => {
    serverExited = true;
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
    if (mockIdp) {
      mockIdp.close().catch(() => {});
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
    const healthy = await waitForHealth(localBaseURL, 15_000, () => serverExited);
    if (!healthy) {
      console.error(`[run-e2e] Local E2E server at ${localBaseURL} failed health check.`);
      process.exitCode = 1;
      return;
    }
    const code = await runPlaywright(localBaseURL, { ...isolated.runnerEnv, ...keycloakEnv });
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

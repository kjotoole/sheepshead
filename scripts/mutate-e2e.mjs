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
const REPORT_PATH = path.join(ROOT_DIR, 'reports', 'mutation', 'e2e-mutation.json');
const PORT = Number(process.env.E2E_MUTATION_PORT || 4179);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const PLAYWRIGHT_CLI = require.resolve('@playwright/test/cli');
const EXPO_CLI = require.resolve('expo/bin/cli');

const MUTANTS = [
  {
    id: 'console-error',
    description: 'Emits an unexpected console.error on page load',
    specs: ['e2e/lobby-and-navigation.spec.ts'],
  },
  {
    id: 'page-error',
    description: 'Throws an uncaught runtime Error after initial render',
    specs: ['e2e/lobby-and-navigation.spec.ts'],
  },
  {
    id: 'horizontal-overflow',
    description: 'Appends a 150vw element on mobile viewports (< 600px)',
    specs: ['e2e/layout-matrix.spec.ts'],
  },
  {
    id: 'felt-oval-vertical-shift',
    description: 'Shifts play-felt-oval downward by 16px once trick play starts',
    specs: ['e2e/layout-matrix.spec.ts'],
  },
  {
    id: 'felt-oval-height-delta',
    description: 'Expands play-felt-oval height by 24px during trick play',
    specs: ['e2e/layout-matrix.spec.ts'],
  },
  {
    id: 'hand-bottom-clip',
    description: 'Translates play-hand-fan down by 120px so it clips below viewport',
    specs: ['e2e/layout-matrix.spec.ts'],
  },
  {
    id: 'persistence-wipe',
    description: 'Clears localStorage on every page load/navigation',
    specs: ['e2e/gameplay-and-persistence.spec.ts'],
  },
  {
    id: 'navigation-blank',
    description: 'Blanks #root when navigating to /settings',
    specs: ['e2e/lobby-and-navigation.spec.ts'],
  },
  {
    id: 'mobile-menu-broken',
    description: 'Swallows clicks on the mobile table menu button',
    specs: ['e2e/layout-matrix.spec.ts'],
  },
  {
    id: 'api-health-broken',
    description: 'Forces /api/health to return HTTP 500',
    specs: ['e2e/lobby-and-navigation.spec.ts'],
  },
  {
    id: 'missing-main-landmark',
    description: 'Removes main landmark semantics from the page',
    specs: ['e2e/web-best-practices.spec.ts'],
  },
  {
    id: 'modal-missing-inert',
    description: 'Forces #root.inert to stay false while a modal dialog is open',
    specs: ['e2e/web-best-practices.spec.ts'],
  },
  {
    id: 'gecko-hand-result-overflow',
    description: 'Forces HandResultModal Summary to overflow vertically in Firefox Gecko',
    specs: ['e2e/gecko-mobile.spec.ts'],
    project: 'firefox',
  },
  {
    id: 'gecko-dialog-missing-overscroll',
    description: 'Clears overscroll-behavior and overflow on [role="dialog"] in Firefox Gecko',
    specs: ['e2e/gecko-mobile.spec.ts'],
    project: 'firefox',
  },
];

function runCommand(cmd, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd: ROOT_DIR,
      stdio: options.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
      env: { ...process.env, ...options.env },
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let timer = null;
    if (options.timeoutMs) {
      timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGTERM');
      }, options.timeoutMs);
    }
    if (options.capture) {
      child.stdout.on('data', (d) => {
        stdout += d.toString();
      });
      child.stderr.on('data', (d) => {
        stderr += d.toString();
      });
    }
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });
  });
}

async function waitForHealth(url, timeoutMs = 15_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/health`);
      if (res.ok) return true;
    } catch {
      // Wait and retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

async function main() {
  const skipBuild = process.argv.includes('--skip-build');
  const distIndex = path.join(ROOT_DIR, 'dist', 'index.html');
  const serverEngineEntry = path.join(ROOT_DIR, '.server-dist', 'engine', 'online.js');

  if (!skipBuild || !fs.existsSync(serverEngineEntry)) {
    console.log('[mutate-e2e] Building server engine (.server-dist/)...');
    const tscCli = path.join(ROOT_DIR, 'node_modules', 'typescript', 'bin', 'tsc');
    const srvBuild = await runCommand(process.execPath, [tscCli, '-p', 'tsconfig.server.json']);
    if (srvBuild.code !== 0) {
      console.error('[mutate-e2e] build:server failed.');
      process.exit(1);
    }
  }

  if (!skipBuild || !fs.existsSync(distIndex)) {
    console.log('[mutate-e2e] Building web bundle (dist/)...');
    const build = await runCommand(process.execPath, [EXPO_CLI, 'export', '--platform', 'web'], {
      env: { CI: '1', EXPO_NO_TELEMETRY: '1' },
    });
    if (build.code !== 0) {
      console.error('[mutate-e2e] build:web failed.');
      process.exit(1);
    }
  } else {
    console.log('[mutate-e2e] Skipping build (--skip-build). Using existing dist/.');
  }

  console.log(`[mutate-e2e] Starting shared E2E server at ${BASE_URL}...`);
  const server = spawn(process.execPath, ['scripts/serve-e2e.mjs'], {
    cwd: ROOT_DIR,
    stdio: ['pipe', 'ignore', 'pipe'],
    env: { ...process.env, E2E_PORT: String(PORT) },
  });

  const cleanup = () => {
    try {
      server.stdin?.end();
    } catch {
      // Ignore closed stdin
    }
    try {
      server.kill('SIGTERM');
    } catch {
      // Ignore already exited
    }
  };
  process.on('SIGINT', () => {
    cleanup();
    process.exit(130);
  });
  process.on('SIGTERM', () => {
    cleanup();
    process.exit(143);
  });

  try {
    const healthy = await waitForHealth(BASE_URL);
    if (!healthy) {
      throw new Error(`Shared E2E server at ${BASE_URL} failed health check.`);
    }

    const results = [];
    for (const mutant of MUTANTS) {
      const start = Date.now();
      const project = mutant.project || 'chromium';
      const isolated = createIsolatedPlaywrightEnv({ prefix: `mutate-${mutant.id}` });
      const args = [
        PLAYWRIGHT_CLI,
        'test',
        ...mutant.specs,
        `--project=${project}`,
        '--reporter=line',
        '--retries=0',
        '--workers=2',
      ];
      let run;
      try {
        run = await runCommand(process.execPath, args, {
          capture: true,
          timeoutMs: 90_000,
          env: {
            ...isolated.runnerEnv,
            E2E_BASE_URL: BASE_URL,
            E2E_MUTANT: mutant.id,
            CI: '1',
          },
        });
      } finally {
        await isolated.cleanup();
      }
      const durationMs = Date.now() - start;
      const status = run.timedOut ? 'TIMEOUT' : run.code !== 0 ? 'KILLED' : 'SURVIVED';
      results.push({
        id: mutant.id,
        description: mutant.description,
        specs: mutant.specs,
        status,
        exitCode: run.code,
        durationMs,
      });
      const badge = status === 'KILLED' ? '✓ KILLED  ' : status === 'TIMEOUT' ? '⏱ TIMEOUT ' : '✗ SURVIVED';
      console.log(`  ${badge}  ${mutant.id.padEnd(26)} (${(durationMs / 1000).toFixed(1)}s) — ${mutant.description}`);
    }

    const killed = results.filter((r) => r.status === 'KILLED').length;
    const survived = results.filter((r) => r.status === 'SURVIVED').length;
    const timedOut = results.filter((r) => r.status === 'TIMEOUT').length;
    const score = Number(((killed / results.length) * 100).toFixed(1));

    const summary = {
      timestamp: new Date().toISOString(),
      total: results.length,
      killed,
      survived,
      timedOut,
      mutationScorePercent: score,
      results,
    };

    fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
    fs.writeFileSync(REPORT_PATH, JSON.stringify(summary, null, 2));

    console.log('\n[mutate-e2e] Summary:');
    console.log(`  Killed: ${killed}/${results.length}  |  Survived: ${survived}  |  Timeout: ${timedOut}  |  Score: ${score}%`);
    console.log(`  Report: ${path.relative(ROOT_DIR, REPORT_PATH)}`);

    if (survived > 0 || timedOut > 0) {
      process.exitCode = 1;
    }
  } finally {
    cleanup();
  }
}

main().catch((err) => {
  console.error('[mutate-e2e] Error:', err);
  process.exit(1);
});

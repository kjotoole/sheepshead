import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_TEST_GROUPS = [
  {
    name: 'engine-utils',
    files: [
      '.test-dist/utils/__tests__/webA11y.test.js',
      '.test-dist/utils/__tests__/sheepsheadIcons.test.js',
      '.test-dist/utils/__tests__/newGamePreset.test.js',
      '.test-dist/utils/__tests__/primaryNav.test.js',
      '.test-dist/utils/__tests__/routePreload.test.js',
      '.test-dist/utils/__tests__/authConfigCore.test.js',
      '.test-dist/utils/__tests__/authSheet.test.js',
      '.test-dist/utils/__tests__/authBackGuard.test.js',
      '.test-dist/utils/__tests__/webAuthPopup.test.js',
      '.test-dist/utils/__tests__/nativeTicketDedupe.test.js',
      '.test-dist/utils/__tests__/modalLayout.test.js',
      '.test-dist/utils/__tests__/soundLogic.test.js',
      '.test-dist/engine/__tests__/academy.test.js',
      '.test-dist/engine/__tests__/online.test.js',
      '.test-dist/engine/__tests__/handHistory.test.js',
    ],
    timeoutMs: 12_000,
    testTimeoutMs: 8_000,
  },
  {
    name: 'server',
    files: [
      'server/__tests__/oauthValidation.test.mjs',
      'server/__tests__/authConfig.test.mjs',
      'server/__tests__/authAdapter.test.mjs',
      'server/__tests__/webSecurity.test.mjs',
      'server/__tests__/onlineDisconnectAndRaces.test.mjs',
      'server/__tests__/roomService.test.mjs',
      'server/__tests__/handHistory.test.mjs',
    ],
    timeoutMs: 12_000,
    testTimeoutMs: 8_000,
  },
];

/**
 * Runs a group of Node unit test files in a single child process (`--test-isolation=none`)
 * with `--test-force-exit` and a hard watchdog using direct `child.kill('SIGKILL')`.
 *
 * Avoids Stryker's Windows `tree-kill` (`taskkill /T /F`) hang path because the watchdog
 * terminates the single `node.exe` process before Stryker's `TimeoutDecorator` ever fires.
 */
export function runNodeTestGroup(files, options = {}) {
  const {
    cwd = process.cwd(),
    timeoutMs = 12_000,
    testTimeoutMs = 8_000,
    execPath = process.execPath,
    env = process.env,
    stdio = 'inherit',
  } = options;

  return new Promise((resolve) => {
    let settled = false;
    let fallbackTimer = null;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(watchdogTimer);
      if (fallbackTimer) clearTimeout(fallbackTimer);
      resolve(result);
    };

    const args = [
      '--test',
      '--test-isolation=none',
      '--test-force-exit',
      `--test-timeout=${testTimeoutMs}`,
      ...files,
    ];

    const child = spawn(execPath, args, {
      cwd,
      env,
      stdio,
      windowsHide: true,
    });

    const watchdogTimer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // Process already exited.
      }
      fallbackTimer = setTimeout(() => {
        finish({ code: 124, timedOut: true });
      }, 1_000);
      fallbackTimer.unref?.();
    }, timeoutMs);
    watchdogTimer.unref?.();

    child.once('error', () => {
      finish({ code: 1, timedOut: false });
    });

    child.once('close', (code, signal) => {
      if (signal === 'SIGKILL') {
        finish({ code: 124, timedOut: true });
      } else {
        finish({ code: code ?? 1, timedOut: false });
      }
    });
  });
}

/**
 * Runs test groups sequentially and fast-fails on the first non-zero exit code so
 * killed mutants return quickly without running unaffected groups.
 */
export async function runMutationTestGroups(groups = DEFAULT_TEST_GROUPS, options = {}) {
  for (let i = 0; i < groups.length; i += 1) {
    const group = groups[i];
    const result = await runNodeTestGroup(group.files, {
      ...options,
      timeoutMs: group.timeoutMs ?? options.timeoutMs,
      testTimeoutMs: group.testTimeoutMs ?? options.testTimeoutMs,
    });
    if (result.code !== 0) {
      return {
        exitCode: result.code,
        timedOut: result.timedOut,
        failedGroupIndex: i,
      };
    }
  }
  return {
    exitCode: 0,
    timedOut: false,
    failedGroupIndex: -1,
  };
}

const isMainModule =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  runMutationTestGroups().then((result) => {
    process.exit(result.exitCode);
  });
}

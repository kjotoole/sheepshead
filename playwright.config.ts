import { defineConfig, devices } from '@playwright/test';

interface FsLike {
  mkdirSync(target: string, options?: { recursive?: boolean }): void;
}
interface PathLike {
  join(...segments: string[]): string;
}

function getNodeModule<T>(id: string): T {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require(id) as T;
}

function resolveIsolatedFirefoxDirs(): {
  tmpDir: string;
  appDataDir: string;
  localAppDataDir: string;
} {
  const existingTmp = process.env.E2E_TMP_DIR;
  const existingAppData = process.env.E2E_FIREFOX_APPDATA;
  const existingLocalAppData = process.env.E2E_FIREFOX_LOCAL_APPDATA;

  if (existingTmp && existingAppData && existingLocalAppData) {
    return {
      tmpDir: existingTmp,
      appDataDir: existingAppData,
      localAppDataDir: existingLocalAppData,
    };
  }

  const fs = getNodeModule<FsLike>('node:fs');
  const path = getNodeModule<PathLike>('node:path');
  const rootDir = path.join(
    process.cwd(),
    '.playwright-tmp',
    `direct-${process.pid}-${Date.now()}`,
  );
  const tmpDir = path.join(rootDir, 'tmp');
  const appDataDir = path.join(rootDir, 'firefox-appdata');
  const localAppDataDir = path.join(rootDir, 'firefox-local-appdata');

  fs.mkdirSync(tmpDir, { recursive: true });
  fs.mkdirSync(appDataDir, { recursive: true });
  fs.mkdirSync(localAppDataDir, { recursive: true });

  // Preserve process.env.LOCALAPPDATA so Playwright can locate %LOCALAPPDATA%\ms-playwright.
  process.env.TEMP = tmpDir;
  process.env.TMP = tmpDir;
  process.env.TMPDIR = tmpDir;
  process.env.E2E_TMP_DIR = tmpDir;
  process.env.E2E_FIREFOX_APPDATA = appDataDir;
  process.env.E2E_FIREFOX_LOCAL_APPDATA = localAppDataDir;
  process.env.E2E_DIRECT_TMP_ROOT = rootDir;

  return { tmpDir, appDataDir, localAppDataDir };
}

function buildFirefoxLaunchEnv(): Record<string, string> {
  const { tmpDir, appDataDir, localAppDataDir } = resolveIsolatedFirefoxDirs();
  const headed = process.argv.includes('--headed') || Boolean(process.env.PWDEBUG);
  const env: Record<string, string> = {};

  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === 'string') {
      env[key] = value;
    }
  }

  env.MOZ_LAUNCHER_PROCESS = '0';
  env.MOZ_APP_DATA = appDataDir;
  env.MOZ_LOCAL_APP_DATA = localAppDataDir;
  env.TEMP = tmpDir;
  env.TMP = tmpDir;
  env.TMPDIR = tmpDir;
  env.XRE_NO_WINDOWS_CRASH_DIALOG = '1';
  env.MOZ_CRASHREPORTER_DISABLE = '1';
  env.MOZ_DISABLE_AUTO_SAFE_MODE = '1';
  env.MOZ_DISABLE_CONTENT_SANDBOX = '1';
  env.MOZ_DISABLE_GPU_SANDBOX = '1';
  env.MOZ_DISABLE_RDD_SANDBOX = '1';
  env.MOZ_DISABLE_SOCKET_PROCESS_SANDBOX = '1';
  env.MOZ_DISABLE_UTILITY_SANDBOX = '1';

  if (process.platform === 'win32') {
    env.APPDATA = appDataDir;
    env.LOCALAPPDATA = localAppDataDir;
  }

  if (headed) {
    delete env.MOZ_HEADLESS;
  } else {
    env.MOZ_HEADLESS = '1';
  }

  return env;
}

const firefoxLaunchEnv = buildFirefoxLaunchEnv();
const externalBaseURL = process.env.E2E_BASE_URL?.trim();
const port = Number(process.env.E2E_PORT || 4173);
const localBaseURL = `http://127.0.0.1:${port}`;
const baseURL = externalBaseURL || localBaseURL;

export default defineConfig({
  testDir: './e2e',
  globalTeardown: './e2e/globalTeardown.mjs',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  timeout: 45_000,
  expect: {
    timeout: 10_000,
  },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      testIgnore: ['**/gecko-*.spec.ts'],
    },
    {
      name: 'firefox',
      use: {
        ...devices['Desktop Firefox'],
        launchOptions: {
          env: firefoxLaunchEnv,
          firefoxUserPrefs: {
            'browser.launcherProcess.enabled': false,
            'toolkit.startup.max_resumed_crashes': -1,
            'browser.sessionstore.resume_from_crash': false,
            'security.sandbox.content.level': 0,
            'security.sandbox.gpu.level': 0,
          },
        },
      },
      testMatch: [
        '**/gecko-mobile.spec.ts',
        '**/lobby-and-navigation.spec.ts',
        '**/gameplay-and-persistence.spec.ts',
        '**/web-best-practices.spec.ts',
      ],
    },
  ],
  webServer: externalBaseURL
    ? undefined
    : {
        command: 'node scripts/serve-e2e.mjs',
        url: `${localBaseURL}/health`,
        reuseExistingServer: !process.env.CI,
        timeout: 30_000,
        env: {
          E2E_PORT: String(port),
        },
      },
});

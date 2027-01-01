import { defineConfig, devices } from '@playwright/test';
import {
  buildFirefoxLaunchEnv,
  buildFirefoxUserPrefs,
  createIsolatedPlaywrightEnv,
  resolvePreferredE2EPort,
} from './scripts/playwright-env.mjs';

function resolveFirefoxDirs() {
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

  const isolated = createIsolatedPlaywrightEnv({ prefix: 'direct' });
  // Preserve process.env.LOCALAPPDATA so Playwright can locate %LOCALAPPDATA%\ms-playwright.
  process.env.TEMP = isolated.tmpDir;
  process.env.TMP = isolated.tmpDir;
  process.env.TMPDIR = isolated.tmpDir;
  process.env.E2E_TMP_DIR = isolated.tmpDir;
  process.env.E2E_FIREFOX_APPDATA = isolated.firefoxAppDataDir;
  process.env.E2E_FIREFOX_LOCAL_APPDATA = isolated.firefoxLocalAppDataDir;
  process.env.E2E_DIRECT_TMP_ROOT = isolated.rootDir;

  return {
    tmpDir: isolated.tmpDir,
    appDataDir: isolated.firefoxAppDataDir,
    localAppDataDir: isolated.firefoxLocalAppDataDir,
  };
}

const externalBaseURL = process.env.E2E_BASE_URL?.trim();
const { port } = resolvePreferredE2EPort({ argv: process.argv, env: process.env });
const localBaseURL = `http://127.0.0.1:${port}`;
const baseURL = externalBaseURL || localBaseURL;
const { tmpDir, appDataDir, localAppDataDir } = resolveFirefoxDirs();
const headed = process.argv.includes('--headed') || Boolean(process.env.PWDEBUG);
const firefoxLaunchEnv = buildFirefoxLaunchEnv({
  baseEnv: process.env,
  tmpDir,
  appDataDir,
  localAppDataDir,
  headed,
  targetBaseURL: baseURL,
});
const firefoxUserPrefs = buildFirefoxUserPrefs({ targetBaseURL: baseURL });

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
          firefoxUserPrefs,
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

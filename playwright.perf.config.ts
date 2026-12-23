import { defineConfig, devices } from '@playwright/test';

const externalBaseURL = (process.env.PERF_BASE_URL || process.env.E2E_BASE_URL || '').trim();
const port = Number(process.env.PERF_PORT || 4174);
const localBaseURL = `http://127.0.0.1:${port}`;
const baseURL = externalBaseURL || localBaseURL;

export default defineConfig({
  testDir: './perf',
  testMatch: /.*\.perf\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  timeout: 60_000,
  expect: {
    timeout: 15_000,
  },
  reporter: [['list'], ['./perf/web-reporter.mjs']],
  use: {
    baseURL,
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
  projects: [
    {
      name: 'chromium-perf',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: externalBaseURL
    ? undefined
    : {
        command: 'node scripts/serve-e2e.mjs',
        url: `${localBaseURL}/health`,
        reuseExistingServer: false,
        timeout: 30_000,
        env: {
          E2E_PORT: String(port),
        },
      },
});

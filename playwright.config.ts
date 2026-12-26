import { defineConfig, devices } from '@playwright/test';

const externalBaseURL = process.env.E2E_BASE_URL?.trim();
const port = Number(process.env.E2E_PORT || 4173);
const localBaseURL = `http://127.0.0.1:${port}`;
const baseURL = externalBaseURL || localBaseURL;

export default defineConfig({
  testDir: './e2e',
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
      use: { ...devices['Desktop Firefox'] },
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

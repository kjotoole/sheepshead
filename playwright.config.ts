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

const DEFAULT_E2E_PORT = 4173;
const DEFAULT_FIREFOX_E2E_PORT = 4175;
const LOOPBACK_NO_PROXY_ENTRIES = ['localhost', '127.0.0.1', '::1', '[::1]'];
const PROXY_ENV_KEYS = [
  'http_proxy',
  'https_proxy',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'all_proxy',
  'ALL_PROXY',
];

function parseValidPort(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const port = Number(trimmed);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
}

function isLoopbackUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return true;
  try {
    const { hostname } = new URL(rawUrl);
    const normalized = hostname.replace(/^\[|\]$/g, '').toLowerCase();
    return (
      normalized === 'localhost' ||
      normalized === '127.0.0.1' ||
      normalized === '::1' ||
      normalized.startsWith('127.')
    );
  } catch {
    return false;
  }
}

function isFirefoxOnlyInvocation(argv: string[]): boolean {
  const projects: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--project=')) {
      const value = arg.slice('--project='.length).trim().toLowerCase();
      if (value) projects.push(value);
    } else if (arg === '--project' && i + 1 < argv.length) {
      const value = argv[i + 1].trim().toLowerCase();
      if (value) projects.push(value);
      i += 1;
    }
  }
  return projects.length > 0 && projects.every((project) => project === 'firefox');
}

function resolvePreferredE2EPort(argv: string[], env: NodeJS.ProcessEnv): number {
  const explicitPort = parseValidPort(env.E2E_PORT);
  if (explicitPort !== null) return explicitPort;
  if (isFirefoxOnlyInvocation(argv)) {
    return parseValidPort(env.E2E_FIREFOX_PORT) ?? DEFAULT_FIREFOX_E2E_PORT;
  }
  return DEFAULT_E2E_PORT;
}

function mergeNoProxy(existingValue = ''): string {
  const seen = new Set<string>();
  const entries: string[] = [];
  for (const part of existingValue.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      entries.push(trimmed);
    }
  }
  for (const required of LOOPBACK_NO_PROXY_ENTRIES) {
    const key = required.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      entries.push(required);
    }
  }
  return entries.join(',');
}

function buildFirefoxLaunchEnv(loopbackTarget: boolean): Record<string, string> {
  const { tmpDir, appDataDir, localAppDataDir } = resolveIsolatedFirefoxDirs();
  const headed = process.argv.includes('--headed') || Boolean(process.env.PWDEBUG);
  const env: Record<string, string> = {};

  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === 'string') {
      env[key] = value;
    }
  }

  if (loopbackTarget) {
    for (const key of PROXY_ENV_KEYS) {
      delete env[key];
    }
  }

  const mergedNoProxy = mergeNoProxy(env.NO_PROXY || env.no_proxy);
  env.NO_PROXY = mergedNoProxy;
  env.no_proxy = mergedNoProxy;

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

function buildFirefoxUserPrefs(loopbackTarget: boolean): Record<string, string | number | boolean> {
  const prefs: Record<string, string | number | boolean> = {
    'browser.launcherProcess.enabled': false,
    'toolkit.startup.max_resumed_crashes': -1,
    'browser.sessionstore.resume_from_crash': false,
    'security.sandbox.content.level': 0,
    'security.sandbox.gpu.level': 0,
    'network.proxy.no_proxies_on': LOOPBACK_NO_PROXY_ENTRIES.join(', '),
    'network.proxy.allow_hijacking_localhost': false,
  };
  if (loopbackTarget) {
    prefs['network.proxy.type'] = 0;
  }
  return prefs;
}

const externalBaseURL = process.env.E2E_BASE_URL?.trim();
const port = resolvePreferredE2EPort(process.argv, process.env);
const localBaseURL = `http://127.0.0.1:${port}`;
const baseURL = externalBaseURL || localBaseURL;
const loopbackTarget = isLoopbackUrl(baseURL);
const firefoxLaunchEnv = buildFirefoxLaunchEnv(loopbackTarget);
const firefoxUserPrefs = buildFirefoxUserPrefs(loopbackTarget);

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

import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

export const PLAYWRIGHT_TMP_BASE = path.join(ROOT_DIR, '.playwright-tmp');
export const DEFAULT_E2E_PORT = 4173;
export const DEFAULT_FIREFOX_E2E_PORT = 4175;
export const LOOPBACK_NO_PROXY_ENTRIES = ['localhost', '127.0.0.1', '::1', '[::1]'];
export const PROXY_ENV_KEYS = [
  'http_proxy',
  'https_proxy',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'all_proxy',
  'ALL_PROXY',
];

const RETRYABLE_RM_CODES = new Set(['EBUSY', 'EPERM', 'ENOTEMPTY']);

function parseValidPort(raw) {
  if (raw === undefined || raw === null) return null;
  const trimmed = String(raw).trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const port = Number(trimmed);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
}

/**
 * Returns true when `rawUrl` is omitted or targets a loopback host
 * (`localhost`, `127.x.x.x`, or `::1`).
 */
export function isLoopbackUrl(rawUrl) {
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

/**
 * Returns true iff at least one `--project` flag is present and every selected
 * project is `firefox`.
 */
export function isFirefoxOnlyInvocation(argv = process.argv) {
  const projects = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (typeof arg !== 'string') continue;
    if (arg.startsWith('--project=')) {
      const value = arg.slice('--project='.length).trim().toLowerCase();
      if (value) projects.push(value);
    } else if (arg === '--project' && i + 1 < argv.length) {
      const value = String(argv[i + 1]).trim().toLowerCase();
      if (value) projects.push(value);
      i += 1;
    }
  }
  return projects.length > 0 && projects.every((project) => project === 'firefox');
}

/**
 * Resolves the preferred local E2E server port.
 * Uses `E2E_PORT` explicitly when valid, otherwise `E2E_FIREFOX_PORT` (or 4175)
 * for Firefox-only invocations so they do not collide with Chromium on 4173.
 */
export function resolvePreferredE2EPort({ argv = process.argv, env = process.env } = {}) {
  const explicitPort = parseValidPort(env.E2E_PORT);
  if (explicitPort !== null) {
    return { port: explicitPort, explicit: true };
  }
  if (isFirefoxOnlyInvocation(argv)) {
    const firefoxPort = parseValidPort(env.E2E_FIREFOX_PORT);
    return { port: firefoxPort ?? DEFAULT_FIREFOX_E2E_PORT, explicit: false };
  }
  return { port: DEFAULT_E2E_PORT, explicit: false };
}

function tryBindPort(port, host) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', (err) => {
      reject(err);
    });
    server.listen(port, host, () => {
      const address = server.address();
      const boundPort = address && typeof address === 'object' ? address.port : port;
      server.close((closeErr) => {
        if (closeErr) {
          reject(closeErr);
        } else {
          resolve(boundPort);
        }
      });
    });
  });
}

/**
 * Probes `preferredPort` on `host`, falling back to an OS-assigned ephemeral port
 * on `EADDRINUSE` when `allowFallback` is true.
 */
export async function findAvailablePort(
  preferredPort,
  { host = '127.0.0.1', allowFallback = true } = {},
) {
  try {
    return await tryBindPort(preferredPort, host);
  } catch (err) {
    const code = err && typeof err === 'object' ? err.code : undefined;
    if (code === 'EADDRINUSE' && allowFallback) {
      return tryBindPort(0, host);
    }
    throw err;
  }
}

/**
 * Merges loopback bypass entries into a comma-separated NO_PROXY list,
 * deduplicating case-insensitively while preserving existing entry order.
 */
export function mergeNoProxy(existingValue = '') {
  const seen = new Set();
  const entries = [];
  for (const part of String(existingValue || '').split(',')) {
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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Best-effort recursive removal with short retries on Windows file-lock codes
 * (EBUSY, EPERM, ENOTEMPTY) so Firefox teardown races do not leave stale profiles.
 */
export async function removeDirWithRetry(dirPath, { attempts = 8, delayMs = 150 } = {}) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      fs.rmSync(dirPath, { recursive: true, force: true });
      return true;
    } catch (err) {
      const code = err && typeof err === 'object' ? err.code : undefined;
      if (code === 'ENOENT') return true;
      if (!code || !RETRYABLE_RM_CODES.has(code) || i === attempts - 1) {
        return false;
      }
      await sleep(delayMs);
    }
  }
  return false;
}

/**
 * Removes stale subdirectories inside `baseDir` older than `maxAgeMs`.
 * Errors on individual entries (e.g. active runs or Windows locks) are ignored.
 */
export function sweepStalePlaywrightTempDirs(
  baseDir = PLAYWRIGHT_TMP_BASE,
  maxAgeMs = 60 * 60 * 1000,
) {
  let entries;
  try {
    entries = fs.readdirSync(baseDir, { withFileTypes: true });
  } catch {
    return 0;
  }

  const cutoff = Date.now() - maxAgeMs;
  let removed = 0;
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const fullPath = path.join(baseDir, entry.name);
    try {
      const stat = fs.statSync(fullPath);
      if (stat.mtimeMs < cutoff) {
        fs.rmSync(fullPath, { recursive: true, force: true });
        removed += 1;
      }
    } catch {
      // Ignore busy/permission/missing entries
    }
  }
  return removed;
}

/**
 * Builds the launch environment passed directly to `firefox.exe` via Playwright's
 * `launchOptions.env`. Keeps Playwright's browser discovery untouched (resolution
 * happens in the Node host before `launchOptions.env` is applied).
 *
 * @param {object} [options]
 * @param {NodeJS.ProcessEnv} [options.baseEnv]
 * @param {string} [options.tmpDir]
 * @param {string} [options.appDataDir]
 * @param {string} [options.localAppDataDir]
 * @param {boolean} [options.headed]
 * @param {NodeJS.Platform} [options.platform]
 * @param {string} [options.targetBaseURL]
 * @returns {Record<string, string | undefined>}
 */
export function buildFirefoxLaunchEnv({
  baseEnv = process.env,
  tmpDir,
  appDataDir,
  localAppDataDir,
  headed = false,
  platform = process.platform,
  targetBaseURL,
} = {}) {
  const env = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (typeof value === 'string') {
      env[key] = value;
    }
  }

  const loopbackTarget = isLoopbackUrl(targetBaseURL);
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

  if (platform === 'win32') {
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

/**
 * Builds Firefox user preferences for isolated sandbox runs and loopback proxy bypass.
 */
export function buildFirefoxUserPrefs({ targetBaseURL } = {}) {
  const prefs = {
    'browser.launcherProcess.enabled': false,
    'toolkit.startup.max_resumed_crashes': -1,
    'browser.sessionstore.resume_from_crash': false,
    'security.sandbox.content.level': 0,
    'security.sandbox.gpu.level': 0,
    'network.proxy.no_proxies_on': LOOPBACK_NO_PROXY_ENTRIES.join(', '),
    'network.proxy.allow_hijacking_localhost': false,
  };
  if (isLoopbackUrl(targetBaseURL)) {
    prefs['network.proxy.type'] = 0;
  }
  return prefs;
}

/**
 * Creates isolated workspace-local temp and Firefox AppData directories for a
 * Playwright run. `runnerEnv` intentionally preserves `LOCALAPPDATA` so Playwright's
 * Node process can still locate `%LOCALAPPDATA%\ms-playwright\firefox-*`.
 */
export function createIsolatedPlaywrightEnv({
  prefix = 'run',
  baseEnv = process.env,
  baseDir = PLAYWRIGHT_TMP_BASE,
} = {}) {
  sweepStalePlaywrightTempDirs(baseDir);

  const rand = crypto.randomBytes(4).toString('hex');
  const rootDir = path.join(baseDir, `${prefix}-${process.pid}-${Date.now()}-${rand}`);
  const tmpDir = path.join(rootDir, 'tmp');
  const firefoxAppDataDir = path.join(rootDir, 'firefox-appdata');
  const firefoxLocalAppDataDir = path.join(rootDir, 'firefox-local-appdata');

  fs.mkdirSync(tmpDir, { recursive: true });
  fs.mkdirSync(firefoxAppDataDir, { recursive: true });
  fs.mkdirSync(firefoxLocalAppDataDir, { recursive: true });

  const runnerEnv = {
    ...baseEnv,
    TEMP: tmpDir,
    TMP: tmpDir,
    TMPDIR: tmpDir,
    E2E_TMP_DIR: tmpDir,
    E2E_FIREFOX_APPDATA: firefoxAppDataDir,
    E2E_FIREFOX_LOCAL_APPDATA: firefoxLocalAppDataDir,
  };

  const cleanup = async () => {
    await removeDirWithRetry(rootDir);
    try {
      const remaining = fs.readdirSync(baseDir);
      if (remaining.length === 0) {
        fs.rmdirSync(baseDir);
      }
    } catch {
      // Ignore if missing or not empty
    }
  };

  return {
    rootDir,
    tmpDir,
    firefoxAppDataDir,
    firefoxLocalAppDataDir,
    runnerEnv,
    cleanup,
  };
}

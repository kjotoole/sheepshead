import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

export const PLAYWRIGHT_TMP_BASE = path.join(ROOT_DIR, '.playwright-tmp');

const RETRYABLE_RM_CODES = new Set(['EBUSY', 'EPERM', 'ENOTEMPTY']);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isHeadedInvocation(argv = process.argv, env = process.env) {
  return argv.includes('--headed') || Boolean(env.PWDEBUG);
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
 */
export function buildFirefoxLaunchEnv({
  baseEnv = process.env,
  tmpDir,
  appDataDir,
  localAppDataDir,
  headed = false,
  platform = process.platform,
} = {}) {
  const env = {};
  for (const [key, value] of Object.entries(baseEnv)) {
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

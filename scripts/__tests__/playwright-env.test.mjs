import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  buildFirefoxLaunchEnv,
  createIsolatedPlaywrightEnv,
  sweepStalePlaywrightTempDirs,
} from '../playwright-env.mjs';

describe('playwright-env', () => {
  it('creates isolated temp and Firefox AppData dirs without clobbering LOCALAPPDATA', async () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-env-test-'));
    try {
      const sentinelLocalAppData = 'C:\\Users\\example\\AppData\\Local';
      const isolated = createIsolatedPlaywrightEnv({
        prefix: 'unit',
        baseDir,
        baseEnv: { LOCALAPPDATA: sentinelLocalAppData, FOO: 'bar' },
      });

      assert.equal(fs.existsSync(isolated.tmpDir), true);
      assert.equal(fs.existsSync(isolated.firefoxAppDataDir), true);
      assert.equal(fs.existsSync(isolated.firefoxLocalAppDataDir), true);
      assert.equal(isolated.runnerEnv.TEMP, isolated.tmpDir);
      assert.equal(isolated.runnerEnv.TMP, isolated.tmpDir);
      assert.equal(isolated.runnerEnv.TMPDIR, isolated.tmpDir);
      assert.equal(isolated.runnerEnv.E2E_TMP_DIR, isolated.tmpDir);
      assert.equal(isolated.runnerEnv.E2E_FIREFOX_APPDATA, isolated.firefoxAppDataDir);
      assert.equal(isolated.runnerEnv.E2E_FIREFOX_LOCAL_APPDATA, isolated.firefoxLocalAppDataDir);
      assert.equal(isolated.runnerEnv.LOCALAPPDATA, sentinelLocalAppData);
      assert.equal(isolated.runnerEnv.FOO, 'bar');

      await isolated.cleanup();
      assert.equal(fs.existsSync(isolated.rootDir), false);
    } finally {
      fs.rmSync(baseDir, { recursive: true, force: true });
    }
  });

  it('builds headless Firefox launch env with Windows isolation and anti-dialog flags', () => {
    const env = buildFirefoxLaunchEnv({
      baseEnv: { PATH: 'C:\\Windows', UNDEF: undefined, MOZ_HEADLESS: '0' },
      tmpDir: 'C:\\repo\\.playwright-tmp\\tmp',
      appDataDir: 'C:\\repo\\.playwright-tmp\\firefox-appdata',
      localAppDataDir: 'C:\\repo\\.playwright-tmp\\firefox-local-appdata',
      headed: false,
      platform: 'win32',
    });

    assert.equal(env.MOZ_LAUNCHER_PROCESS, '0');
    assert.equal(env.MOZ_HEADLESS, '1');
    assert.equal(env.MOZ_APP_DATA, 'C:\\repo\\.playwright-tmp\\firefox-appdata');
    assert.equal(env.MOZ_LOCAL_APP_DATA, 'C:\\repo\\.playwright-tmp\\firefox-local-appdata');
    assert.equal(env.APPDATA, 'C:\\repo\\.playwright-tmp\\firefox-appdata');
    assert.equal(env.LOCALAPPDATA, 'C:\\repo\\.playwright-tmp\\firefox-local-appdata');
    assert.equal(env.TEMP, 'C:\\repo\\.playwright-tmp\\tmp');
    assert.equal(env.TMP, 'C:\\repo\\.playwright-tmp\\tmp');
    assert.equal(env.TMPDIR, 'C:\\repo\\.playwright-tmp\\tmp');
    assert.equal(env.XRE_NO_WINDOWS_CRASH_DIALOG, '1');
    assert.equal(env.MOZ_CRASHREPORTER_DISABLE, '1');
    assert.equal(env.MOZ_DISABLE_AUTO_SAFE_MODE, '1');
    assert.equal(env.MOZ_DISABLE_CONTENT_SANDBOX, '1');
    assert.equal(env.MOZ_DISABLE_GPU_SANDBOX, '1');
    assert.equal(env.MOZ_DISABLE_RDD_SANDBOX, '1');
    assert.equal(env.MOZ_DISABLE_SOCKET_PROCESS_SANDBOX, '1');
    assert.equal(env.MOZ_DISABLE_UTILITY_SANDBOX, '1');
    assert.equal('UNDEF' in env, false);
  });

  it('omits MOZ_HEADLESS when headed mode is requested', () => {
    const env = buildFirefoxLaunchEnv({
      baseEnv: { MOZ_HEADLESS: '1' },
      tmpDir: '/tmp/pw/tmp',
      appDataDir: '/tmp/pw/appdata',
      localAppDataDir: '/tmp/pw/local-appdata',
      headed: true,
      platform: 'linux',
    });

    assert.equal('MOZ_HEADLESS' in env, false);
    assert.equal('APPDATA' in env, false);
    assert.equal('LOCALAPPDATA' in env, false);
    assert.equal(env.MOZ_LAUNCHER_PROCESS, '0');
  });

  it('sweeps stale directories while preserving fresh ones', () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-sweep-test-'));
    try {
      const staleDir = path.join(baseDir, 'stale');
      const freshDir = path.join(baseDir, 'fresh');
      fs.mkdirSync(staleDir);
      fs.mkdirSync(freshDir);

      const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
      fs.utimesSync(staleDir, twoHoursAgo, twoHoursAgo);

      const removed = sweepStalePlaywrightTempDirs(baseDir, 60 * 60 * 1000);
      assert.equal(removed, 1);
      assert.equal(fs.existsSync(staleDir), false);
      assert.equal(fs.existsSync(freshDir), true);
    } finally {
      fs.rmSync(baseDir, { recursive: true, force: true });
    }
  });
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  DEFAULT_E2E_PORT,
  DEFAULT_FIREFOX_E2E_PORT,
  buildFirefoxLaunchEnv,
  buildFirefoxUserPrefs,
  createIsolatedPlaywrightEnv,
  findAvailablePort,
  isFirefoxOnlyInvocation,
  isLoopbackUrl,
  mergeNoProxy,
  resolvePreferredE2EPort,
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

  it('detects loopback URLs accurately', () => {
    assert.equal(isLoopbackUrl(undefined), true);
    assert.equal(isLoopbackUrl(''), true);
    assert.equal(isLoopbackUrl('http://127.0.0.1:4173'), true);
    assert.equal(isLoopbackUrl('http://localhost:4175/health'), true);
    assert.equal(isLoopbackUrl('http://[::1]:4173'), true);
    assert.equal(isLoopbackUrl('http://127.0.0.2:8080'), true);
    assert.equal(isLoopbackUrl('https://example.com'), false);
    assert.equal(isLoopbackUrl('https://sheepshead-abc.run.app'), false);
    assert.equal(isLoopbackUrl('not-a-valid-url'), false);
  });

  it('detects Firefox-only Playwright invocations', () => {
    assert.equal(isFirefoxOnlyInvocation(['--project=firefox']), true);
    assert.equal(isFirefoxOnlyInvocation(['--project', 'firefox']), true);
    assert.equal(isFirefoxOnlyInvocation(['--project=Firefox', 'e2e/gecko-mobile.spec.ts']), true);
    assert.equal(isFirefoxOnlyInvocation([]), false);
    assert.equal(isFirefoxOnlyInvocation(['--project=chromium']), false);
    assert.equal(isFirefoxOnlyInvocation(['--project=chromium', '--project=firefox']), false);
    assert.equal(isFirefoxOnlyInvocation(['--project']), false);
  });

  it('resolves preferred E2E port for explicit, Firefox-only, and default runs', () => {
    assert.deepEqual(
      resolvePreferredE2EPort({ argv: ['--project=firefox'], env: { E2E_PORT: '5001' } }),
      { port: 5001, explicit: true },
    );
    assert.deepEqual(
      resolvePreferredE2EPort({ argv: ['--project=firefox'], env: {} }),
      { port: DEFAULT_FIREFOX_E2E_PORT, explicit: false },
    );
    assert.deepEqual(
      resolvePreferredE2EPort({ argv: ['--project=firefox'], env: { E2E_FIREFOX_PORT: '4299' } }),
      { port: 4299, explicit: false },
    );
    assert.deepEqual(
      resolvePreferredE2EPort({ argv: ['--project=chromium'], env: { E2E_FIREFOX_PORT: '4299' } }),
      { port: DEFAULT_E2E_PORT, explicit: false },
    );
    assert.deepEqual(
      resolvePreferredE2EPort({ argv: [], env: { E2E_PORT: 'invalid' } }),
      { port: DEFAULT_E2E_PORT, explicit: false },
    );
  });

  it('finds preferred port when free, falls back when occupied, and rejects without fallback', async () => {
    const blocker = net.createServer();
    await new Promise((resolve) => blocker.listen(0, '127.0.0.1', resolve));
    const address = blocker.address();
    const busyPort = typeof address === 'object' && address ? address.port : 0;

    try {
      const fallbackPort = await findAvailablePort(busyPort, {
        host: '127.0.0.1',
        allowFallback: true,
      });
      assert.notEqual(fallbackPort, busyPort);
      assert.ok(fallbackPort > 0 && fallbackPort <= 65535);

      await assert.rejects(
        () => findAvailablePort(busyPort, { host: '127.0.0.1', allowFallback: false }),
        (err) => err && err.code === 'EADDRINUSE',
      );
    } finally {
      await new Promise((resolve) => blocker.close(resolve));
    }

    const freePort = await findAvailablePort(busyPort, {
      host: '127.0.0.1',
      allowFallback: false,
    });
    assert.equal(freePort, busyPort);
  });

  it('merges NO_PROXY entries without case-insensitive duplicates', () => {
    assert.equal(
      mergeNoProxy('corp.internal, LOCALHOST, 127.0.0.1, ,'),
      'corp.internal,LOCALHOST,127.0.0.1,::1,[::1]',
    );
  });

  it('strips proxy env vars for loopback targets and preserves them for external targets', () => {
    const proxyEnv = {
      http_proxy: 'http://127.0.0.1:52631',
      https_proxy: 'http://127.0.0.1:52631',
      HTTP_PROXY: 'http://127.0.0.1:52631',
      HTTPS_PROXY: 'http://127.0.0.1:52631',
      all_proxy: 'socks5://127.0.0.1:52631',
      ALL_PROXY: 'socks5://127.0.0.1:52631',
      NO_PROXY: 'internal.local',
    };

    const loopbackEnv = buildFirefoxLaunchEnv({
      baseEnv: proxyEnv,
      tmpDir: '/tmp/pw/tmp',
      appDataDir: '/tmp/pw/appdata',
      localAppDataDir: '/tmp/pw/local-appdata',
      targetBaseURL: 'http://127.0.0.1:4175',
      platform: 'linux',
    });
    for (const key of [
      'http_proxy',
      'https_proxy',
      'HTTP_PROXY',
      'HTTPS_PROXY',
      'all_proxy',
      'ALL_PROXY',
    ]) {
      assert.equal(key in loopbackEnv, false, `expected ${key} to be stripped`);
    }
    assert.equal(loopbackEnv.NO_PROXY, 'internal.local,localhost,127.0.0.1,::1,[::1]');
    assert.equal(loopbackEnv.no_proxy, 'internal.local,localhost,127.0.0.1,::1,[::1]');

    const externalEnv = buildFirefoxLaunchEnv({
      baseEnv: proxyEnv,
      tmpDir: '/tmp/pw/tmp',
      appDataDir: '/tmp/pw/appdata',
      localAppDataDir: '/tmp/pw/local-appdata',
      targetBaseURL: 'https://sheepshead.example.run.app',
      platform: 'linux',
    });
    assert.equal(externalEnv.http_proxy, 'http://127.0.0.1:52631');
    assert.equal(externalEnv.https_proxy, 'http://127.0.0.1:52631');
    assert.equal(externalEnv.HTTP_PROXY, 'http://127.0.0.1:52631');
    assert.equal(externalEnv.HTTPS_PROXY, 'http://127.0.0.1:52631');
    assert.equal(externalEnv.all_proxy, 'socks5://127.0.0.1:52631');
    assert.equal(externalEnv.ALL_PROXY, 'socks5://127.0.0.1:52631');
    assert.equal(externalEnv.NO_PROXY, 'internal.local,localhost,127.0.0.1,::1,[::1]');
    assert.equal(externalEnv.no_proxy, 'internal.local,localhost,127.0.0.1,::1,[::1]');
  });

  it('builds Firefox user prefs disabling proxy only for loopback targets', () => {
    const loopbackPrefs = buildFirefoxUserPrefs({ targetBaseURL: 'http://127.0.0.1:4175' });
    assert.equal(loopbackPrefs['network.proxy.type'], 0);
    assert.equal(loopbackPrefs['network.proxy.no_proxies_on'], 'localhost, 127.0.0.1, ::1, [::1]');
    assert.equal(loopbackPrefs['network.proxy.allow_hijacking_localhost'], false);
    assert.equal(loopbackPrefs['browser.launcherProcess.enabled'], false);

    const externalPrefs = buildFirefoxUserPrefs({
      targetBaseURL: 'https://sheepshead.example.run.app',
    });
    assert.equal('network.proxy.type' in externalPrefs, false);
    assert.equal(externalPrefs['network.proxy.no_proxies_on'], 'localhost, 127.0.0.1, ::1, [::1]');
    assert.equal(externalPrefs['network.proxy.allow_hijacking_localhost'], false);
  });
});

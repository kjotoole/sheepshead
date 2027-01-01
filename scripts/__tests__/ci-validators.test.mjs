import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  dumpBundleForSecrets,
  listZipEntries,
  validateMergedAndroidManifest,
} from '../validate-aab.mjs';
import { validateAndroidProjectConfig } from '../validate-android.mjs';
import { evaluateCommitChecks, parseGitHubRepoFromRemote } from '../verify-gh.mjs';

const require = createRequire(import.meta.url);
const appConfigFn = require('../../app.config.js');

const validConfig = () => ({
  pkg: { version: '1.0.0' },
  appJson: {
    expo: {
      version: '1.0.0',
      scheme: 'sheepshead',
      android: {
        package: 'dev.otoole.sheepshead',
        blockedPermissions: [
          'android.permission.RECORD_AUDIO',
          'android.permission.FOREGROUND_SERVICE',
          'android.permission.READ_EXTERNAL_STORAGE',
          'android.permission.READ_MEDIA_AUDIO',
          'android.permission.POST_NOTIFICATIONS',
        ],
        intentFilters: [
          {
            autoVerify: true,
            data: [
              {
                scheme: 'https',
                host: 'example.run.app',
                pathPrefix: '/join',
              },
              {
                scheme: 'https',
                host: 'example.run.app',
                pathPrefix: '/room',
              },
            ],
          },
        ],
      },
      extra: {
        router: { sitemap: false },
        eas: { projectId: '00000000-0000-4000-8000-000000000001' },
      },
    },
  },
  easJson: {
    build: {
      production: {
        autoIncrement: true,
        android: { buildType: 'app-bundle' },
        env: {
          EXPO_PUBLIC_AUTH_API_URL: 'https://example.run.app',
        },
      },
      'e2e-test': {
        withoutCredentials: true,
        android: { buildType: 'apk' },
      },
    },
    submit: {
      production: {
        android: { track: 'internal' },
      },
    },
  },
  assetLinks: [
    {
      target: {
        namespace: 'android_app',
        package_name: 'dev.otoole.sheepshead',
        sha256_cert_fingerprints: [
          'AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99',
        ],
      },
    },
  ],
});

describe('validateAndroidProjectConfig', () => {
  it('passes for a valid consistent project config', () => {
    const res = validateAndroidProjectConfig(validConfig());
    assert.equal(res.ok, true);
    assert.deepEqual(res.errors, []);
  });

  it('catches version mismatches, wrong package, and missing e2e-test profile', () => {
    const cfg = validConfig();
    cfg.pkg.version = '1.0.1';
    cfg.appJson.expo.android.package = 'com.wrong.pkg';
    delete cfg.easJson.build['e2e-test'];

    const res = validateAndroidProjectConfig(cfg);
    assert.equal(res.ok, false);
    assert.equal(res.errors.length >= 3, true);
  });

  it('catches package-lock.json version mismatches and non-strict SemVer', () => {
    const cfg = validConfig();
    cfg.pkgLock = {
      version: '0.9.0',
      packages: { '': { version: '0.8.0' } },
    };
    const res = validateAndroidProjectConfig(cfg);
    assert.equal(res.ok, false);
    assert.equal(res.errors.some((e) => e.includes('package-lock.json (0.9.0)')), true);
    assert.equal(res.errors.some((e) => e.includes("packages[''].version (0.8.0)")), true);

    const prereleaseCfg = validConfig();
    prereleaseCfg.pkg.version = '1.1.0-rc.1';
    prereleaseCfg.appJson.expo.version = '1.1.0-rc.1';
    const preRes = validateAndroidProjectConfig(prereleaseCfg);
    assert.equal(preRes.ok, false);
    assert.equal(preRes.errors.length, 2);
  });

  it('requires sitemap: false and scoped non-/api App Links pathPrefix values', () => {
    const noSitemap = validConfig();
    noSitemap.appJson.expo.extra.router = { sitemap: true };
    const noSitemapRes = validateAndroidProjectConfig(noSitemap);
    assert.equal(noSitemapRes.ok, false);
    assert.equal(noSitemapRes.errors.some((e) => e.includes('sitemap must be false')), true);

    const catchAll = validConfig();
    catchAll.appJson.expo.android.intentFilters[0].data = [
      { scheme: 'https', host: 'example.run.app', pathPrefix: '/' },
    ];
    const catchAllRes = validateAndroidProjectConfig(catchAll);
    assert.equal(catchAllRes.ok, false);
    assert.equal(catchAllRes.errors.some((e) => e.includes('pathPrefix "/"')), true);

    const pathless = validConfig();
    pathless.appJson.expo.android.intentFilters[0].data = [
      { scheme: 'https', host: 'example.run.app' },
    ];
    const pathlessRes = validateAndroidProjectConfig(pathless);
    assert.equal(pathlessRes.ok, false);
    assert.equal(pathlessRes.errors.some((e) => e.includes('scoped non-root')), true);

    const apiIntercept = validConfig();
    apiIntercept.appJson.expo.android.intentFilters[0].data = [
      { scheme: 'https', host: 'example.run.app', pathPrefix: '/api/auth' },
    ];
    const apiRes = validateAndroidProjectConfig(apiIntercept);
    assert.equal(apiRes.ok, false);
    assert.equal(apiRes.errors.some((e) => e.includes('/api/auth')), true);
  });
});

describe('validateMergedAndroidManifest', () => {
  const sampleManifest = `
    <manifest package="dev.otoole.sheepshead" android:versionCode="4" android:versionName="1.0.0">
      <uses-permission android:name="android.permission.INTERNET" />
      <application>
        <activity android:name=".MainActivity">
          <intent-filter android:autoVerify="true">
            <data android:scheme="https" android:host="example.run.app" android:pathPrefix="/join" />
            <data android:scheme="https" android:host="example.run.app" android:pathPrefix="/room" />
          </intent-filter>
          <intent-filter>
            <data android:scheme="sheepshead" />
          </intent-filter>
        </activity>
      </application>
    </manifest>
  `;

  it('passes when package, version, App Links, and blocked permissions match', () => {
    const res = validateMergedAndroidManifest(sampleManifest, {
      packageName: 'dev.otoole.sheepshead',
      versionName: '1.0.0',
      blockedPermissions: ['android.permission.RECORD_AUDIO'],
      appLinksHost: 'example.run.app',
      customScheme: 'sheepshead',
    });
    assert.equal(res.ok, true);
  });

  it('fails if a blocked permission leaks or version mismatches', () => {
    const badManifest = sampleManifest
      .replace('android:versionName="1.0.0"', 'android:versionName="0.9.0"')
      .replace(
        'android.permission.INTERNET',
        'android.permission.RECORD_AUDIO',
      );
    const res = validateMergedAndroidManifest(badManifest, {
      packageName: 'dev.otoole.sheepshead',
      versionName: '1.0.0',
      blockedPermissions: ['android.permission.RECORD_AUDIO'],
      appLinksHost: 'example.run.app',
      customScheme: 'sheepshead',
    });
    assert.equal(res.ok, false);
    assert.equal(res.errors.length >= 2, true);
  });

  it('rejects catch-all, pathless, or /api App Links entries in merged manifest', () => {
    const expected = {
      packageName: 'dev.otoole.sheepshead',
      versionName: '1.0.0',
      blockedPermissions: ['android.permission.RECORD_AUDIO'],
      appLinksHost: 'example.run.app',
      customScheme: 'sheepshead',
    };

    const catchAllManifest = sampleManifest.replace(
      'android:pathPrefix="/join"',
      'android:pathPrefix="/"',
    );
    const catchAllRes = validateMergedAndroidManifest(catchAllManifest, expected);
    assert.equal(catchAllRes.ok, false);
    assert.equal(catchAllRes.errors.some((e) => e.includes('android:pathPrefix="/"')), true);

    const apiManifest = sampleManifest.replace(
      'android:pathPrefix="/room"',
      'android:pathPrefix="/api/auth/callback"',
    );
    const apiRes = validateMergedAndroidManifest(apiManifest, expected);
    assert.equal(apiRes.ok, false);
    assert.equal(apiRes.errors.some((e) => e.includes('/api/auth/callback')), true);

    const pathlessManifest = sampleManifest
      .replace(' android:pathPrefix="/join"', '')
      .replace(' android:pathPrefix="/room"', '');
    const pathlessRes = validateMergedAndroidManifest(pathlessManifest, expected);
    assert.equal(pathlessRes.ok, false);
    assert.equal(pathlessRes.errors.some((e) => e.includes('scoped non-root')), true);
  });
});

describe('parseGitHubRepoFromRemote', () => {
  it('parses HTTPS and SSH GitHub remote URLs', () => {
    assert.equal(parseGitHubRepoFromRemote('https://github.com/kjotoole/sheepshead.git'), 'kjotoole/sheepshead');
    assert.equal(parseGitHubRepoFromRemote('https://github.com/kjotoole/sheepshead'), 'kjotoole/sheepshead');
    assert.equal(parseGitHubRepoFromRemote('git@github.com:kjotoole/sheepshead.git'), 'kjotoole/sheepshead');
    assert.equal(parseGitHubRepoFromRemote('https://gitlab.com/foo/bar.git'), null);
  });
});

describe('evaluateCommitChecks', () => {
  it('passes when check-runs succeed/skip and statuses succeed', () => {
    const res = evaluateCommitChecks({
      checkRuns: [
        { name: 'build', status: 'completed', conclusion: 'success', app: { slug: 'github-actions' } },
        { name: 'release', status: 'completed', conclusion: 'skipped', app: { slug: 'github-actions' } },
      ],
      commitStatuses: [
        { context: 'external/check', state: 'success', description: 'ok' },
      ],
    });
    assert.equal(res.done, true);
    assert.equal(res.ok, true);
    assert.equal(res.passed.length, 2);
    assert.equal(res.skipped.length, 1);
    assert.equal(res.failed.length, 0);
  });

  it('fails when an external commit status errors even if all check-runs pass', () => {
    const res = evaluateCommitChecks({
      checkRuns: [
        { name: 'build', status: 'completed', conclusion: 'success', app: { slug: 'github-actions' } },
      ],
      commitStatuses: [
        { context: 'android-e2e.yml (@example-owner/the-sheepshead-fold)', state: 'error', description: 'Failed to create workflow run.' },
      ],
    });
    assert.equal(res.done, true);
    assert.equal(res.ok, false);
    assert.equal(res.failed.length, 1);
    assert.equal(res.failed[0].kind, 'status');
  });

  it('reports pending while any check-run or status is still running', () => {
    const res = evaluateCommitChecks({
      checkRuns: [
        { name: 'deploy', status: 'in_progress', conclusion: null, app: { slug: 'github-actions' } },
      ],
      commitStatuses: [],
    });
    assert.equal(res.done, false);
    assert.equal(res.ok, false);
    assert.equal(res.pending.length, 1);
  });
});

describe('pure Node ZIP/AAB reader', () => {
  function buildTestZip(files) {
    const localParts = [];
    const cdParts = [];
    let offset = 0;

    for (const { name, content, deflate = false } of files) {
      const nameBuf = Buffer.from(name, 'utf8');
      const rawBuf = Buffer.from(content, 'latin1');
      const compBuf = deflate ? zlib.deflateRawSync(rawBuf) : rawBuf;
      const method = deflate ? 8 : 0;

      const lfh = Buffer.alloc(30);
      lfh.writeUInt32LE(0x04034b50, 0);
      lfh.writeUInt16LE(20, 4);
      lfh.writeUInt16LE(method, 8);
      lfh.writeUInt32LE(compBuf.length, 18);
      lfh.writeUInt32LE(rawBuf.length, 22);
      lfh.writeUInt16LE(nameBuf.length, 26);

      localParts.push(lfh, nameBuf, compBuf);

      const cd = Buffer.alloc(46);
      cd.writeUInt32LE(0x02014b50, 0);
      cd.writeUInt16LE(20, 4);
      cd.writeUInt16LE(20, 6);
      cd.writeUInt16LE(method, 10);
      cd.writeUInt32LE(compBuf.length, 20);
      cd.writeUInt32LE(rawBuf.length, 24);
      cd.writeUInt16LE(nameBuf.length, 28);
      cd.writeUInt32LE(offset, 42);

      cdParts.push(cd, nameBuf);
      offset += lfh.length + nameBuf.length + compBuf.length;
    }

    const cdSize = cdParts.reduce((s, b) => s + b.length, 0);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(files.length, 8);
    eocd.writeUInt16LE(files.length, 10);
    eocd.writeUInt32LE(cdSize, 12);
    eocd.writeUInt32LE(offset, 16);

    return Buffer.concat([...localParts, ...cdParts, eocd]);
  }

  it('lists entries and inflates stored and deflated entries without external unzip/python3', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sheepshead-zip-test-'));
    try {
      const zipPath = path.join(tmpDir, 'sample.aab');
      const buf = buildTestZip([
        { name: 'base/manifest/AndroidManifest.xml', content: '<manifest/>', deflate: false },
        { name: 'base/assets/index.android.bundle', content: 'console.log("clean bundle")', deflate: true },
      ]);
      fs.writeFileSync(zipPath, buf);

      assert.deepEqual(listZipEntries(zipPath), [
        'base/manifest/AndroidManifest.xml',
        'base/assets/index.android.bundle',
      ]);
      assert.equal(dumpBundleForSecrets(zipPath, 'base/manifest/AndroidManifest.xml'), '<manifest/>');
      assert.equal(dumpBundleForSecrets(zipPath, 'base/assets/index.android.bundle'), 'console.log("clean bundle")');
      assert.equal(dumpBundleForSecrets(zipPath, 'base/missing.txt'), null);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('app.config.js extra.appBuild and Android App Links', () => {
  it('uses EXPO_PUBLIC_APP_BUILD when valid and falls back to 8-char git SHA otherwise', () => {
    const prevBuild = process.env.EXPO_PUBLIC_APP_BUILD;
    try {
      process.env.EXPO_PUBLIC_APP_BUILD = 'deadbeef';
      const explicit = appConfigFn({ config: {} });
      assert.equal(explicit.extra?.appBuild, 'deadbeef');

      process.env.EXPO_PUBLIC_APP_BUILD = 'invalid build id!';
      const fallback = appConfigFn({ config: {} });
      assert.match(String(fallback.extra?.appBuild || ''), /^[0-9a-f]{8}$/);
    } finally {
      if (prevBuild === undefined) {
        delete process.env.EXPO_PUBLIC_APP_BUILD;
      } else {
        process.env.EXPO_PUBLIC_APP_BUILD = prevBuild;
      }
    }
  });

  it('disables sitemap and scopes Android App Links strictly to /join and /room', () => {
    const prevApiUrl = process.env.EXPO_PUBLIC_AUTH_API_URL;
    try {
      process.env.EXPO_PUBLIC_AUTH_API_URL = 'https://sheepshead.example.com';
      const resolved = appConfigFn({ config: {} });
      assert.equal(resolved.extra?.router?.sitemap, false);
      const filters = resolved.android?.intentFilters ?? [];
      assert.equal(filters.length, 1);
      assert.equal(filters[0].autoVerify, true);
      assert.deepEqual(filters[0].data, [
        { scheme: 'https', host: 'sheepshead.example.com', pathPrefix: '/join' },
        { scheme: 'https', host: 'sheepshead.example.com', pathPrefix: '/room' },
      ]);
      // Passing extra.router.sitemap: true should still be forced false by app.config.js
      const forcedOff = appConfigFn({ config: { extra: { router: { sitemap: true } } } });
      assert.equal(forcedOff.extra?.router?.sitemap, false);
    } finally {
      if (prevApiUrl === undefined) {
        delete process.env.EXPO_PUBLIC_AUTH_API_URL;
      } else {
        process.env.EXPO_PUBLIC_AUTH_API_URL = prevApiUrl;
      }
    }
  });
});

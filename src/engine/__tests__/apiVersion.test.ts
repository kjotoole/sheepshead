import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canonicalizeApiPath,
  compareSemver,
  CURRENT_API_VERSION,
  evaluateClientCompatibility,
  formatVersionLabel,
  parseSemver,
  PLAY_STORE_URL,
  resolveClientBuildId,
  sanitizeBuildId,
  sanitizeStoreUrl,
} from '../apiVersion';

test('parseSemver parses valid semver strings and rejects invalid ones', () => {
  assert.deepEqual(parseSemver('1.0.0'), [1, 0, 0]);
  assert.deepEqual(parseSemver('v2.14.3'), [2, 14, 3]);
  assert.deepEqual(parseSemver('1.2.3-beta.1+build.42'), [1, 2, 3]);
  assert.equal(parseSemver('1.0'), null);
  assert.equal(parseSemver('invalid'), null);
  assert.equal(parseSemver(null), null);
  assert.equal(parseSemver(''), null);
});

test('compareSemver compares semver strings accurately', () => {
  assert.equal(compareSemver('1.0.0', '1.0.0'), 0);
  assert.equal(compareSemver('1.0.0', '1.0.1'), -1);
  assert.equal(compareSemver('1.2.0', '1.1.9'), 1);
  assert.equal(compareSemver('2.0.0', '1.99.99'), 1);
  assert.equal(compareSemver('1.0.0', 'bad'), 0);
});

test('canonicalizeApiPath handles versioned, legacy, and unsupported API paths', () => {
  assert.deepEqual(canonicalizeApiPath('/api/v1/health'), {
    canonicalPath: '/api/health',
    requestedApiVersion: 1,
    isVersioned: true,
    unsupportedVersion: false,
  });
  assert.deepEqual(canonicalizeApiPath('/api/v1'), {
    canonicalPath: '/api',
    requestedApiVersion: 1,
    isVersioned: true,
    unsupportedVersion: false,
  });
  assert.deepEqual(canonicalizeApiPath('/api/rooms/mine'), {
    canonicalPath: '/api/rooms/mine',
    requestedApiVersion: CURRENT_API_VERSION,
    isVersioned: false,
    unsupportedVersion: false,
  });
  assert.deepEqual(canonicalizeApiPath('/api/v2/health'), {
    canonicalPath: '/api/v2/health',
    requestedApiVersion: 2,
    isVersioned: true,
    unsupportedVersion: true,
  });
  assert.deepEqual(canonicalizeApiPath('/api/v0/profile'), {
    canonicalPath: '/api/v0/profile',
    requestedApiVersion: 0,
    isVersioned: true,
    unsupportedVersion: true,
  });
});

test('evaluateClientCompatibility handles legacy clients, 426 thresholds, and recommendations', () => {
  assert.deepEqual(
    evaluateClientCompatibility({
      minSupportedApiVersion: 1,
      minSupportedAppVersion: '1.2.0',
      latestAppVersion: '1.3.0',
    }),
    { compatible: true, updateRequired: false, updateRecommended: false },
  );

  const oldApi = evaluateClientCompatibility({
    clientApiVersion: 1,
    clientAppVersion: '1.0.0',
    minSupportedApiVersion: 2,
    minSupportedAppVersion: '1.0.0',
  });
  assert.equal(oldApi.compatible, false);
  assert.equal(oldApi.updateRequired, true);

  const oldApp = evaluateClientCompatibility({
    clientApiVersion: 1,
    clientAppVersion: '1.0.0',
    minSupportedApiVersion: 1,
    minSupportedAppVersion: '1.2.0',
    latestAppVersion: '1.3.0',
  });
  assert.equal(oldApp.compatible, false);
  assert.equal(oldApp.updateRequired, true);

  const rec = evaluateClientCompatibility({
    clientApiVersion: 1,
    clientAppVersion: '1.2.0',
    minSupportedApiVersion: 1,
    minSupportedAppVersion: '1.0.0',
    latestAppVersion: '1.3.0',
  });
  assert.deepEqual(rec, {
    compatible: true,
    updateRequired: false,
    updateRecommended: true,
  });
});

test('sanitizeBuildId accepts safe identifiers and rejects unsafe or empty values', () => {
  assert.equal(sanitizeBuildId('abc12345'), 'abc12345');
  assert.equal(sanitizeBuildId('  the-sheepshead-fold-00042-xyz  '), 'the-sheepshead-fold-00042-xyz');
  assert.equal(sanitizeBuildId('1.0.0_build.12'), '1.0.0_build.12');
  assert.equal(sanitizeBuildId(''), null);
  assert.equal(sanitizeBuildId('   '), null);
  assert.equal(sanitizeBuildId('bad build id'), null);
  assert.equal(sanitizeBuildId('bad\nid'), null);
  assert.equal(sanitizeBuildId('a'.repeat(49)), null);
  assert.equal(sanitizeBuildId(null), null);
  assert.equal(sanitizeBuildId(123), null);
});

test('resolveClientBuildId prioritizes envBuild, then extraBuild, then nativeBuildVersion', () => {
  assert.equal(
    resolveClientBuildId({
      envBuild: '2ea85a15',
      extraBuild: '11112222',
      nativeBuildVersion: 42,
    }),
    '2ea85a15',
  );
  assert.equal(
    resolveClientBuildId({
      envBuild: 'invalid build!',
      extraBuild: '2ea85a15',
      nativeBuildVersion: 42,
    }),
    '2ea85a15',
  );
  assert.equal(
    resolveClientBuildId({
      envBuild: '',
      extraBuild: null,
      nativeBuildVersion: 7,
    }),
    '7',
  );
  assert.equal(
    resolveClientBuildId({
      envBuild: undefined,
      extraBuild: undefined,
      nativeBuildVersion: '12',
    }),
    '12',
  );
  assert.equal(
    resolveClientBuildId({
      envBuild: '',
      extraBuild: '',
      nativeBuildVersion: 0,
    }),
    null,
  );
  assert.equal(
    resolveClientBuildId({}),
    null,
  );
});

test('formatVersionLabel formats version, build, platform, and apiVersion cleanly', () => {
  assert.equal(formatVersionLabel({ version: null }), 'Unknown');
  assert.equal(formatVersionLabel({ version: '' }), 'Unknown');
  assert.equal(formatVersionLabel({ version: '1.0.0' }), 'v1.0.0');
  assert.equal(formatVersionLabel({ version: 'V1.2.3' }), 'v1.2.3');
  assert.equal(
    formatVersionLabel({
      version: '1.0.0',
      build: 'abc12345',
      platform: 'web',
      apiVersion: 1,
    }),
    'v1.0.0 (abc12345) · Web · API v1',
  );
  assert.equal(
    formatVersionLabel({
      version: '1.2.0',
      build: '42',
      platform: 'ios',
    }),
    'v1.2.0 (42) · iOS',
  );
  assert.equal(
    formatVersionLabel({
      version: '1.2.0',
      platform: 'android',
      apiVersion: 2,
    }),
    'v1.2.0 · Android · API v2',
  );
  assert.equal(
    formatVersionLabel({
      version: '1.0.0',
      build: 'invalid build',
      apiVersion: 0,
    }),
    'v1.0.0',
  );
});

test('sanitizeStoreUrl allows trusted HTTPS app store URLs and rejects unsafe schemes/hosts', () => {
  assert.equal(
    sanitizeStoreUrl('https://play.google.com/store/apps/details?id=dev.otoole.sheepshead'),
    'https://play.google.com/store/apps/details?id=dev.otoole.sheepshead',
  );
  assert.equal(
    sanitizeStoreUrl('https://apps.apple.com/us/app/sheepshead/id123456'),
    'https://apps.apple.com/us/app/sheepshead/id123456',
  );
  assert.equal(sanitizeStoreUrl('intent://evil/#Intent;end'), PLAY_STORE_URL);
  assert.equal(sanitizeStoreUrl('javascript:alert(1)'), PLAY_STORE_URL);
  assert.equal(sanitizeStoreUrl('https://evil.example.com/store'), PLAY_STORE_URL);
  assert.equal(sanitizeStoreUrl('http://play.google.com/store/apps/details?id=x'), PLAY_STORE_URL);
});

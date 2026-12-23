import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateDockerfilePolicy,
  evaluateLockfilePolicy,
  evaluateOsvFindings,
  isExceptionActive,
  isLicenseDisallowed,
  parseOsvToml,
} from '../security-lib.mjs';

const BASE_POLICY = {
  allowedRegistries: ['https://registry.npmjs.org/'],
  requireSha512Integrity: true,
  allowInstallScripts: [],
  allowedDeprecated: [
    {
      name: 'eslint',
      devOnly: true,
      expiresOn: '2027-06-30',
      reason: 'Peer cap from eslint-config-expo.',
    },
  ],
  disallowedLicenses: ['GPL', 'AGPL', 'SSPL', 'LGPL'],
  allowedLicenseExceptions: [],
  eolDockerBasePatterns: ['nginx:1.27-', 'node:20-'],
};

function makeLock(entries) {
  return {
    lockfileVersion: 3,
    packages: {
      '': { name: 'app' },
      ...entries,
    },
  };
}

test('parseOsvToml parses [[IgnoredVulns]] entries with unquoted dates and comments', () => {
  const toml = `
# header comment
[[IgnoredVulns]]
id = "GHSA-1111-2222-3333"
ignoreUntil = 2027-06-30 # inline note
reason = "Waiting on upstream release"

[[IgnoredVulns]]
id = 'GHSA-4444-5555-6666'
ignoreUntil = "2026-01-01"
reason = 'Quoted value'
`;
  const parsed = parseOsvToml(toml);
  assert.deepEqual(parsed, [
    { id: 'GHSA-1111-2222-3333', ignoreUntil: '2027-06-30', reason: 'Waiting on upstream release' },
    { id: 'GHSA-4444-5555-6666', ignoreUntil: '2026-01-01', reason: 'Quoted value' },
  ]);
});

test('isExceptionActive validates real dates and expiration boundaries', () => {
  assert.equal(isExceptionActive('2027-06-30', '2026-12-23'), true);
  assert.equal(isExceptionActive('2026-12-23', '2026-12-23'), true);
  assert.equal(isExceptionActive('2026-12-22', '2026-12-23'), false);
  assert.equal(isExceptionActive('2026-02-30', '2026-01-01'), false);
  assert.equal(isExceptionActive(null, '2026-12-23'), false);
});

test('evaluateOsvFindings never ignores MAL-* advisories and fails expired ignores', () => {
  const findings = [
    { name: 'evil-pkg', version: '1.0.0', dev: false, vulnIds: ['MAL-2026-9999'] },
    { name: 'old-lib', version: '1.0.0', dev: true, vulnIds: ['GHSA-active'] },
    { name: 'exp-lib', version: '1.0.0', dev: true, vulnIds: ['GHSA-expired'] },
    { name: 'uncovered', version: '1.0.0', dev: false, vulnIds: ['GHSA-open'] },
  ];
  const ignores = [
    { id: 'MAL-2026-9999', ignoreUntil: '2099-01-01', reason: 'Attempt to suppress malware' },
    { id: 'GHSA-active', ignoreUntil: '2027-06-30', reason: 'Valid temporary ignore' },
    { id: 'GHSA-expired', ignoreUntil: '2026-01-01', reason: 'Expired ignore' },
  ];
  const res = evaluateOsvFindings(findings, ignores, '2026-12-23');
  assert.equal(res.malware.length, 1);
  assert.equal(res.malware[0].vulnId, 'MAL-2026-9999');
  assert.equal(res.ignored.length, 1);
  assert.equal(res.ignored[0].vulnId, 'GHSA-active');
  assert.equal(res.expiredIgnores.length, 1);
  assert.equal(res.expiredIgnores[0].vulnId, 'GHSA-expired');
  assert.equal(res.active.length, 1);
  assert.equal(res.active[0].vulnId, 'GHSA-open');
});

test('isLicenseDisallowed blocks strong-copyleft-only and allows permissive dual licenses', () => {
  assert.equal(isLicenseDisallowed('GPL-3.0-only', BASE_POLICY.disallowedLicenses), true);
  assert.equal(isLicenseDisallowed('AGPL-3.0-or-later', BASE_POLICY.disallowedLicenses), true);
  assert.equal(isLicenseDisallowed('(BSD-3-Clause OR GPL-2.0)', BASE_POLICY.disallowedLicenses), false);
  assert.equal(isLicenseDisallowed('(MIT OR Apache-2.0)', BASE_POLICY.disallowedLicenses), false);
  assert.equal(isLicenseDisallowed('MIT', BASE_POLICY.disallowedLicenses), false);
});

test('evaluateLockfilePolicy catches install scripts, unsafe specifiers, bad registry, integrity, license, and deprecation violations', () => {
  const pkgJson = {
    dependencies: { good: '^1.0.0', wild: '*', gitdep: 'git+https://example.com/a.git' },
    devDependencies: { latestdep: 'latest' },
  };
  const lockJson = makeLock({
    'node_modules/good': {
      version: '1.0.0',
      resolved: 'https://registry.npmjs.org/good/-/good-1.0.0.tgz',
      integrity: 'sha512-abc',
      license: 'MIT',
    },
    'node_modules/dual': {
      version: '1.0.0',
      resolved: 'https://registry.npmjs.org/dual/-/dual-1.0.0.tgz',
      integrity: 'sha512-abc',
      license: '(BSD-3-Clause OR GPL-2.0)',
    },
    'node_modules/eslint': {
      version: '9.39.5',
      dev: true,
      resolved: 'https://registry.npmjs.org/eslint/-/eslint-9.39.5.tgz',
      integrity: 'sha512-abc',
      license: 'MIT',
      deprecated: 'EOL',
    },
    'node_modules/bad-reg': {
      version: '1.0.0',
      resolved: 'https://evil.example/bad-reg.tgz',
      integrity: 'sha1-weak',
      license: 'GPL-3.0-only',
      hasInstallScript: true,
      deprecated: 'Abandoned',
    },
  });

  const res = evaluateLockfilePolicy(pkgJson, lockJson, BASE_POLICY, {
    todayIso: '2026-12-23',
    nodeModulesScripts: [
      { name: 'sneaky', version: '2.0.0', lockPath: 'node_modules/sneaky', dev: false, hooks: { postinstall: 'node evil.js' } },
    ],
  });

  assert.equal(res.stats.deprecatedAllowed, 1);
  assert.equal(res.stats.deprecatedBlocked, 1);
  assert.equal(res.stats.registryIssues, 1);
  assert.equal(res.stats.integrityIssues, 1);
  assert.equal(res.stats.licenseIssues, 1);
  assert.equal(res.stats.installScriptViolations, 2);
  assert.ok(res.errors.some((e) => e.includes('wildcard')));
  assert.ok(res.errors.some((e) => e.includes('git dependency')));
  assert.ok(res.errors.some((e) => e.includes('floating tag')));
  assert.ok(res.errors.some((e) => e.includes('postinstall')));
});

test('evaluateLockfilePolicy rejects expired deprecated exception and prod use of devOnly exception', () => {
  const lockJson = makeLock({
    'node_modules/eslint': {
      version: '9.39.5',
      dev: false,
      resolved: 'https://registry.npmjs.org/eslint/-/eslint-9.39.5.tgz',
      integrity: 'sha512-abc',
      license: 'MIT',
      deprecated: 'EOL',
    },
  });
  const prodRes = evaluateLockfilePolicy({}, lockJson, BASE_POLICY, { todayIso: '2026-12-23' });
  assert.ok(prodRes.errors.some((e) => e.includes('devOnly')));

  lockJson.packages['node_modules/eslint'].dev = true;
  const expiredRes = evaluateLockfilePolicy({}, lockJson, BASE_POLICY, { todayIso: '2027-07-01' });
  assert.ok(expiredRes.errors.some((e) => e.includes('expired on 2027-06-30')));
});

test('evaluateDockerfilePolicy enforces --ignore-scripts and blocks EOL base tags', () => {
  const bad = 'FROM node:22-alpine AS deps\nRUN npm ci --no-audit\nFROM nginx:1.27-alpine AS runtime\n';
  const badRes = evaluateDockerfilePolicy(bad, BASE_POLICY);
  assert.equal(badRes.errors.length, 2);
  assert.ok(badRes.errors.some((e) => e.includes('--ignore-scripts')));
  assert.ok(badRes.errors.some((e) => e.includes('nginx:1.27-alpine')));

  const good = 'FROM node:22-alpine AS deps\nRUN npm ci --ignore-scripts --no-audit --no-fund\nFROM nginx:1.30-alpine AS runtime\n';
  const goodRes = evaluateDockerfilePolicy(good, BASE_POLICY);
  assert.deepEqual(goodRes.errors, []);
});

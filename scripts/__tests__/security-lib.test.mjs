import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildCloudRunOriginConfig,
  evaluateCloudRunServicePolicy,
  evaluateDockerfilePolicy,
  evaluateKicsConfigPolicy,
  evaluateLockfilePolicy,
  evaluateOsvFindings,
  evaluateSastDastConfigPolicy,
  evaluateSarifReport,
  evaluateWorkflowPinningPolicy,
  evaluateWorkflowToolchainPolicy,
  evaluateZapReport,
  extractTrafficTagTarget,
  mapZapUriToRepoPath,
  normalizeZapSarifForGitHub,
  isExceptionActive,
  isLicenseDisallowed,
  parseOsvToml,
  parseSecretVersionNumber,
  planSecretRotationPruning,
  renderCloudRunServiceYaml,
  selectActiveLiveRevision,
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

test('evaluateDockerfilePolicy enforces --ignore-scripts, pinned global npm upgrades, and blocks EOL base tags', () => {
  const bad = 'FROM node:22-alpine AS deps\nRUN npm ci --no-audit\nFROM nginx:1.27-alpine AS runtime\n';
  const badRes = evaluateDockerfilePolicy(bad, BASE_POLICY);
  assert.equal(badRes.errors.length, 2);
  assert.ok(badRes.errors.some((e) => e.includes('--ignore-scripts')));
  assert.ok(badRes.errors.some((e) => e.includes('nginx:1.27-alpine')));

  const badGlobal = [
    'FROM node:26-alpine AS deps',
    'RUN npm install -g npm@12 --ignore-scripts --no-audit --no-fund',
    'RUN npm install -g npm --ignore-scripts --no-audit --no-fund',
    'RUN npm install -g npm@12.2.3',
    'RUN npm ci --ignore-scripts --no-audit --no-fund',
  ].join('\n');
  const badGlobalRes = evaluateDockerfilePolicy(badGlobal, BASE_POLICY);
  assert.equal(badGlobalRes.errors.length, 5);
  assert.ok(badGlobalRes.errors.some((e) => e.includes('"npm@12"') && e.includes('exact semver pin')));
  assert.ok(badGlobalRes.errors.some((e) => e.includes('"npm"') && e.includes('exact semver pin')));
  assert.ok(badGlobalRes.errors.some((e) => e.includes('npm@12.2.3') && e.includes('--ignore-scripts')));
  assert.ok(badGlobalRes.errors.some((e) => e.includes('npm@12.2.3') && e.includes('--no-audit')));
  assert.ok(badGlobalRes.errors.some((e) => e.includes('npm@12.2.3') && e.includes('--no-fund')));

  const good = [
    'FROM node:26-alpine AS deps',
    'RUN npm install -g npm@12.2.3 --ignore-scripts --no-audit --no-fund && npm cache clean --force',
    'RUN npm ci --ignore-scripts --no-audit --no-fund',
    'FROM nginx:1.30-alpine AS runtime',
  ].join('\n');
  const goodRes = evaluateDockerfilePolicy(good, BASE_POLICY);
  assert.deepEqual(goodRes.errors, []);
});

test('evaluateKicsConfigPolicy accepts hardened config and rejects suppressed findings', () => {
  const good = `
no-progress: true
disable-secrets: false
fail-on:
  - critical
  - high
  - medium
  - low
`;
  assert.deepEqual(evaluateKicsConfigPolicy(good).errors, []);

  const bad = `
disable-secrets: true
ignore-on-exit: results
fail-on: [low]
`;
  const badRes = evaluateKicsConfigPolicy(bad);
  assert.ok(badRes.errors.some((e) => e.includes('disable-secrets')));
  assert.ok(badRes.errors.some((e) => e.includes('ignore-on-exit')));
  assert.ok(badRes.errors.some((e) => e.includes('critical')));
  assert.ok(badRes.errors.some((e) => e.includes('high')));
  assert.ok(evaluateKicsConfigPolicy('').errors.length > 0);
});

test('evaluateCloudRunServicePolicy validates Knative service YAML and secretKeyRef hygiene', () => {
  const good = `
apiVersion: serving.knative.dev/v1
kind: Service
metadata:
  name: app
spec:
  template:
    spec:
      timeoutSeconds: 300
      serviceAccountName: sa@proj.iam.gserviceaccount.com
      containers:
        - name: app
          image: us-central1-docker.pkg.dev/proj/repo/app:v1
          resources:
            limits:
              cpu: '1'
              memory: 256Mi
          env:
            - name: SESSION_SECRET
              valueFrom:
                secretKeyRef:
                  name: s1
                  key: latest
            - name: GOOGLE_CLIENT_SECRET
              valueFrom:
                secretKeyRef:
                  name: s2
                  key: latest
`;
  assert.deepEqual(evaluateCloudRunServicePolicy(good).errors, []);

  const bad = `
apiVersion: apps/v1
kind: Deployment
spec:
  containers:
    - image: us-central1-docker.pkg.dev/proj/repo/app:latest
      env:
        - name: SESSION_SECRET
          value: plaintext
`;
  const badRes = evaluateCloudRunServicePolicy(bad);
  assert.ok(badRes.errors.some((e) => e.includes('serving.knative.dev/v1')));
  assert.ok(badRes.errors.some((e) => e.includes('serviceAccountName')));
  assert.ok(badRes.errors.some((e) => e.includes('timeoutSeconds')));
  assert.ok(badRes.errors.some((e) => e.includes('resources.limits')));
  assert.ok(badRes.errors.some((e) => e.includes(':latest')));
  assert.ok(badRes.errors.some((e) => e.includes('plaintext')));
  assert.ok(badRes.errors.some((e) => e.includes('GOOGLE_CLIENT_SECRET')));
});

test('renderCloudRunServiceYaml replaces image and optional runtime config fields', () => {
  const src = `
spec:
  template:
    spec:
      serviceAccountName: old-sa@old-proj.iam.gserviceaccount.com
      containers:
        - name: app
          image: us-central1-docker.pkg.dev/p/r/app:old
          env:
            - name: ALLOWED_ORIGINS
              value: https://old.example.run.app
            - name: ALLOWED_REDIRECT_URIS
              value: https://old.example.run.app/auth/callback,sheepshead://auth/callback
            - name: GOOGLE_CLIENT_ID
              # public id
              # kics-scan ignore-line
              value: old-client-id.apps.googleusercontent.com
            - name: FIRESTORE_PROJECT_ID
              value: old-proj
            - name: SESSION_SECRET
              valueFrom:
                secretKeyRef:
                  name: old-session-secret
                  key: latest
            - name: GOOGLE_CLIENT_SECRET
              valueFrom:
                secretKeyRef:
                  name: old-google-secret
                  key: latest
`;
  const out = renderCloudRunServiceYaml(src, 'us-central1-docker.pkg.dev/p/r/app:new');
  assert.ok(out.includes('image: us-central1-docker.pkg.dev/p/r/app:new'));
  assert.ok(!out.includes(':old'));

  const full = renderCloudRunServiceYaml(src, {
    image: 'us-central1-docker.pkg.dev/p/r/app:v2',
    serviceAccount: 'new-sa@new-proj.iam.gserviceaccount.com',
    projectId: 'new-proj',
    allowedOrigins: 'https://new.example.run.app',
    allowedRedirectUris: 'https://new.example.run.app/auth/callback,sheepshead://auth/callback',
    googleClientId: 'new-client.apps.googleusercontent.com',
    sessionSecretName: 'new-session-secret',
    googleClientSecretName: 'new-google-secret',
  });
  assert.ok(full.includes('image: us-central1-docker.pkg.dev/p/r/app:v2'));
  assert.ok(full.includes('serviceAccountName: new-sa@new-proj.iam.gserviceaccount.com'));
  assert.ok(full.includes('value: https://new.example.run.app\n'));
  assert.ok(full.includes('value: new-client.apps.googleusercontent.com'));
  assert.ok(full.includes('value: new-proj'));
  assert.ok(full.includes('name: new-session-secret'));
  assert.ok(full.includes('name: new-google-secret'));
  assert.ok(!full.includes('old-sa@'));
  assert.ok(!full.includes('old-client-id'));
  assert.ok(!full.includes('old-session-secret'));
  assert.ok(!full.includes('old-google-secret'));

  assert.throws(() => renderCloudRunServiceYaml('no image here', 'repo/app:v1'));
  assert.throws(() => renderCloudRunServiceYaml(src, ''));
  assert.throws(() => renderCloudRunServiceYaml(src, 'repo/app:v1\ninjected: true'));
});

test('renderCloudRunServiceYaml pins live traffic and tags candidate at 0% for pre-traffic validation', () => {
  const src = `
spec:
  template:
    spec:
      containers:
        - name: app
          image: us-central1-docker.pkg.dev/p/r/app:old
  traffic:
    - latestRevision: true
      percent: 100
`;
  const candidate = renderCloudRunServiceYaml(src, {
    image: 'us-central1-docker.pkg.dev/p/r/app:v2',
    pinnedRevision: 'the-sheepshead-fold-00010-abc',
    candidateTag: 'candidate',
  });
  assert.ok(candidate.includes('image: us-central1-docker.pkg.dev/p/r/app:v2'));
  assert.ok(candidate.includes('revisionName: the-sheepshead-fold-00010-abc'));
  assert.ok(candidate.includes('percent: 100'));
  assert.ok(candidate.includes('latestRevision: true'));
  assert.ok(candidate.includes('percent: 0'));
  assert.ok(candidate.includes('tag: candidate'));

  assert.throws(() =>
    renderCloudRunServiceYaml(src, {
      image: 'repo/app:v2',
      pinnedRevision: 'bad rev with spaces',
      candidateTag: 'candidate',
    }),
  );
  assert.throws(() =>
    renderCloudRunServiceYaml(src, {
      image: 'repo/app:v2',
      pinnedRevision: 'rev-1',
      candidateTag: 'INVALID_TAG',
    }),
  );
  assert.throws(() =>
    renderCloudRunServiceYaml('spec:\n  template:\n    spec:\n      containers:\n        - image: repo/app:old\n', {
      image: 'repo/app:v2',
      pinnedRevision: 'rev-1',
      candidateTag: 'candidate',
    }),
  );
});

test('selectActiveLiveRevision ignores 0% candidate revisions and extractTrafficTagTarget parses tag URL', () => {
  const svc = {
    status: {
      latestReadyRevisionName: 'svc-00012-failed-cand',
      traffic: [
        { revisionName: 'svc-00011-live', percent: 100 },
        {
          revisionName: 'svc-00012-failed-cand',
          percent: 0,
          tag: 'candidate',
          url: 'https://candidate---svc-xyz.a.run.app/',
        },
      ],
    },
  };
  assert.equal(selectActiveLiveRevision(svc), 'svc-00011-live');
  assert.deepEqual(extractTrafficTagTarget(svc, 'candidate'), {
    revisionName: 'svc-00012-failed-cand',
    url: 'https://candidate---svc-xyz.a.run.app',
    percent: 0,
  });
  assert.equal(extractTrafficTagTarget(svc, 'missing'), null);
  assert.equal(selectActiveLiveRevision({ status: { latestReadyRevisionName: 'svc-00001-init' } }), 'svc-00001-init');
});

test('evaluateWorkflowPinningPolicy enforces 40-char commit SHAs on workflows and composite actions', () => {
  const res = evaluateWorkflowPinningPolicy([
    {
      file: '.github/workflows/ci.yml',
      content: `
jobs:
  a:
    uses: ./.github/workflows/security.yml
    steps:
      - uses: ./.github/actions/setup-toolchain
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7
      - uses: actions/setup-node@v7
`,
    },
    {
      file: '.github/actions/setup-toolchain/action.yml',
      content: `
runs:
  using: composite
  steps:
    - uses: actions/setup-node@v7
`,
    },
  ]);
  assert.equal(res.errors.length, 2);
  assert.ok(res.errors.some((e) => e.includes('.github/workflows/ci.yml') && e.includes('actions/setup-node@v7')));
  assert.ok(res.errors.some((e) => e.includes('.github/actions/setup-toolchain/action.yml') && e.includes('actions/setup-node@v7')));
});

test('evaluateWorkflowToolchainPolicy enforces CI/Dockerfile npm version and flag parity', () => {
  const dockerfile = 'FROM node:26-alpine AS deps\nRUN npm install -g npm@12.2.3 --ignore-scripts --no-audit --no-fund && npm cache clean --force\n';
  const goodFiles = [
    {
      file: '.github/actions/setup-toolchain/action.yml',
      content: '      run: npm install -g npm@12.2.3 --ignore-scripts --no-audit --no-fund\n',
    },
    {
      file: '.github/workflows/ci-cd.yml',
      content: '      - run: npm ci --ignore-scripts --no-audit --no-fund\n',
    },
  ];
  assert.deepEqual(evaluateWorkflowToolchainPolicy(goodFiles, dockerfile).errors, []);

  const driftFiles = [
    {
      file: '.github/actions/setup-toolchain/action.yml',
      content: '      run: npm install -g npm@12.2.2 --ignore-scripts\n',
    },
    {
      file: '.github/workflows/ci-cd.yml',
      content: '      - run: npm ci --no-audit\n',
    },
  ];
  const driftRes = evaluateWorkflowToolchainPolicy(driftFiles, dockerfile);
  assert.ok(driftRes.errors.some((e) => e.includes('drifting from Dockerfile pinned "npm@12.2.3"')));
  assert.ok(driftRes.errors.some((e) => e.includes('--no-audit')));
  assert.ok(driftRes.errors.some((e) => e.includes('--no-fund')));
  assert.ok(driftRes.errors.some((e) => e.includes('"npm ci" without "--ignore-scripts"')));

  const unpinnedRes = evaluateWorkflowToolchainPolicy(
    [{ file: '.github/actions/setup-toolchain/action.yml', content: '      run: npm install -g npm@12 --ignore-scripts --no-audit --no-fund\n' }],
    dockerfile,
  );
  assert.ok(unpinnedRes.errors.some((e) => e.includes('exact semver pin')));

  const missingUpgradeRes = evaluateWorkflowToolchainPolicy(
    [{ file: '.github/workflows/ci-cd.yml', content: '      - run: npm ci --ignore-scripts --no-audit --no-fund\n' }],
    dockerfile,
  );
  assert.ok(missingUpgradeRes.errors.some((e) => e.includes('without any global "npm@12.2.3" upgrade step')));
});

test('evaluateSarifReport categorizes findings and enforces failLevel', () => {
  const sarif = {
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'CodeQL',
            rules: [
              { id: 'js/sql-injection', defaultConfiguration: { level: 'error' }, shortDescription: { text: 'SQLi' } },
              { id: 'js/log-injection', defaultConfiguration: { level: 'warning' } },
            ],
          },
        },
        results: [
          {
            ruleId: 'js/log-injection',
            message: { text: 'Log value unescaped' },
            locations: [{ physicalLocation: { artifactLocation: { uri: 'server/a.mjs' }, region: { startLine: 12 } } }],
          },
          {
            ruleId: 'js/note-check',
            level: 'note',
            message: { text: 'Minor note' },
          },
        ],
      },
    ],
  };

  const errRes = evaluateSarifReport(sarif, { failLevel: 'error' });
  assert.equal(errRes.ok, true);
  assert.equal(errRes.counts.warning, 1);
  assert.equal(errRes.counts.note, 1);

  const warnRes = evaluateSarifReport(sarif, { failLevel: 'warning' });
  assert.equal(warnRes.ok, false);
  assert.equal(warnRes.failing.length, 1);
});

test('evaluateZapReport fails High/Medium, never ignores High, and tracks expired Medium exceptions', () => {
  const report = {
    site: [
      {
        '@name': 'http://127.0.0.1:8080',
        alerts: [
          { pluginid: '40012', alertRef: '40012', name: 'XSS', riskcode: '3', count: '1', instances: [{ uri: 'http://127.0.0.1:8080/a' }] },
          { pluginid: '10055', alertRef: '10055-6', name: 'CSP: style-src unsafe-inline', riskcode: '2', count: '1', instances: [{ uri: 'http://127.0.0.1:8080/' }] },
          { pluginid: '10099', alertRef: '10099', name: 'Expired medium', riskcode: '2', count: '1', instances: [{ uri: 'http://127.0.0.1:8080/' }] },
          { pluginid: '10035', alertRef: '10035', name: 'Low info', riskcode: '1', count: '1', instances: [{ uri: 'http://127.0.0.1:8080/' }] },
        ],
      },
    ],
  };
  const policy = {
    failOnRisk: 2,
    allowedAlerts: [
      { pluginId: '40012', maxRisk: 3, expiresOn: '2099-01-01', reason: 'Should never suppress High' },
      { pluginId: '10055', alertRef: '10055-6', maxRisk: 2, expiresOn: '2027-06-30', reason: 'RN Web inline styles' },
      { pluginId: '10099', maxRisk: 2, expiresOn: '2026-01-01', reason: 'Expired' },
    ],
  };

  const res = evaluateZapReport(report, policy, { todayIso: '2026-12-25' });
  assert.equal(res.ok, false);
  assert.equal(res.failing.length, 1);
  assert.equal(res.failing[0].pluginId, '40012');
  assert.equal(res.allowed.length, 1);
  assert.equal(res.allowed[0].pluginId, '10055');
  assert.equal(res.expiredAllowed.length, 1);
  assert.equal(res.expiredAllowed[0].pluginId, '10099');
  assert.equal(res.advisory.length, 1);
  assert.equal(res.counts.high, 1);
  assert.equal(res.counts.medium, 2);
  assert.equal(res.counts.low, 1);
});

test('evaluateSastDastConfigPolicy validates CodeQL, ZAP, and OpenAPI configs', () => {
  const good = evaluateSastDastConfigPolicy({
    codeqlConfigText: 'queries:\n  - uses: security-extended\n',
    zapPlanText: 'jobs:\n  - type: openapi\n  - type: passiveScan-wait\n  - type: activeScan\n  - type: report\n    parameters:\n      template: "sarif-json"\n  - type: report\n    parameters:\n      template: "traditional-json-plus"\n',
    openApiText: 'openapi: 3.0.3\npaths:\n  /api/v1/health:\n  /api/v1/auth/me:\n  /api/v1/rooms:\n',
  });
  assert.deepEqual(good.errors, []);

  const bad = evaluateSastDastConfigPolicy({ codeqlConfigText: '', zapPlanText: '', openApiText: '' });
  assert.equal(bad.errors.length, 3);
});

test('normalizeZapSarifForGitHub rewrites HTTP URIs to repo-relative paths and preserves target URL', () => {
  assert.equal(mapZapUriToRepoPath('http://127.0.0.1:8080/api/v1/health'), 'server/authServer.mjs');
  assert.equal(mapZapUriToRepoPath('http://127.0.0.1:8080/_expo/static/js/app.js'), 'public/index.html');
  assert.equal(mapZapUriToRepoPath('http://127.0.0.1:8080/'), 'deploy/security-headers.conf');

  const sarif = {
    version: '2.1.0',
    runs: [
      {
        results: [
          {
            ruleId: '10055',
            message: { text: 'CSP style-src unsafe-inline' },
            locations: [
              {
                physicalLocation: {
                  artifactLocation: { uri: 'http://127.0.0.1:8080/', uriBaseId: 'SRCROOT' },
                },
              },
            ],
          },
        ],
      },
    ],
  };

  const normalized = normalizeZapSarifForGitHub(sarif);
  const loc = normalized.runs[0].results[0].locations[0].physicalLocation.artifactLocation;
  assert.equal(loc.uri, 'deploy/security-headers.conf');
  assert.equal('uriBaseId' in loc, false);
  assert.ok(normalized.runs[0].results[0].message.text.includes('http://127.0.0.1:8080/'));
});

test('buildCloudRunOriginConfig excludes *.run.app when customDomainUrl is set unless opted in', () => {
  const customOnly = buildCloudRunOriginConfig({
    cloudRunUrl: 'https://service.example.run.app/',
    customDomainUrl: 'https://app.example.com/',
    additionalOrigins: [
      'https://app.example.com',
      'https://preview.example.com/',
    ],
  });
  assert.equal(customOnly.primaryOrigin, 'https://app.example.com');
  assert.deepEqual(customOnly.origins, [
    'https://app.example.com',
    'https://preview.example.com',
  ]);
  assert.equal(customOnly.canonicalHost, 'app.example.com');
  assert.equal(
    customOnly.allowedOrigins,
    'https://app.example.com,https://preview.example.com',
  );
  assert.equal(
    customOnly.allowedRedirectUris,
    [
      'https://app.example.com/api/auth/callback/google',
      'https://app.example.com/api/auth/callback/apple',
      'https://preview.example.com/api/auth/callback/google',
      'https://preview.example.com/api/auth/callback/apple',
      'sheepshead://auth/callback',
    ].join(','),
  );

  const combined = buildCloudRunOriginConfig({
    cloudRunUrl: 'https://service.example.run.app/',
    customDomainUrl: 'https://app.example.com/',
    includeCloudRunOrigin: true,
    additionalOrigins: [
      'https://app.example.com',
      'https://service.example.run.app',
      'https://preview.example.com/',
    ],
  });
  assert.equal(combined.primaryOrigin, 'https://app.example.com');
  assert.deepEqual(combined.origins, [
    'https://app.example.com',
    'https://service.example.run.app',
    'https://preview.example.com',
  ]);

  const wwwStripped = buildCloudRunOriginConfig({
    cloudRunUrl: 'https://service.example.run.app',
    customDomainUrl: 'https://www.example.com',
  });
  assert.equal(wwwStripped.primaryOrigin, 'https://www.example.com');
  assert.equal(wwwStripped.canonicalHost, 'example.com');

  const fallback = buildCloudRunOriginConfig({
    cloudRunUrl: 'https://service.example.run.app',
  });
  assert.equal(fallback.primaryOrigin, 'https://service.example.run.app');
  assert.deepEqual(fallback.origins, ['https://service.example.run.app']);
  assert.equal(fallback.canonicalHost, '');

  const renderedWithHost = renderCloudRunServiceYaml(
    'spec:\n  template:\n    spec:\n      containers:\n        - name: app\n          image: gcr.io/p/s:1\n          env:\n            - name: CANONICAL_HOST\n              value: \'\'\n',
    { image: 'gcr.io/p/s:2', canonicalHost: 'app.example.com' },
  );
  assert.ok(renderedWithHost.includes('value: app.example.com'));

  const renderedEmptyHost = renderCloudRunServiceYaml(renderedWithHost, {
    image: 'gcr.io/p/s:3',
    canonicalHost: '',
  });
  assert.ok(renderedEmptyHost.includes("value: ''"));

  assert.throws(() => buildCloudRunOriginConfig({ cloudRunUrl: '', customDomainUrl: '' }));
  assert.throws(() => buildCloudRunOriginConfig({ customDomainUrl: 'http://app.example.com' }));
  assert.throws(() => buildCloudRunOriginConfig({ cloudRunUrl: 'http://service.example.run.app' }));
  assert.throws(() => buildCloudRunOriginConfig({ customDomainUrl: 'not-a-url' }));
});

test('deploy/start.sh configures canonical www and non-candidate *.run.app redirects with /health passthrough', () => {
  const startSh = fs.readFileSync(path.join(process.cwd(), 'deploy', 'start.sh'), 'utf8');
  assert.ok(startSh.includes('z-canonical-redirect.conf'));
  assert.ok(startSh.includes('server_name www.${CANONICAL_HOST};'));
  assert.ok(startSh.includes('server_name "~^(?!candidate---).+\\.run\\.app\\$";'));
  assert.ok(startSh.includes('location ~ ^/healthz?\\$'));
  assert.ok(startSh.includes("grep -Eq '(^|\\.)run\\.app$'"));
});

test('parseSecretVersionNumber and planSecretRotationPruning manage Secret Manager rotation cleanly', () => {
  assert.equal(
    parseSecretVersionNumber('projects/598506659772/secrets/sheepshead-session-secret/versions/12'),
    12,
  );
  assert.equal(parseSecretVersionNumber('7'), 7);
  assert.equal(parseSecretVersionNumber(3), 3);
  assert.equal(parseSecretVersionNumber('latest'), null);
  assert.equal(parseSecretVersionNumber('0'), null);
  assert.equal(parseSecretVersionNumber(-2), null);
  assert.equal(parseSecretVersionNumber(''), null);
  assert.equal(parseSecretVersionNumber(null), null);

  const versions = [
    { name: 'projects/1/secrets/s/versions/5', state: 'ENABLED' },
    { name: 'projects/1/secrets/s/versions/4', state: 'ENABLED' },
    { name: 'projects/1/secrets/s/versions/3', state: 'ENABLED' },
    { name: 'projects/1/secrets/s/versions/2', state: 'DISABLED' },
    { name: 'projects/1/secrets/s/versions/1', state: 'DESTROYED' },
  ];

  // After creating version 5, keep v5 (current) + v4 (overlap previous), disable v3
  const afterAdd = planSecretRotationPruning(versions, 5, 1);
  assert.deepEqual(afterAdd, {
    latestEnabledVersion: 5,
    previousVersion: 4,
    versionsToDisable: [3],
  });

  // First rotation (v2 created with only v1 prior): keep v2 + v1, disable none
  const firstRot = planSecretRotationPruning(
    [
      { name: 'projects/1/secrets/s/versions/2', state: 'ENABLED' },
      { name: 'projects/1/secrets/s/versions/1', state: 'ENABLED' },
    ],
    '2',
    1,
  );
  assert.deepEqual(firstRot, {
    latestEnabledVersion: 2,
    previousVersion: 1,
    versionsToDisable: [],
  });

  // Dry-run preview (newVersionNumber = null): identifies latest enabled + older enabled beyond overlap
  const dryRun = planSecretRotationPruning(versions, null, 1);
  assert.deepEqual(dryRun, {
    latestEnabledVersion: 5,
    previousVersion: 5,
    versionsToDisable: [3],
  });
});

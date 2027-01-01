import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  bumpProjectVersionFiles,
  computeNextReleaseVersion,
  parseSemver,
  validateReleaseVersionIncrement,
} from '../release-version.mjs';

describe('parseSemver', () => {
  it('parses strict MAJOR.MINOR.PATCH strings', () => {
    assert.deepEqual(parseSemver('0.0.0'), { major: 0, minor: 0, patch: 0 });
    assert.deepEqual(parseSemver('1.0.0'), { major: 1, minor: 0, patch: 0 });
    assert.deepEqual(parseSemver('2.10.3'), { major: 2, minor: 10, patch: 3 });
  });

  it('rejects leading zeros, missing segments, prereleases, and non-strings', () => {
    assert.equal(parseSemver('01.0.0'), null);
    assert.equal(parseSemver('1.02.0'), null);
    assert.equal(parseSemver('1.0.03'), null);
    assert.equal(parseSemver('1.0'), null);
    assert.equal(parseSemver('1.1.0-rc.1'), null);
    assert.equal(parseSemver('1.1.0+build.1'), null);
    assert.equal(parseSemver(''), null);
    assert.equal(parseSemver(null), null);
    assert.equal(parseSemver(undefined), null);
  });
});

describe('computeNextReleaseVersion', () => {
  it('computes minor bumps and resets patch to 0', () => {
    assert.equal(computeNextReleaseVersion('1.0.0'), '1.1.0');
    assert.equal(computeNextReleaseVersion('1.0.0', 'minor'), '1.1.0');
    assert.equal(computeNextReleaseVersion('1.2.5', 'minor'), '1.3.0');
  });

  it('computes major bumps and resets minor and patch to 0', () => {
    assert.equal(computeNextReleaseVersion('1.2.5', 'major'), '2.0.0');
    assert.equal(computeNextReleaseVersion('1.1.0', 'major'), '2.0.0');
  });

  it('rejects patch bumps, unknown bump types, and invalid versions', () => {
    assert.throws(() => computeNextReleaseVersion('1.0.0', 'patch'), /at least "minor"/i);
    assert.throws(() => computeNextReleaseVersion('1.0.0', 'preminor'), /at least "minor"/i);
    assert.throws(() => computeNextReleaseVersion('bad', 'minor'), /Invalid current SemVer/i);
  });
});

describe('validateReleaseVersionIncrement', () => {
  it('accepts valid minor and major increments', () => {
    assert.deepEqual(validateReleaseVersionIncrement('1.0.0', '1.1.0'), {
      ok: true,
      errors: [],
      bumpKind: 'minor',
    });
    assert.deepEqual(validateReleaseVersionIncrement('1.1.0', '1.2.0'), {
      ok: true,
      errors: [],
      bumpKind: 'minor',
    });
    assert.deepEqual(validateReleaseVersionIncrement('1.2.0', '2.0.0'), {
      ok: true,
      errors: [],
      bumpKind: 'major',
    });
  });

  it('rejects equal versions, downgrades, patch-only bumps, and non-zero patch resets', () => {
    assert.equal(validateReleaseVersionIncrement('1.0.0', '1.0.0').ok, false);
    assert.equal(validateReleaseVersionIncrement('1.1.0', '1.0.0').ok, false);
    assert.equal(validateReleaseVersionIncrement('2.0.0', '1.9.0').ok, false);
    assert.equal(validateReleaseVersionIncrement('1.0.5', '1.0.2').ok, false);

    const patchOnly = validateReleaseVersionIncrement('1.0.0', '1.0.1');
    assert.equal(patchOnly.ok, false);
    assert.match(patchOnly.errors[0], /Patch-only bump/i);

    const badMinor = validateReleaseVersionIncrement('1.0.0', '1.1.1');
    assert.equal(badMinor.ok, false);
    assert.match(badMinor.errors[0], /reset patch to 0/i);

    const badMajor = validateReleaseVersionIncrement('1.0.0', '2.0.1');
    assert.equal(badMajor.ok, false);
    assert.match(badMajor.errors[0], /reset minor and patch to 0/i);

    assert.equal(validateReleaseVersionIncrement('bad', '1.1.0').ok, false);
    assert.equal(validateReleaseVersionIncrement('1.0.0', '1.1.0-beta.1').ok, false);
  });
});

describe('bumpProjectVersionFiles', () => {
  function createMockProject(dir, { pkgVer = '1.0.0', lockVer = '1.0.0', lockRootVer = '1.0.0', appVer = '1.0.0' } = {}) {
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ name: 'mock', version: pkgVer }, null, 2) + '\n',
      'utf8',
    );
    fs.writeFileSync(
      path.join(dir, 'package-lock.json'),
      JSON.stringify(
        {
          name: 'mock',
          version: lockVer,
          lockfileVersion: 3,
          packages: { '': { name: 'mock', version: lockRootVer } },
        },
        null,
        2,
      ) + '\n',
      'utf8',
    );
    fs.writeFileSync(
      path.join(dir, 'app.json'),
      (JSON.stringify({ expo: { name: 'Mock', version: appVer } }, null, 2) + '\n').replace(/\n/g, '\r\n'),
      'utf8',
    );
  }

  it('does not modify files on dry-run', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sheepshead-release-dry-'));
    try {
      createMockProject(dir);
      const res = bumpProjectVersionFiles(dir, 'minor', { dryRun: true });
      assert.equal(res.previousVersion, '1.0.0');
      assert.equal(res.nextVersion, '1.1.0');

      assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version, '1.0.0');
      assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'app.json'), 'utf8')).expo.version, '1.0.0');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('updates all three files consistently for minor and major bumps while preserving line endings', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sheepshead-release-bump-'));
    try {
      createMockProject(dir);
      const minorRes = bumpProjectVersionFiles(dir, 'minor');
      assert.equal(minorRes.nextVersion, '1.1.0');

      const pkgRaw = fs.readFileSync(path.join(dir, 'package.json'), 'utf8');
      const lockRaw = fs.readFileSync(path.join(dir, 'package-lock.json'), 'utf8');
      const appRaw = fs.readFileSync(path.join(dir, 'app.json'), 'utf8');

      assert.equal(pkgRaw.includes('\r\n'), false);
      assert.equal(lockRaw.includes('\r\n'), false);
      assert.equal(appRaw.includes('\r\n'), true);

      assert.equal(JSON.parse(pkgRaw).version, '1.1.0');
      assert.equal(JSON.parse(lockRaw).version, '1.1.0');
      assert.equal(JSON.parse(lockRaw).packages[''].version, '1.1.0');
      assert.equal(JSON.parse(appRaw).expo.version, '1.1.0');

      const majorRes = bumpProjectVersionFiles(dir, 'major');
      assert.equal(majorRes.previousVersion, '1.1.0');
      assert.equal(majorRes.nextVersion, '2.0.0');
      assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'app.json'), 'utf8')).expo.version, '2.0.0');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails loudly when project files disagree on version', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sheepshead-release-mismatch-'));
    try {
      createMockProject(dir, { lockRootVer: '0.9.0' });
      assert.throws(() => bumpProjectVersionFiles(dir, 'minor'), /Version mismatch/i);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

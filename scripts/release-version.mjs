import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const STRICT_SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/**
 * Strictly parses a MAJOR.MINOR.PATCH Semantic Versioning 2.0.0 string
 * (no leading zeros, no prerelease suffix, no build metadata).
 */
export function parseSemver(version) {
  if (typeof version !== 'string') return null;
  const trimmed = version.trim();
  const match = STRICT_SEMVER_RE.exec(trimmed);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

/**
 * Computes the next release version enforcing at least a minor bump.
 * Accepts only `'minor'` (default) or `'major'`.
 */
export function computeNextReleaseVersion(currentVersion, bumpType = 'minor') {
  const parsed = parseSemver(currentVersion);
  if (!parsed) {
    throw new Error(
      `Invalid current SemVer version "${currentVersion}". Expected strict MAJOR.MINOR.PATCH.`,
    );
  }
  if (bumpType === 'minor') {
    return `${parsed.major}.${parsed.minor + 1}.0`;
  }
  if (bumpType === 'major') {
    return `${parsed.major + 1}.0.0`;
  }
  throw new Error(
    `Unsupported release bump type "${bumpType}". Every release must increment at least "minor" (allowed: "minor", "major").`,
  );
}

/**
 * Validates that a release version transition strictly follows SemVer 2.0.0
 * and increments at least the MINOR component (with PATCH reset to 0).
 */
export function validateReleaseVersionIncrement(previousVersion, nextVersion) {
  const errors = [];
  const prev = parseSemver(previousVersion);
  const next = parseSemver(nextVersion);

  if (!prev) {
    errors.push(
      `Previous version "${previousVersion}" is not valid strict SemVer (MAJOR.MINOR.PATCH).`,
    );
  }
  if (!next) {
    errors.push(
      `Next version "${nextVersion}" is not valid strict SemVer (MAJOR.MINOR.PATCH).`,
    );
  }
  if (!prev || !next) {
    return { ok: false, errors, bumpKind: null };
  }

  if (next.major > prev.major) {
    if (next.minor !== 0 || next.patch !== 0) {
      errors.push(
        `Major release bump (${previousVersion} -> ${nextVersion}) must reset minor and patch to 0 (expected ${next.major}.0.0).`,
      );
      return { ok: false, errors, bumpKind: null };
    }
    return { ok: true, errors: [], bumpKind: 'major' };
  }

  if (next.major < prev.major) {
    errors.push(`Version downgrade is not allowed (${previousVersion} -> ${nextVersion}).`);
    return { ok: false, errors, bumpKind: null };
  }

  // Same major
  if (next.minor > prev.minor) {
    if (next.patch !== 0) {
      errors.push(
        `Minor release bump (${previousVersion} -> ${nextVersion}) must reset patch to 0 (expected ${next.major}.${next.minor}.0).`,
      );
      return { ok: false, errors, bumpKind: null };
    }
    return { ok: true, errors: [], bumpKind: 'minor' };
  }

  if (next.minor < prev.minor) {
    errors.push(`Version downgrade is not allowed (${previousVersion} -> ${nextVersion}).`);
    return { ok: false, errors, bumpKind: null };
  }

  if (next.patch > prev.patch) {
    errors.push(
      `Patch-only bump (${previousVersion} -> ${nextVersion}) is not allowed. Every Android release must increment at least the minor version (expected >= ${prev.major}.${prev.minor + 1}.0).`,
    );
    return { ok: false, errors, bumpKind: null };
  }

  if (next.patch < prev.patch) {
    errors.push(`Version downgrade is not allowed (${previousVersion} -> ${nextVersion}).`);
    return { ok: false, errors, bumpKind: null };
  }

  errors.push(
    `Version was not incremented (${previousVersion} -> ${nextVersion}). Every Android release must increment at least the minor version (expected >= ${prev.major}.${prev.minor + 1}.0).`,
  );
  return { ok: false, errors, bumpKind: null };
}

function readJsonWithEol(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  return { data: JSON.parse(raw), eol };
}

function writeJsonWithEol(filePath, data, eol) {
  const serialized = `${JSON.stringify(data, null, 2)}\n`;
  const content = eol === '\r\n' ? serialized.replace(/\n/g, '\r\n') : serialized;
  fs.writeFileSync(filePath, content, 'utf8');
}

function readConsistentVersions(rootDir) {
  const pkgPath = path.join(rootDir, 'package.json');
  const lockPath = path.join(rootDir, 'package-lock.json');
  const appPath = path.join(rootDir, 'app.json');

  const pkg = readJsonWithEol(pkgPath);
  const lock = readJsonWithEol(lockPath);
  const app = readJsonWithEol(appPath);

  const versions = {
    'package.json': pkg.data?.version,
    'package-lock.json': lock.data?.version,
    "package-lock.json packages[''].version": lock.data?.packages?.['']?.version,
    'app.json expo.version': app.data?.expo?.version,
  };

  const unique = new Set(Object.values(versions));
  if (unique.size !== 1) {
    const details = Object.entries(versions)
      .map(([label, ver]) => `${label}=${JSON.stringify(ver)}`)
      .join(', ');
    throw new Error(`Version mismatch across project files: ${details}`);
  }

  const currentVersion = pkg.data.version;
  if (!parseSemver(currentVersion)) {
    throw new Error(
      `Current project version "${currentVersion}" is not valid strict SemVer (MAJOR.MINOR.PATCH).`,
    );
  }

  return { currentVersion, pkgPath, lockPath, appPath, pkg, lock, app };
}

/**
 * Atomically bumps `package.json`, `package-lock.json` (root + packages['']),
 * and `app.json` (`expo.version`), enforcing at least a minor SemVer increment
 * while preserving each file's existing line ending style.
 */
export function bumpProjectVersionFiles(rootDir, bumpType = 'minor', { dryRun = false } = {}) {
  const { currentVersion, pkgPath, lockPath, appPath, pkg, lock, app } =
    readConsistentVersions(rootDir);

  const nextVersion = computeNextReleaseVersion(currentVersion, bumpType);
  const validation = validateReleaseVersionIncrement(currentVersion, nextVersion);
  if (!validation.ok) {
    throw new Error(validation.errors.join(' '));
  }

  if (!dryRun) {
    pkg.data.version = nextVersion;
    lock.data.version = nextVersion;
    if (lock.data.packages && lock.data.packages['']) {
      lock.data.packages[''].version = nextVersion;
    }
    app.data.expo.version = nextVersion;

    writeJsonWithEol(pkgPath, pkg.data, pkg.eol);
    writeJsonWithEol(lockPath, lock.data, lock.eol);
    writeJsonWithEol(appPath, app.data, app.eol);
  }

  return {
    previousVersion: currentVersion,
    nextVersion,
    bumpType,
    files: [pkgPath, lockPath, appPath],
  };
}

function main() {
  const args = process.argv.slice(2);
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

  const checkIdx = args.indexOf('--check-against');
  if (checkIdx !== -1) {
    const prevVersion = args[checkIdx + 1];
    if (!prevVersion) {
      console.error('Usage: node scripts/release-version.mjs --check-against <prevVersion>');
      process.exit(1);
    }
    const { currentVersion } = readConsistentVersions(rootDir);
    const result = validateReleaseVersionIncrement(prevVersion, currentVersion);
    if (!result.ok) {
      console.error('[release-version] FAILED:');
      for (const err of result.errors) {
        console.error(`  - ${err}`);
      }
      process.exit(1);
    }
    console.log(
      `[release-version] OK — ${prevVersion} -> ${currentVersion} (${result.bumpKind} bump)`,
    );
    return;
  }

  const dryRun = args.includes('--dry-run');
  const positional = args.filter((arg) => !arg.startsWith('--'));
  const bumpType = positional[0] || 'minor';

  const result = bumpProjectVersionFiles(rootDir, bumpType, { dryRun });
  if (dryRun) {
    console.log(
      `[release-version] DRY RUN — would bump ${result.previousVersion} -> ${result.nextVersion} (${result.bumpType})`,
    );
    return;
  }

  console.log(
    `[release-version] Bumped ${result.previousVersion} -> ${result.nextVersion} (${result.bumpType}) in:`,
  );
  for (const file of result.files) {
    console.log(`  - ${path.relative(rootDir, file)}`);
  }
  console.log('\nNext steps:');
  console.log('  1. Update CHANGELOG.md with the release notes for v' + result.nextVersion);
  console.log('  2. Run: npm run verify:full');
  console.log(`  3. git commit -m "chore(release): bump version to ${result.nextVersion}"`);
  console.log(`  4. git tag -a v${result.nextVersion} -m "Release v${result.nextVersion}"`);
  console.log('  5. git push origin main --follow-tags');
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  main();
}

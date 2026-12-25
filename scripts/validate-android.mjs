import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const EXPECTED_PACKAGE = 'dev.otoole.sheepshead';
const SEMVER_RE = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256_FINGERPRINT_RE = /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/;

const REQUIRED_BLOCKED_PERMISSIONS = [
  'android.permission.RECORD_AUDIO',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.READ_EXTERNAL_STORAGE',
  'android.permission.READ_MEDIA_AUDIO',
  'android.permission.POST_NOTIFICATIONS',
];

/**
 * Pure validation helper for Android config consistency across
 * package.json, app.json, eas.json, and Digital Asset Links.
 */
export function validateAndroidProjectConfig({ pkg, appJson, easJson, assetLinks, env = {} }) {
  const errors = [];
  const expo = appJson?.expo ?? {};
  const android = expo.android ?? {};

  if (!pkg?.version || !SEMVER_RE.test(pkg.version)) {
    errors.push(`package.json version must be valid SemVer (got "${pkg?.version ?? ''}")`);
  }
  if (!expo.version || !SEMVER_RE.test(expo.version)) {
    errors.push(`app.json expo.version must be valid SemVer (got "${expo.version ?? ''}")`);
  }
  if (pkg?.version && expo.version && pkg.version !== expo.version) {
    errors.push(
      `Version mismatch: package.json (${pkg.version}) !== app.json expo.version (${expo.version})`,
    );
  }

  if (android.package !== EXPECTED_PACKAGE) {
    errors.push(`app.json expo.android.package must be "${EXPECTED_PACKAGE}" (got "${android.package ?? ''}")`);
  }

  const projectId = expo.extra?.eas?.projectId ?? env.EAS_PROJECT_ID ?? '';
  if (projectId && (typeof projectId !== 'string' || !UUID_RE.test(projectId))) {
    errors.push(`EAS projectId must be a valid UUID (got "${projectId}")`);
  }

  const prodBuild = easJson?.build?.production;
  if (!prodBuild) {
    errors.push('eas.json missing build.production profile');
  } else {
    if (prodBuild.android?.buildType !== 'app-bundle') {
      errors.push('eas.json build.production.android.buildType must be "app-bundle"');
    }
    if (prodBuild.autoIncrement !== true) {
      errors.push('eas.json build.production.autoIncrement must be true');
    }
  }

  const e2eBuild = easJson?.build?.['e2e-test'];
  if (!e2eBuild) {
    errors.push('eas.json missing build.e2e-test profile for Maestro Android testing');
  } else {
    if (e2eBuild.android?.buildType !== 'apk') {
      errors.push('eas.json build.e2e-test.android.buildType must be "apk"');
    }
    if (e2eBuild.withoutCredentials !== true) {
      errors.push('eas.json build.e2e-test.withoutCredentials must be true');
    }
  }

  if (easJson?.submit?.production?.android?.track !== 'internal') {
    errors.push('eas.json submit.production.android.track must be "internal"');
  }

  const blocked = new Set(Array.isArray(android.blockedPermissions) ? android.blockedPermissions : []);
  for (const perm of REQUIRED_BLOCKED_PERMISSIONS) {
    if (!blocked.has(perm)) {
      errors.push(`app.json expo.android.blockedPermissions missing required entry "${perm}"`);
    }
  }

  const hasValidAssetLink =
    Array.isArray(assetLinks) &&
    assetLinks.some(
      (entry) =>
        entry?.target?.namespace === 'android_app' &&
        entry?.target?.package_name === EXPECTED_PACKAGE &&
        Array.isArray(entry?.target?.sha256_cert_fingerprints) &&
        entry.target.sha256_cert_fingerprints.some((fp) => SHA256_FINGERPRINT_RE.test(fp)),
    );
  if (!hasValidAssetLink) {
    errors.push(
      `public/.well-known/assetlinks.json must include "${EXPECTED_PACKAGE}" with a valid SHA-256 fingerprint`,
    );
  }

  const apiUrl = prodBuild?.env?.EXPO_PUBLIC_AUTH_API_URL || env.EXPO_PUBLIC_AUTH_API_URL || '';
  let apiHost = '';
  if (apiUrl) {
    try {
      apiHost = new URL(apiUrl).hostname;
    } catch {
      errors.push(`EXPO_PUBLIC_AUTH_API_URL is invalid ("${apiUrl}")`);
    }
  }

  if (apiHost && Array.isArray(android.intentFilters) && android.intentFilters.length > 0) {
    const matchingFilter = android.intentFilters.some(
      (f) =>
        f?.autoVerify === true &&
        Array.isArray(f?.data) &&
        f.data.some((d) => d?.scheme === 'https' && d?.host === apiHost),
    );
    if (!matchingFilter) {
      errors.push(
        `app.json expo.android.intentFilters missing autoVerify HTTPS entry matching "${apiHost}"`,
      );
    }
  }

  return { ok: errors.length === 0, errors };
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function main() {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const pkg = readJson(path.join(rootDir, 'package.json'));
  const appJson = readJson(path.join(rootDir, 'app.json'));
  const easJson = readJson(path.join(rootDir, 'eas.json'));
  const assetLinks = readJson(path.join(rootDir, 'public', '.well-known', 'assetlinks.json'));

  const result = validateAndroidProjectConfig({
    pkg,
    appJson,
    easJson,
    assetLinks,
    env: process.env,
  });
  if (!result.ok) {
    console.error('[validate-android] FAILED:');
    for (const err of result.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  const projectId = appJson.expo.extra?.eas?.projectId || process.env.EAS_PROJECT_ID || 'from-env';
  console.log(
    `[validate-android] OK — package=${appJson.expo.android.package} version=${appJson.expo.version} projectId=${projectId}`,
  );
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  main();
}

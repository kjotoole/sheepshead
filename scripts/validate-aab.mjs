import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_AAB_BYTES = 80 * 1024 * 1024;
const SECRET_PATTERNS = [
  /GOOGLE_CLIENT_SECRET\s*[:=]\s*["'][^"']+["']/,
  /SESSION_SECRET\s*[:=]\s*["'][^"']+["']/,
  /-----BEGIN (?:RSA |EC |)PRIVATE KEY-----/,
];

/**
 * Validates a decoded merged AndroidManifest.xml string dumped by bundletool.
 */
export function validateMergedAndroidManifest(manifestXml, expected) {
  const errors = [];
  const pkgMatch = /\bpackage="([^"]+)"/.exec(manifestXml);
  if (!pkgMatch || pkgMatch[1] !== expected.packageName) {
    errors.push(`Manifest package mismatch: expected "${expected.packageName}", got "${pkgMatch?.[1] ?? 'missing'}"`);
  }

  const versionNameMatch = /\bandroid:versionName="([^"]+)"/.exec(manifestXml);
  if (!versionNameMatch || versionNameMatch[1] !== expected.versionName) {
    errors.push(
      `Manifest android:versionName mismatch: expected "${expected.versionName}", got "${versionNameMatch?.[1] ?? 'missing'}"`,
    );
  }

  const versionCodeMatch = /\bandroid:versionCode="(\d+)"/.exec(manifestXml);
  if (!versionCodeMatch || Number(versionCodeMatch[1]) < 1) {
    errors.push(`Manifest android:versionCode must be a positive integer (got "${versionCodeMatch?.[1] ?? 'missing'}")`);
  }

  for (const perm of expected.blockedPermissions || []) {
    const escaped = perm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`<uses-permission[^>]*android:name="${escaped}"`);
    if (re.test(manifestXml)) {
      errors.push(`Blocked permission leaked into merged manifest: ${perm}`);
    }
  }

  if (expected.appLinksHost) {
    const hostEsc = expected.appLinksHost.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const hasAutoVerify = /android:autoVerify="true"/.test(manifestXml);
    const hasHost = new RegExp(`android:host="${hostEsc}"`).test(manifestXml);
    if (!hasAutoVerify || !hasHost) {
      errors.push(`Merged manifest missing autoVerify App Links filter for host "${expected.appLinksHost}"`);
    }
  }

  if (expected.customScheme) {
    const schemeEsc = expected.customScheme.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (!new RegExp(`android:scheme="${schemeEsc}"`).test(manifestXml)) {
      errors.push(`Merged manifest missing custom scheme "${expected.customScheme}"`);
    }
  }

  return { ok: errors.length === 0, errors };
}

function listZipEntries(aabPath) {
  try {
    const out = execFileSync('unzip', ['-Z1', aabPath], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    return out.split(/\r?\n/).filter(Boolean);
  } catch {
    const pyScript = `import zipfile,sys; z=zipfile.ZipFile(sys.argv[1]); print("\\n".join(z.namelist()))`;
    const out = execFileSync('python3', ['-c', pyScript, aabPath], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    });
    return out.split(/\r?\n/).filter(Boolean);
  }
}

function dumpBundleForSecrets(aabPath, entryName) {
  try {
    return execFileSync('unzip', ['-p', aabPath, entryName], {
      encoding: 'latin1',
      maxBuffer: 80 * 1024 * 1024,
    });
  } catch {
    try {
      const py =
        'import sys, zipfile; z=zipfile.ZipFile(sys.argv[1]); sys.stdout.buffer.write(z.read(sys.argv[2]))';
      return execFileSync('python3', ['-c', py, aabPath, entryName], {
        encoding: 'latin1',
        maxBuffer: 80 * 1024 * 1024,
      });
    } catch {
      return null;
    }
  }
}

function main() {
  const args = process.argv.slice(2);
  let aabPath = '';
  let bundletoolJar = process.env.BUNDLETOOL_JAR || '';
  let requireBundletool = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--bundletool' && args[i + 1]) {
      bundletoolJar = args[++i];
      requireBundletool = true;
    } else if (args[i] === '--require-bundletool') {
      requireBundletool = true;
    } else if (!aabPath) {
      aabPath = args[i];
    }
  }

  if (!aabPath) {
    console.error('Usage: node scripts/validate-aab.mjs <path/to/app.aab> [--bundletool <jar>]');
    process.exit(1);
  }

  const resolvedAab = path.resolve(aabPath);
  if (!fs.existsSync(resolvedAab)) {
    console.error(`[validate-aab] File not found: ${resolvedAab}`);
    process.exit(1);
  }

  const stat = fs.statSync(resolvedAab);
  if (stat.size === 0 || stat.size > MAX_AAB_BYTES) {
    console.error(`[validate-aab] Invalid AAB size: ${stat.size} bytes (max ${MAX_AAB_BYTES})`);
    process.exit(1);
  }

  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const appJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'app.json'), 'utf8'));
  const easJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'eas.json'), 'utf8'));
  const apiUrl = process.env.EXPO_PUBLIC_AUTH_API_URL || easJson?.build?.production?.env?.EXPO_PUBLIC_AUTH_API_URL || '';
  let appLinksHost = '';
  if (apiUrl) {
    try {
      appLinksHost = new URL(apiUrl).hostname;
    } catch {
      appLinksHost = '';
    }
  }

  const entries = listZipEntries(resolvedAab);
  const errors = [];

  if (!entries.includes('base/manifest/AndroidManifest.xml')) {
    errors.push('AAB missing base/manifest/AndroidManifest.xml');
  }
  const hasJsBundle = entries.some((e) => e.startsWith('base/assets/') && e.includes('index.android.bundle'));
  if (!hasJsBundle) {
    errors.push('AAB missing JS/Hermes bundle under base/assets/index.android.bundle');
  }
  const isSigned = entries.some((e) => /^META-INF\/.+\.(RSA|EC|DSA)$/i.test(e));
  if (!isSigned) {
    errors.push('AAB appears unsigned (no META-INF/*.RSA|EC|DSA signature found)');
  }

  if (hasJsBundle) {
    const bundleEntry = entries.find((e) => e.startsWith('base/assets/') && e.includes('index.android.bundle'));
    const bundleBytes = dumpBundleForSecrets(resolvedAab, bundleEntry);
    if (bundleBytes === null) {
      errors.push(`Failed to extract ${bundleEntry} from AAB for secret scanning`);
    } else {
      for (const pattern of SECRET_PATTERNS) {
        if (pattern.test(bundleBytes)) {
          errors.push(`Potential secret matched pattern ${pattern} inside ${bundleEntry}`);
        }
      }
    }
  }

  if (bundletoolJar) {
    if (!fs.existsSync(bundletoolJar)) {
      errors.push(`Specified bundletool jar not found: ${bundletoolJar}`);
    } else {
      const xml = execFileSync(
        'java',
        ['-jar', bundletoolJar, 'dump', 'manifest', `--bundle=${resolvedAab}`],
        { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 },
      );
      const manifestRes = validateMergedAndroidManifest(xml, {
        packageName: appJson.expo.android.package,
        versionName: appJson.expo.version,
        blockedPermissions: appJson.expo.android.blockedPermissions || [],
        appLinksHost,
        customScheme: appJson.expo.scheme,
      });
      if (!manifestRes.ok) {
        errors.push(...manifestRes.errors);
      }
    }
  } else if (requireBundletool) {
    errors.push('bundletool jar is required (--require-bundletool) but was not provided');
  } else {
    console.warn('[validate-aab] bundletool jar not provided; skipping merged manifest dump check.');
  }

  if (errors.length > 0) {
    console.error('[validate-aab] FAILED:');
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  const sizeMb = (stat.size / (1024 * 1024)).toFixed(2);
  console.log(`[validate-aab] OK — ${path.basename(resolvedAab)} (${sizeMb} MB), signed, bundle clean.`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  main();
}

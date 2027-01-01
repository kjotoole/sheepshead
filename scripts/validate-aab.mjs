import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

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
    const hostAttrRe = new RegExp(`\\bandroid:host="${hostEsc}"`);
    const intentFilterRe = /<intent-filter\b([^>]*)>([\s\S]*?)<\/intent-filter>/g;
    let foundHostFilter = false;
    let foundScopedPath = false;
    let match;
    while ((match = intentFilterRe.exec(manifestXml)) !== null) {
      const attrs = match[1] || '';
      const body = match[2] || '';
      if (!/\bandroid:autoVerify="true"/.test(attrs) || !hostAttrRe.test(body)) {
        continue;
      }
      foundHostFilter = true;
      const dataTagRe = /<data\b([^>]*)\/?>/g;
      let dataMatch;
      while ((dataMatch = dataTagRe.exec(body)) !== null) {
        const dataAttrs = dataMatch[1] || '';
        if (!hostAttrRe.test(dataAttrs)) {
          continue;
        }
        const pathMatch = /\bandroid:path(?:Prefix|Pattern)?="([^"]*)"/.exec(dataAttrs);
        if (!pathMatch || !pathMatch[1] || !pathMatch[1].startsWith('/')) {
          errors.push(
            `Merged manifest autoVerify App Links <data> for "${expected.appLinksHost}" must specify a scoped non-root android:path* attribute`,
          );
          continue;
        }
        const matchedPath = pathMatch[1];
        if (matchedPath === '/') {
          errors.push(
            `Merged manifest autoVerify App Links <data> for "${expected.appLinksHost}" must not use catch-all android:pathPrefix="/"`,
          );
        } else if (matchedPath === '/api' || matchedPath.startsWith('/api/')) {
          errors.push(
            `Merged manifest autoVerify App Links <data> for "${expected.appLinksHost}" must not intercept "${matchedPath}"`,
          );
        } else {
          foundScopedPath = true;
        }
      }
    }
    if (!foundHostFilter || !foundScopedPath) {
      errors.push(
        `Merged manifest missing scoped autoVerify App Links filter for host "${expected.appLinksHost}"`,
      );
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

function parseZipCentralDirectory(zipBuf) {
  const EOCD_SIG = 0x06054b50;
  const CD_SIG = 0x02014b50;
  const minEocdSize = 22;
  const maxCommentLen = 0xffff;
  const searchStart = Math.max(0, zipBuf.length - minEocdSize - maxCommentLen);

  let eocdOffset = -1;
  for (let i = zipBuf.length - minEocdSize; i >= searchStart; i -= 1) {
    if (zipBuf.readUInt32LE(i) === EOCD_SIG) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Invalid ZIP/AAB archive: End of Central Directory record not found');
  }

  const totalEntries = zipBuf.readUInt16LE(eocdOffset + 10);
  const cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);
  const entries = [];
  let cursor = cdOffset;

  for (let idx = 0; idx < totalEntries && cursor + 46 <= zipBuf.length; idx += 1) {
    if (zipBuf.readUInt32LE(cursor) !== CD_SIG) {
      throw new Error(`Invalid ZIP/AAB archive: malformed Central Directory entry at offset ${cursor}`);
    }
    const compressionMethod = zipBuf.readUInt16LE(cursor + 10);
    const compressedSize = zipBuf.readUInt32LE(cursor + 20);
    const fileNameLen = zipBuf.readUInt16LE(cursor + 28);
    const extraLen = zipBuf.readUInt16LE(cursor + 30);
    const commentLen = zipBuf.readUInt16LE(cursor + 32);
    const localHeaderOffset = zipBuf.readUInt32LE(cursor + 42);
    const nameStart = cursor + 46;
    const nameEnd = nameStart + fileNameLen;
    if (nameEnd > zipBuf.length) {
      throw new Error('Invalid ZIP/AAB archive: truncated entry file name');
    }
    entries.push({
      name: zipBuf.toString('utf8', nameStart, nameEnd),
      compressionMethod,
      compressedSize,
      localHeaderOffset,
    });
    cursor = nameEnd + extraLen + commentLen;
  }

  return entries;
}

/**
 * Lists all entry names inside a ZIP/AAB archive using pure Node.js (zero external binaries).
 */
export function listZipEntries(aabPath) {
  const zipBuf = fs.readFileSync(aabPath);
  return parseZipCentralDirectory(zipBuf).map((e) => e.name);
}

/**
 * Extracts a single entry from a ZIP/AAB archive as a `latin1` string for secret scanning.
 * Supports stored (method 0) and deflate (method 8) entries without shelling out to unzip/python3.
 */
export function dumpBundleForSecrets(aabPath, entryName) {
  const LFH_SIG = 0x04034b50;
  try {
    const zipBuf = fs.readFileSync(aabPath);
    const entry = parseZipCentralDirectory(zipBuf).find((e) => e.name === entryName);
    if (!entry) return null;
    const offset = entry.localHeaderOffset;
    if (offset + 30 > zipBuf.length || zipBuf.readUInt32LE(offset) !== LFH_SIG) {
      return null;
    }
    const localNameLen = zipBuf.readUInt16LE(offset + 26);
    const localExtraLen = zipBuf.readUInt16LE(offset + 28);
    const dataStart = offset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > zipBuf.length) return null;
    const slice = zipBuf.subarray(dataStart, dataEnd);
    if (entry.compressionMethod === 0) {
      return slice.toString('latin1');
    }
    if (entry.compressionMethod === 8) {
      return zlib.inflateRawSync(slice).toString('latin1');
    }
    return null;
  } catch {
    return null;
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

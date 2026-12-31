// Pure ESM supply-chain and dependency security policy engine (zero external dependencies).

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UNSAFE_SPECIFIER_PATTERNS = [
  { label: 'wildcard (*)', test: (spec) => spec === '*' || spec === '' },
  { label: 'floating tag (latest)', test: (spec) => /^latest$/i.test(spec) },
  { label: 'insecure http:// URL', test: (spec) => /^http:\/\//i.test(spec) },
  { label: 'git dependency', test: (spec) => /^(git(\+https?|\+ssh|\+file)?:|github:|gitlab:|bitbucket:)/i.test(spec) },
  { label: 'local file:/link: path', test: (spec) => /^(file:|link:|portal:)/i.test(spec) },
  { label: 'raw tarball URL', test: (spec) => /^https?:\/\/.+\.(tgz|tar\.gz)(\?.*)?$/i.test(spec) },
];

/**
 * Validate YYYY-MM-DD and ensure it represents a real calendar date.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidIsoDate(value) {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Returns true iff expiresOn is a valid YYYY-MM-DD date on or after todayIso.
 * @param {unknown} expiresOn
 * @param {string} todayIso
 * @returns {boolean}
 */
export function isExceptionActive(expiresOn, todayIso) {
  if (!isValidIsoDate(expiresOn) || !isValidIsoDate(todayIso)) return false;
  return expiresOn >= todayIso;
}

/**
 * Parse [[IgnoredVulns]] entries from osv-scanner.toml.
 * Supports unquoted TOML local dates (2027-06-30) and quoted strings.
 * @param {string} tomlText
 * @returns {Array<{ id: string, ignoreUntil: string | null, reason: string }>}
 */
export function parseOsvToml(tomlText) {
  if (!tomlText) return [];
  const entries = [];
  let current = null;

  for (const rawLine of tomlText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    if (line === '[[IgnoredVulns]]') {
      if (current) entries.push(current);
      current = { id: '', ignoreUntil: null, reason: '' };
      continue;
    }

    if (line.startsWith('[')) {
      if (current) entries.push(current);
      current = null;
      continue;
    }

    if (!current) continue;

    const match = /^([A-Za-z0-9_]+)\s*=\s*(.+)$/.exec(line);
    if (!match) continue;
    const [, key, rawValue] = match;
    const stripped = stripTomlComment(rawValue).trim();
    const unquoted = unquoteTomlString(stripped);

    if (key === 'id') {
      current.id = unquoted;
    } else if (key === 'ignoreUntil') {
      current.ignoreUntil = unquoted || null;
    } else if (key === 'reason') {
      current.reason = unquoted;
    }
  }

  if (current) entries.push(current);
  return entries.filter((e) => e.id);
}

function stripTomlComment(value) {
  let quote = null;
  let escaped = false;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\' && quote === '"') {
        escaped = true;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '#') {
      return value.slice(0, i);
    }
  }
  return value;
}

function unquoteTomlString(value) {
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    return value.slice(1, -1);
  }
  return value;
}

/**
 * Extract unique locked package records from an npm lockfile v2/v3 JSON object.
 * @param {object} lockJson
 * @returns {Array<{ name: string, version: string, dev: boolean, resolved: string, integrity: string, license: string, deprecated: string, hasInstallScript: boolean, lockPath: string, link: boolean }>}
 */
export function extractLockfilePackages(lockJson) {
  const packages = lockJson && typeof lockJson.packages === 'object' ? lockJson.packages : {};
  const result = [];
  for (const [lockPath, meta] of Object.entries(packages)) {
    if (!lockPath || !meta || typeof meta !== 'object') continue;
    const parts = lockPath.split('node_modules/');
    const name = meta.name || parts[parts.length - 1];
    result.push({
      name,
      version: meta.version || '',
      dev: Boolean(meta.dev),
      resolved: meta.resolved || '',
      integrity: meta.integrity || '',
      license: typeof meta.license === 'string' ? meta.license.trim() : '',
      deprecated: typeof meta.deprecated === 'string' ? meta.deprecated : '',
      hasInstallScript: Boolean(meta.hasInstallScript),
      lockPath,
      link: Boolean(meta.link),
    });
  }
  return result;
}

/**
 * Deduplicate packages by name@version for API batch queries (preferring prod over dev if both exist).
 * @param {Array<{ name: string, version: string, dev: boolean }>} packages
 */
export function deduplicatePackages(packages) {
  const map = new Map();
  for (const pkg of packages) {
    if (!pkg.name || !pkg.version) continue;
    const key = `${pkg.name}@${pkg.version}`;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, { name: pkg.name, version: pkg.version, dev: pkg.dev });
    } else if (existing.dev && !pkg.dev) {
      existing.dev = false;
    }
  }
  return [...map.values()];
}

/**
 * Split a top-level SPDX expression on `OR` outside parentheses.
 * @param {string} expr
 * @returns {string[]}
 */
function splitTopLevelOr(expr) {
  let trimmed = expr.trim();
  while (trimmed.startsWith('(') && trimmed.endsWith(')') && isBalancedOuterParens(trimmed)) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  const branches = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (depth === 0 && /^\s+OR\s+/i.test(trimmed.slice(i))) {
      const m = /^\s+OR\s+/i.exec(trimmed.slice(i));
      branches.push(trimmed.slice(start, i).trim());
      i += m[0].length - 1;
      start = i + 1;
    }
  }
  branches.push(trimmed.slice(start).trim());
  return branches.filter(Boolean);
}

function isBalancedOuterParens(str) {
  let depth = 0;
  for (let i = 0; i < str.length; i += 1) {
    if (str[i] === '(') depth += 1;
    else if (str[i] === ')') depth -= 1;
    if (depth === 0 && i < str.length - 1) return false;
  }
  return depth === 0;
}

/**
 * Returns true if the given SPDX license expression is exclusively disallowed
 * (every top-level OR branch references a disallowed license family prefix).
 * @param {string} licenseExpr
 * @param {string[]} disallowedPrefixes
 * @returns {boolean}
 */
export function isLicenseDisallowed(licenseExpr, disallowedPrefixes) {
  if (!licenseExpr || !Array.isArray(disallowedPrefixes) || disallowedPrefixes.length === 0) {
    return false;
  }
  const branches = splitTopLevelOr(licenseExpr);
  if (branches.length === 0) return false;

  const branchDisallowed = (branch) => {
    const tokens = branch.toUpperCase().replace(/[()]/g, ' ').split(/[\s+/]+/).filter(Boolean);
    return disallowedPrefixes.some((prefix) => {
      const upper = prefix.toUpperCase();
      return tokens.some((tok) => tok === upper || tok.startsWith(`${upper}-`) || tok.startsWith(`${upper}V`));
    });
  };

  return branches.every(branchDisallowed);
}

/**
 * Evaluate package.json, package-lock.json, and optional installed lifecycle scripts
 * against security-policy.json.
 * @param {object} pkgJson
 * @param {object} lockJson
 * @param {object} policy
 * @param {{ nodeModulesScripts?: Array<{ name: string, version: string, lockPath: string, dev: boolean, hooks: Record<string, string> }>, todayIso?: string }} [options]
 */
export function evaluateLockfilePolicy(pkgJson, lockJson, policy, options = {}) {
  const todayIso = options.todayIso || new Date().toISOString().slice(0, 10);
  const nodeModulesScripts = options.nodeModulesScripts || [];
  const errors = [];
  const warnings = [];
  const allowedRegistries = Array.isArray(policy.allowedRegistries) ? policy.allowedRegistries : ['https://registry.npmjs.org/'];
  const requireSha512 = policy.requireSha512Integrity !== false;
  const allowInstallScripts = new Set(policy.allowInstallScripts || []);
  const allowedDeprecated = Array.isArray(policy.allowedDeprecated) ? policy.allowedDeprecated : [];
  const disallowedLicenses = Array.isArray(policy.disallowedLicenses) ? policy.disallowedLicenses : [];
  const allowedLicenseExceptions = new Set(policy.allowedLicenseExceptions || []);

  // 1. Direct dependency specifier hygiene in package.json
  const sections = ['dependencies', 'devDependencies', 'optionalDependencies'];
  let directCount = 0;
  for (const section of sections) {
    const deps = pkgJson?.[section];
    if (!deps || typeof deps !== 'object') continue;
    for (const [name, rawSpec] of Object.entries(deps)) {
      directCount += 1;
      const spec = String(rawSpec).trim();
      for (const rule of UNSAFE_SPECIFIER_PATTERNS) {
        if (rule.test(spec)) {
          errors.push(`Direct dependency ${section}.${name} uses unsafe specifier "${spec}" (${rule.label}).`);
          break;
        }
      }
    }
  }

  // 2. Lockfile packages: registry, integrity, install scripts, deprecated, licenses
  const locked = extractLockfilePackages(lockJson);
  const seenInstallScriptKeys = new Set();
  const seenDeprecatedKeys = new Set();
  let deprecatedAllowedCount = 0;
  let deprecatedBlockedCount = 0;
  let licenseIssueCount = 0;
  let registryIssueCount = 0;
  let integrityIssueCount = 0;

  for (const pkg of locked) {
    // Disallow symlink/workspace link entries in lockfile
    if (pkg.link) {
      registryIssueCount += 1;
      errors.push(`Disallowed link package entry in lockfile: ${pkg.name}@${pkg.version} (${pkg.lockPath}).`);
      continue;
    }

    // Registry allowlist (missing resolved URL is also disallowed for non-link entries)
    if (!pkg.resolved) {
      registryIssueCount += 1;
      errors.push(`Missing resolved registry URL for ${pkg.name}@${pkg.version} (${pkg.lockPath}).`);
    } else if (!allowedRegistries.some((prefix) => pkg.resolved.startsWith(prefix))) {
      registryIssueCount += 1;
      errors.push(`Disallowed registry URL for ${pkg.name}@${pkg.version}: ${pkg.resolved}`);
    }

    // Integrity check
    if (requireSha512) {
      if (!pkg.integrity || !pkg.integrity.startsWith('sha512-')) {
        integrityIssueCount += 1;
        errors.push(`Missing or non-sha512 integrity hash for ${pkg.name}@${pkg.version} (${pkg.lockPath}).`);
      }
    }

    // Install lifecycle scripts from lockfile metadata
    if (pkg.hasInstallScript && !allowInstallScripts.has(pkg.name)) {
      const key = `${pkg.name}@${pkg.version}`;
      if (!seenInstallScriptKeys.has(key)) {
        seenInstallScriptKeys.add(key);
        errors.push(`Unexpected install script in lockfile for ${key} (${pkg.dev ? 'dev' : 'prod'}).`);
      }
    }

    // Deprecated / EOL package gate
    if (pkg.deprecated) {
      const key = `${pkg.name}@${pkg.version}`;
      if (!seenDeprecatedKeys.has(key)) {
        seenDeprecatedKeys.add(key);
        const match = allowedDeprecated.find((ex) => ex && ex.name === pkg.name);
        if (!match) {
          deprecatedBlockedCount += 1;
          errors.push(`Deprecated package ${key} (${pkg.dev ? 'dev' : 'prod'}): ${pkg.deprecated}`);
        } else if (match.devOnly && !pkg.dev) {
          deprecatedBlockedCount += 1;
          errors.push(`Deprecated package ${key} is allowlisted as devOnly, but resolved as a production dependency.`);
        } else if (!isExceptionActive(match.expiresOn, todayIso)) {
          deprecatedBlockedCount += 1;
          errors.push(`Deprecated package exception for ${key} expired on ${match.expiresOn || 'invalid date'} (today: ${todayIso}).`);
        } else {
          deprecatedAllowedCount += 1;
          warnings.push(`Allowed deprecated ${pkg.dev ? 'dev' : 'prod'} dependency ${key} (expires ${match.expiresOn}): ${match.reason}`);
        }
      }
    }

    // License compliance
    if (!allowedLicenseExceptions.has(pkg.name)) {
      if (!pkg.license) {
        licenseIssueCount += 1;
        errors.push(`Missing SPDX license field for ${pkg.name}@${pkg.version} (${pkg.lockPath}).`);
      } else if (isLicenseDisallowed(pkg.license, disallowedLicenses)) {
        licenseIssueCount += 1;
        errors.push(`Disallowed license "${pkg.license}" for ${pkg.name}@${pkg.version} (${pkg.lockPath}).`);
      }
    }
  }

  // 3. Installed node_modules lifecycle scripts (preinstall / install / postinstall)
  for (const entry of nodeModulesScripts) {
    if (allowInstallScripts.has(entry.name)) continue;
    const hooks = Object.keys(entry.hooks || {});
    if (hooks.length === 0) continue;
    const key = `${entry.name}@${entry.version}`;
    if (!seenInstallScriptKeys.has(key)) {
      seenInstallScriptKeys.add(key);
      errors.push(`Unexpected install lifecycle script (${hooks.join(', ')}) in node_modules for ${key} (${entry.dev ? 'dev' : 'prod'}).`);
    }
  }

  return {
    errors,
    warnings,
    stats: {
      directDependencies: directCount,
      lockedPackages: locked.length,
      installScriptViolations: seenInstallScriptKeys.size,
      deprecatedAllowed: deprecatedAllowedCount,
      deprecatedBlocked: deprecatedBlockedCount,
      licenseIssues: licenseIssueCount,
      registryIssues: registryIssueCount,
      integrityIssues: integrityIssueCount,
    },
  };
}

/**
 * Evaluate Dockerfile for supply-chain hygiene (`npm ci --ignore-scripts`, exact-pinned global npm upgrades, and non-EOL base images).
 * @param {string} dockerfileText
 * @param {object} policy
 * @returns {{ errors: string[], warnings: string[] }}
 */
export function evaluateDockerfilePolicy(dockerfileText, policy = {}) {
  const errors = [];
  const warnings = [];
  const eolPatterns = Array.isArray(policy.eolDockerBasePatterns) ? policy.eolDockerBasePatterns : [];

  const lines = dockerfileText.split(/\r?\n/);
  for (let idx = 0; idx < lines.length; idx += 1) {
    const trimmed = lines[idx].trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    if (/^FROM\s+/i.test(trimmed)) {
      const imageRef = trimmed.split(/\s+/)[1] || '';
      for (const pattern of eolPatterns) {
        if (imageRef.includes(pattern)) {
          errors.push(`Dockerfile line ${idx + 1} uses EOL base image "${imageRef}" (matched "${pattern}").`);
        }
      }
    }

    if (/^RUN\b/i.test(trimmed) && /\bnpm\s+ci\b/i.test(trimmed) && !/--ignore-scripts\b/.test(trimmed)) {
      errors.push(`Dockerfile line ${idx + 1} runs "npm ci" without "--ignore-scripts".`);
    }

    const globalNpmMatch = /^RUN\b.*\bnpm\s+(?:install|i)\s+(?:-g|--global)\s+(npm(?:@[^\s&;|]+)?)(?=$|\s|[&;|])/i.exec(trimmed);
    if (globalNpmMatch) {
      const pkgSpec = globalNpmMatch[1];
      if (!/^npm@\d+\.\d+\.\d+$/.test(pkgSpec)) {
        errors.push(`Dockerfile line ${idx + 1} installs global "${pkgSpec}" without an exact semver pin (expected npm@X.Y.Z).`);
      }
      for (const flag of ['--ignore-scripts', '--no-audit', '--no-fund']) {
        if (!new RegExp(`${flag}\\b`).test(trimmed)) {
          errors.push(`Dockerfile line ${idx + 1} runs global "npm install -g ${pkgSpec}" without "${flag}".`);
        }
      }
    }
  }

  return { errors, warnings };
}

/**
 * Evaluate OSV findings against osv-scanner.toml [[IgnoredVulns]] entries.
 * OpenSSF Malicious Packages (`MAL-*`) advisories are NEVER ignorable.
 * @param {Array<{ name: string, version: string, dev: boolean, vulnIds: string[] }>} osvItems
 * @param {Array<{ id: string, ignoreUntil: string | null, reason: string }>} ignoredVulns
 * @param {string} todayIso
 */
export function evaluateOsvFindings(osvItems, ignoredVulns = [], todayIso = new Date().toISOString().slice(0, 10)) {
  const ignoreMap = new Map();
  for (const entry of ignoredVulns) {
    if (entry && entry.id) ignoreMap.set(entry.id, entry);
  }

  const active = [];
  const malware = [];
  const ignored = [];
  const expiredIgnores = [];

  for (const item of osvItems) {
    for (const vulnId of item.vulnIds || []) {
      const isMalware = vulnId.startsWith('MAL-');
      if (isMalware) {
        malware.push({ ...item, vulnId });
        continue;
      }
      const rule = ignoreMap.get(vulnId);
      if (!rule) {
        active.push({ ...item, vulnId });
      } else if (rule.ignoreUntil && !isExceptionActive(rule.ignoreUntil, todayIso)) {
        expiredIgnores.push({ ...item, vulnId, ignoreUntil: rule.ignoreUntil, reason: rule.reason });
      } else {
        ignored.push({ ...item, vulnId, ignoreUntil: rule.ignoreUntil, reason: rule.reason });
      }
    }
  }

  return { active, malware, ignored, expiredIgnores };
}

/**
 * Query https://api.osv.dev/v1/querybatch for locked npm packages, then fetch
 * concise details for matched vulnerability / malware IDs.
 * @param {Array<{ name: string, version: string, dev: boolean }>} packages
 * @param {typeof fetch} [fetchImpl]
 */
export async function queryOsvBatch(packages, fetchImpl = fetch) {
  const deduped = deduplicatePackages(packages);
  const findings = [];
  const chunkSize = 500;

  for (let i = 0; i < deduped.length; i += chunkSize) {
    const chunk = deduped.slice(i, i + chunkSize);
    const res = await fetchImpl('https://api.osv.dev/v1/querybatch', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        queries: chunk.map((pkg) => ({
          version: pkg.version,
          package: { name: pkg.name, ecosystem: 'npm' },
        })),
      }),
    });
    if (!res.ok) {
      throw new Error(`OSV batch API returned HTTP ${res.status}`);
    }
    const data = await res.json();
    const results = Array.isArray(data?.results) ? data.results : [];
    for (let j = 0; j < results.length; j += 1) {
      const vulns = results[j]?.vulns;
      if (Array.isArray(vulns) && vulns.length > 0) {
        findings.push({
          ...chunk[j],
          vulnIds: vulns.map((v) => v.id).filter(Boolean),
        });
      }
    }
  }

  const uniqueIds = [...new Set(findings.flatMap((f) => f.vulnIds))];
  const details = {};
  for (const id of uniqueIds) {
    try {
      const res = await fetchImpl(`https://api.osv.dev/v1/vulns/${encodeURIComponent(id)}`);
      if (!res.ok) continue;
      const vuln = await res.json();
      const fixed = (vuln.affected || []).flatMap((a) =>
        (a.ranges || []).flatMap((r) =>
          (r.events || []).filter((e) => e.fixed).map((e) => `${a.package?.name}@${e.fixed}`)
        )
      );
      details[id] = {
        id,
        severity: vuln.database_specific?.severity || 'UNKNOWN',
        summary: vuln.summary || '',
        fixed: [...new Set(fixed)],
      };
    } catch {
      // Non-fatal metadata enrichment failure; ID itself is still reported.
    }
  }

  return { checkedCount: deduped.length, findings, details };
}

function assertSingleLine(name, value) {
  const trimmed = String(value || '').trim();
  if (!trimmed) {
    throw new Error(`renderCloudRunServiceYaml requires a non-empty ${name}.`);
  }
  if (/[\r\n]/.test(trimmed)) {
    throw new Error(`renderCloudRunServiceYaml ${name} must be a single line.`);
  }
  return trimmed;
}

function assertSafeRevisionName(name, value) {
  const trimmed = assertSingleLine(name, value);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(trimmed)) {
    throw new Error(`renderCloudRunServiceYaml invalid ${name}: "${trimmed}".`);
  }
  return trimmed;
}

function assertSafeTrafficTag(tag) {
  const trimmed = assertSingleLine('candidateTag', tag);
  if (!/^[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(trimmed)) {
    throw new Error(`renderCloudRunServiceYaml invalid candidateTag: "${trimmed}".`);
  }
  return trimmed;
}

function replaceYamlEnvValue(yamlText, envName, newValue) {
  const re = new RegExp(
    `^([ \\t]*-[ \\t]+name:[ \\t]+${envName}\\r?\\n(?:[ \\t]*#.*\\r?\\n)*[ \\t]+value:[ \\t]+).+$`,
    'm',
  );
  const matches = yamlText.match(new RegExp(re.source, 'gm')) || [];
  if (matches.length !== 1) {
    throw new Error(`Expected exactly 1 env entry for "${envName}" in deploy/service.yaml, found ${matches.length}.`);
  }
  return yamlText.replace(re, `$1${newValue}`);
}

function replaceYamlSecretKeyRefName(yamlText, envName, secretName) {
  const re = new RegExp(
    `^([ \\t]*-[ \\t]+name:[ \\t]+${envName}\\r?\\n[ \\t]+valueFrom:\\r?\\n[ \\t]+secretKeyRef:\\r?\\n[ \\t]+name:[ \\t]+).+$`,
    'm',
  );
  const matches = yamlText.match(new RegExp(re.source, 'gm')) || [];
  if (matches.length !== 1) {
    throw new Error(`Expected exactly 1 secretKeyRef entry for "${envName}" in deploy/service.yaml, found ${matches.length}.`);
  }
  return yamlText.replace(re, `$1${secretName}`);
}

function normalizeHttpsOrigin(label, raw) {
  const trimmed = String(raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`buildCloudRunOriginConfig invalid ${label}: "${trimmed}".`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`buildCloudRunOriginConfig ${label} must use https:// (got "${trimmed}").`);
  }
  return parsed.origin;
}

/**
 * Build deduplicated ALLOWED_ORIGINS, ALLOWED_REDIRECT_URIS, and optional canonicalHost
 * values for Cloud Run. When customDomainUrl is set, *.run.app is excluded by default so
 * OAuth/CORS/rooms are bound exclusively to the custom domain unless includeCloudRunOrigin
 * is explicitly set to true.
 * @param {{ cloudRunUrl?: string, customDomainUrl?: string, additionalOrigins?: string[], includeCloudRunOrigin?: boolean }} options
 * @returns {{ primaryOrigin: string, origins: string[], allowedOrigins: string, allowedRedirectUris: string, canonicalHost: string }}
 */
export function buildCloudRunOriginConfig({
  cloudRunUrl = '',
  customDomainUrl = '',
  additionalOrigins = [],
  includeCloudRunOrigin = false,
} = {}) {
  const origins = [];
  const seen = new Set();
  const normalizedCustomOrigin = normalizeHttpsOrigin('customDomainUrl', customDomainUrl);
  const normalizedCloudRunOrigin = normalizeHttpsOrigin('cloudRunUrl', cloudRunUrl);
  const candidates = [
    ['customDomainUrl', normalizedCustomOrigin],
    ...(!normalizedCustomOrigin || includeCloudRunOrigin ? [['cloudRunUrl', normalizedCloudRunOrigin]] : []),
    ...(Array.isArray(additionalOrigins)
      ? additionalOrigins.map((value, idx) => [`additionalOrigins[${idx}]`, value])
      : []),
  ];

  for (const [label, raw] of candidates) {
    const origin = normalizeHttpsOrigin(label, raw);
    if (origin && !seen.has(origin)) {
      seen.add(origin);
      origins.push(origin);
    }
  }

  if (origins.length === 0) {
    throw new Error('buildCloudRunOriginConfig requires at least one valid https:// origin.');
  }

  const canonicalHost = normalizedCustomOrigin
    ? new URL(normalizedCustomOrigin).hostname.toLowerCase().replace(/^www\./, '')
    : '';
  const allowedOrigins = origins.join(',');
  const allowedRedirectUris = [
    ...origins.flatMap((origin) => [
      `${origin}/api/auth/callback/google`,
      `${origin}/api/auth/callback/apple`,
    ]),
    'sheepshead://auth/callback',
  ].join(',');

  return { primaryOrigin: origins[0], origins, allowedOrigins, allowedRedirectUris, canonicalHost };
}

/**
 * Render deploy/service.yaml with a concrete container image reference and optional
 * runtime config injected from CI secrets / local gitignored deploy env.
 * @param {string} serviceYamlText
 * @param {string | { image: string, serviceAccount?: string, projectId?: string, allowedOrigins?: string, allowedRedirectUris?: string, googleClientId?: string, sessionSecretName?: string, googleClientSecretName?: string, pinnedRevision?: string, candidateTag?: string }} imageOrConfig
 * @returns {string}
 */
export function renderCloudRunServiceYaml(serviceYamlText, imageOrConfig) {
  const cfg = typeof imageOrConfig === 'string' ? { image: imageOrConfig } : imageOrConfig || {};
  const trimmedImage = assertSingleLine('imageRef', cfg.image);
  const imageLineRe = /^([ \t]+image:[ \t]+).+$/gm;
  const matches = serviceYamlText.match(imageLineRe) || [];
  if (matches.length !== 1) {
    throw new Error(
      `Expected exactly 1 container image line in deploy/service.yaml, found ${matches.length}.`,
    );
  }
  let out = serviceYamlText.replace(imageLineRe, `$1${trimmedImage}`);

  if (cfg.serviceAccount !== undefined) {
    const sa = assertSingleLine('serviceAccount', cfg.serviceAccount);
    const saRe = /^([ \t]+serviceAccountName:[ \t]+).+$/gm;
    const saMatches = out.match(saRe) || [];
    if (saMatches.length !== 1) {
      throw new Error(`Expected exactly 1 serviceAccountName line in deploy/service.yaml, found ${saMatches.length}.`);
    }
    out = out.replace(saRe, `$1${sa}`);
  }
  if (cfg.allowedOrigins !== undefined) {
    out = replaceYamlEnvValue(out, 'ALLOWED_ORIGINS', assertSingleLine('allowedOrigins', cfg.allowedOrigins));
  }
  if (cfg.allowedRedirectUris !== undefined) {
    out = replaceYamlEnvValue(out, 'ALLOWED_REDIRECT_URIS', assertSingleLine('allowedRedirectUris', cfg.allowedRedirectUris));
  }
  if (cfg.canonicalHost !== undefined) {
    const cleanHost = String(cfg.canonicalHost || '').trim().toLowerCase();
    if (cleanHost && /[\r\n]/.test(cleanHost)) {
      throw new Error('renderCloudRunServiceYaml canonicalHost must be a single line.');
    }
    if (/^[ \t]*-[ \t]+name:[ \t]+CANONICAL_HOST\b/m.test(out)) {
      out = replaceYamlEnvValue(out, 'CANONICAL_HOST', cleanHost || "''");
    }
  }
  if (cfg.googleClientId !== undefined) {
    out = replaceYamlEnvValue(out, 'GOOGLE_CLIENT_ID', assertSingleLine('googleClientId', cfg.googleClientId));
  }
  if (cfg.projectId !== undefined) {
    const cleanProjectId = assertSingleLine('projectId', cfg.projectId);
    out = replaceYamlEnvValue(out, 'FIRESTORE_PROJECT_ID', cleanProjectId);
    if (/^[ \t]*-[ \t]+name:[ \t]+GOOGLE_CLOUD_PROJECT\b/m.test(out)) {
      out = replaceYamlEnvValue(out, 'GOOGLE_CLOUD_PROJECT', cleanProjectId);
    }
  }
  if (cfg.sessionSecretName !== undefined) {
    out = replaceYamlSecretKeyRefName(out, 'SESSION_SECRET', assertSingleLine('sessionSecretName', cfg.sessionSecretName));
  }
  if (cfg.googleClientSecretName !== undefined) {
    out = replaceYamlSecretKeyRefName(out, 'GOOGLE_CLIENT_SECRET', assertSingleLine('googleClientSecretName', cfg.googleClientSecretName));
  }
  if (cfg.candidateTag !== undefined && cfg.pinnedRevision !== undefined) {
    const pinnedRevision = assertSafeRevisionName('pinnedRevision', cfg.pinnedRevision);
    const candidateTag = assertSafeTrafficTag(cfg.candidateTag);
    const trafficBlockRe = /^([ \t]+traffic:\r?\n)[ \t]+-[ \t]+latestRevision:[ \t]+true\r?\n[ \t]+percent:[ \t]+100[ \t]*$/gm;
    const trafficMatches = out.match(trafficBlockRe) || [];
    if (trafficMatches.length !== 1) {
      throw new Error(`Expected exactly 1 default latestRevision traffic block in deploy/service.yaml, found ${trafficMatches.length}.`);
    }
    out = out.replace(
      trafficBlockRe,
      `$1    - revisionName: ${pinnedRevision}\n      percent: 100\n    - latestRevision: true\n      percent: 0\n      tag: ${candidateTag}`,
    );
  }
  return out;
}

/**
 * Selects the revision currently serving live production traffic from `gcloud run services describe --format=json`.
 * Ignores 0%-traffic tagged candidate revisions so a prior failed candidate is never treated as the rollback target.
 * @param {object | null | undefined} serviceJson
 * @returns {string}
 */
export function selectActiveLiveRevision(serviceJson) {
  const traffic = Array.isArray(serviceJson?.status?.traffic) ? serviceJson.status.traffic : [];
  let best = null;
  for (const entry of traffic) {
    const rev = typeof entry?.revisionName === 'string' ? entry.revisionName.trim() : '';
    const pct = Number(entry?.percent ?? 0);
    if (!rev || !Number.isFinite(pct) || pct <= 0) continue;
    if (!best || pct > best.pct) {
      best = { rev, pct };
    }
  }
  if (best) return best.rev;
  const fallback = serviceJson?.status?.latestReadyRevisionName;
  return typeof fallback === 'string' ? fallback.trim() : '';
}

/**
 * Extracts the revision name, direct HTTPS URL, and traffic percent for a named Cloud Run traffic tag.
 * @param {object | null | undefined} serviceJson
 * @param {string} tagName
 * @returns {{ revisionName: string, url: string, percent: number } | null}
 */
export function extractTrafficTagTarget(serviceJson, tagName) {
  const targetTag = String(tagName || '').trim();
  if (!targetTag) return null;
  const traffic = Array.isArray(serviceJson?.status?.traffic) ? serviceJson.status.traffic : [];
  const entry = traffic.find((item) => item && String(item.tag || '').trim() === targetTag);
  if (!entry) return null;
  return {
    revisionName: typeof entry.revisionName === 'string' ? entry.revisionName.trim() : '',
    url: typeof entry.url === 'string' ? entry.url.trim().replace(/\/+$/, '') : '',
    percent: Number.isFinite(Number(entry.percent)) ? Number(entry.percent) : 0,
  };
}

/**
 * Validate Checkmarx KICS standard Configuration as Code (`kics.config`).
 * @param {string} kicsConfigText
 * @returns {{ errors: string[], warnings: string[] }}
 */
export function evaluateKicsConfigPolicy(kicsConfigText) {
  const errors = [];
  const warnings = [];
  if (!kicsConfigText || !kicsConfigText.trim()) {
    return { errors: ['Missing or empty kics.config at repository root.'], warnings };
  }

  // Disallow disabling secrets scanning
  if (/^\s*disable-secrets\s*:\s*true\b/im.test(kicsConfigText)) {
    errors.push('kics.config must not set "disable-secrets: true".');
  }

  // Disallow silencing scan results or all exit codes
  const ignoreExitMatch = /^\s*ignore-on-exit\s*:\s*["']?([a-zA-Z]+)["']?/im.exec(kicsConfigText);
  if (ignoreExitMatch) {
    const val = ignoreExitMatch[1].toLowerCase();
    if (val === 'all' || val === 'results') {
      errors.push(`kics.config must not suppress findings with "ignore-on-exit: ${val}".`);
    }
  }

  // Verify fail-on includes critical and high (YAML list or inline array/CSV)
  const failOnValues = extractYamlListOrScalarValues(kicsConfigText, 'fail-on').map((v) => v.toLowerCase());
  for (const required of ['critical', 'high']) {
    if (!failOnValues.includes(required)) {
      errors.push(`kics.config "fail-on" must include "${required}".`);
    }
  }

  return { errors, warnings };
}

function extractYamlListOrScalarValues(yamlText, key) {
  const lines = yamlText.split(/\r?\n/);
  const keyRe = new RegExp(`^([ \\t]*)${key}\\s*:\\s*(.*)$`);
  for (let i = 0; i < lines.length; i += 1) {
    const m = keyRe.exec(lines[i]);
    if (!m) continue;
    const baseIndent = m[1].length;
    const inlineVal = m[2].replace(/\s+#.*$/, '').trim();
    if (inlineVal) {
      if (inlineVal.startsWith('[') && inlineVal.endsWith(']')) {
        return inlineVal
          .slice(1, -1)
          .split(',')
          .map((s) => s.trim().replace(/^["']|["']$/g, ''))
          .filter(Boolean);
      }
      return inlineVal
        .split(',')
        .map((s) => s.trim().replace(/^["']|["']$/g, ''))
        .filter(Boolean);
    }
    const items = [];
    for (let j = i + 1; j < lines.length; j += 1) {
      const line = lines[j];
      const stripped = line.trim();
      if (!stripped || stripped.startsWith('#')) continue;
      const indent = line.match(/^[ \t]*/)[0].length;
      const itemMatch = /^\s*-\s+(.+)$/.exec(line);
      if (itemMatch && indent >= baseIndent) {
        items.push(itemMatch[1].replace(/\s+#.*$/, '').trim().replace(/^["']|["']$/g, ''));
      } else {
        break;
      }
    }
    return items;
  }
  return [];
}

/**
 * Validate declarative Cloud Run Knative service YAML (`deploy/service.yaml`).
 * @param {string} serviceYamlText
 * @returns {{ errors: string[], warnings: string[] }}
 */
export function evaluateCloudRunServicePolicy(serviceYamlText) {
  const errors = [];
  const warnings = [];
  if (!serviceYamlText || !serviceYamlText.trim()) {
    return { errors: ['Missing or empty deploy/service.yaml.'], warnings };
  }

  if (!/^\s*apiVersion:\s*serving\.knative\.dev\/v1\s*$/m.test(serviceYamlText)) {
    errors.push('deploy/service.yaml must declare "apiVersion: serving.knative.dev/v1".');
  }
  if (!/^\s*kind:\s*Service\s*$/m.test(serviceYamlText)) {
    errors.push('deploy/service.yaml must declare "kind: Service".');
  }
  if (!/^\s*serviceAccountName:\s*\S+/m.test(serviceYamlText)) {
    errors.push('deploy/service.yaml must set a least-privilege "serviceAccountName".');
  }
  if (!/^\s*timeoutSeconds:\s*\d+/m.test(serviceYamlText)) {
    errors.push('deploy/service.yaml must specify "timeoutSeconds".');
  }
  if (!/^\s*resources:\s*$/m.test(serviceYamlText) || !/^\s*limits:\s*$/m.test(serviceYamlText)) {
    errors.push('deploy/service.yaml must declare container "resources.limits".');
  }

  const imageMatch = /^\s*(?:-\s+)?image:\s*(\S+)/m.exec(serviceYamlText);
  if (!imageMatch) {
    errors.push('deploy/service.yaml must declare a container "image:".');
  } else if (/:latest\b/i.test(imageMatch[1])) {
    errors.push(`deploy/service.yaml must not use a mutable ":latest" image tag (${imageMatch[1]}).`);
  }

  // Ensure secrets are mounted only via secretKeyRef, never plaintext `value:`.
  for (const secretEnv of ['SESSION_SECRET', 'GOOGLE_CLIENT_SECRET']) {
    const envBlockRe = new RegExp(
      `^[ \\t]*-[ \\t]+name:[ \\t]+${secretEnv}\\s*\\r?\\n((?:^[ \\t]+(?!-[ \\t]+name:).*\\r?\\n?)*)`,
      'm',
    );
    const match = envBlockRe.exec(serviceYamlText);
    if (!match) {
      errors.push(`deploy/service.yaml must mount "${secretEnv}" via Secret Manager secretKeyRef.`);
      continue;
    }
    const block = match[1];
    if (/^\s*value:/m.test(block)) {
      errors.push(`deploy/service.yaml must not specify plaintext "value:" for secret "${secretEnv}".`);
    }
    if (!/^\s*secretKeyRef:/m.test(block)) {
      errors.push(`deploy/service.yaml must mount "${secretEnv}" using "valueFrom.secretKeyRef".`);
    }
  }

  return { errors, warnings };
}

/**
 * Validate that every third-party GitHub Action `uses:` entry across workflow and
 * local composite action files is pinned to a full 40-character lowercase hex commit SHA.
 * @param {Array<{ file: string, content: string }>} workflowFiles
 * @returns {{ errors: string[], warnings: string[] }}
 */
export function evaluateWorkflowPinningPolicy(workflowFiles) {
  const errors = [];
  const warnings = [];
  const shaPinRe = /@[0-9a-f]{40}$/;

  for (const wf of workflowFiles || []) {
    const lines = String(wf.content || '').split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const m = /^\s*(?:-\s*)?uses:\s*([^\s#]+)/.exec(lines[i]);
      if (!m) continue;
      const target = m[1].replace(/^["']|["']$/g, '');
      if (target.startsWith('./')) continue;
      if (!shaPinRe.test(target)) {
        errors.push(`${wf.file}:${i + 1} uses unpinned action "${target}" (must pin a 40-char commit SHA).`);
      }
    }
  }

  return { errors, warnings };
}

/**
 * Validate CI workflow & composite action npm toolchain hygiene and exact version/flag
 * parity with `Dockerfile`.
 * @param {Array<{ file: string, content: string }>} workflowFiles
 * @param {string} [dockerfileText]
 * @returns {{ errors: string[], warnings: string[] }}
 */
export function evaluateWorkflowToolchainPolicy(workflowFiles, dockerfileText = '') {
  const errors = [];
  const warnings = [];

  let dockerPinnedNpm = '';
  for (const rawLine of String(dockerfileText || '').split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const m = /^RUN\b.*\bnpm\s+(?:install|i)\s+(?:-g|--global)\s+(npm@\d+\.\d+\.\d+)(?=$|\s|[&;|])/i.exec(trimmed);
    if (m) {
      dockerPinnedNpm = m[1].toLowerCase();
      break;
    }
  }

  const globalNpmRe = /\bnpm\s+(?:install|i)\s+(?:-g|--global)\s+(npm(?:@[^\s&;|]+)?)(?=$|\s|[&;|])/i;
  let sawNpmCi = false;
  let sawMatchingGlobalPin = false;

  for (const wf of workflowFiles || []) {
    const lines = String(wf.content || '').split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const trimmed = lines[i].trim();
      if (!trimmed || trimmed.startsWith('#')) continue;

      if (/\bnpm\s+ci\b/i.test(trimmed)) {
        sawNpmCi = true;
        if (!/--ignore-scripts\b/.test(trimmed)) {
          errors.push(`${wf.file}:${i + 1} runs "npm ci" without "--ignore-scripts".`);
        }
      }

      const globalMatch = globalNpmRe.exec(trimmed);
      if (globalMatch) {
        const pkgSpec = globalMatch[1];
        const lowerSpec = pkgSpec.toLowerCase();
        if (!/^npm@\d+\.\d+\.\d+$/.test(lowerSpec)) {
          errors.push(`${wf.file}:${i + 1} installs global "${pkgSpec}" without an exact semver pin (expected npm@X.Y.Z).`);
        } else if (dockerPinnedNpm && lowerSpec !== dockerPinnedNpm) {
          errors.push(`${wf.file}:${i + 1} installs "${pkgSpec}", drifting from Dockerfile pinned "${dockerPinnedNpm}".`);
        } else if (dockerPinnedNpm && lowerSpec === dockerPinnedNpm) {
          sawMatchingGlobalPin = true;
        }
        for (const flag of ['--ignore-scripts', '--no-audit', '--no-fund']) {
          if (!new RegExp(`${flag}\\b`).test(trimmed)) {
            errors.push(`${wf.file}:${i + 1} runs global "npm install -g ${pkgSpec}" without "${flag}".`);
          }
        }
      }
    }
  }

  if (dockerPinnedNpm && sawNpmCi && !sawMatchingGlobalPin) {
    errors.push(`Workflows run "npm ci" without any global "${dockerPinnedNpm}" upgrade step matching Dockerfile.`);
  }

  return { errors, warnings };
}

const SARIF_LEVEL_ORDER = {
  error: 3,
  warning: 2,
  note: 1,
  none: 0,
};

const ZAP_RISK_LABELS = {
  3: 'High',
  2: 'Medium',
  1: 'Low',
  0: 'Informational',
};

/**
 * Evaluate a parsed SARIF 2.1.0 report JSON across all runs.
 * @param {object} sarifJson
 * @param {{ failLevel?: 'error' | 'warning' | 'note' }} [options]
 */
export function evaluateSarifReport(sarifJson, options = {}) {
  const failLevel = String(options.failLevel || 'error').toLowerCase();
  const failRank = SARIF_LEVEL_ORDER[failLevel] ?? SARIF_LEVEL_ORDER.error;
  const counts = { error: 0, warning: 0, note: 0, none: 0, total: 0 };
  const findings = [];
  const failing = [];

  const runs = Array.isArray(sarifJson?.runs) ? sarifJson.runs : [];
  for (const run of runs) {
    const toolName = run?.tool?.driver?.name || 'SARIF';
    const ruleLevels = new Map();
    const ruleNames = new Map();
    for (const rule of run?.tool?.driver?.rules || []) {
      if (!rule?.id) continue;
      if (rule.defaultConfiguration?.level) {
        ruleLevels.set(rule.id, String(rule.defaultConfiguration.level).toLowerCase());
      }
      if (rule.shortDescription?.text || rule.name) {
        ruleNames.set(rule.id, rule.shortDescription?.text || rule.name);
      }
    }

    for (const result of run?.results || []) {
      const ruleId = result?.ruleId || 'unknown';
      const rawLevel = String(result?.level || ruleLevels.get(ruleId) || 'warning').toLowerCase();
      const level = rawLevel in counts ? rawLevel : 'warning';
      counts[level] += 1;
      counts.total += 1;

      const loc = result?.locations?.[0]?.physicalLocation;
      const uri = loc?.artifactLocation?.uri || '';
      const line = loc?.region?.startLine ?? null;
      const message = String(result?.message?.text || ruleNames.get(ruleId) || ruleId).trim();

      const entry = {
        tool: toolName,
        ruleId,
        level,
        message,
        uri,
        line,
      };
      findings.push(entry);
      if ((SARIF_LEVEL_ORDER[level] ?? 0) >= failRank) {
        failing.push(entry);
      }
    }
  }

  return {
    ok: failing.length === 0,
    failLevel,
    counts,
    findings,
    failing,
  };
}

function stripHtmlTags(raw) {
  let text = String(raw || '');
  let prev;
  do {
    prev = text;
    text = text.replace(/<[^>]*>/g, '');
  } while (text !== prev);
  return text.replace(/[<>]/g, '').trim();
}

/**
 * Evaluate an OWASP ZAP `traditional-json-plus` report against `security-policy.json`'s `dast` block.
 * High-risk alerts (riskcode >= 3) can NEVER be suppressed via `allowedAlerts`.
 * @param {object} reportJson
 * @param {object} [dastPolicy]
 * @param {{ todayIso?: string }} [options]
 */
export function evaluateZapReport(reportJson, dastPolicy = {}, options = {}) {
  const todayIso = options.todayIso || new Date().toISOString().slice(0, 10);
  const failOnRisk = Number.isInteger(dastPolicy?.failOnRisk) ? dastPolicy.failOnRisk : 2;
  const allowedAlerts = Array.isArray(dastPolicy?.allowedAlerts) ? dastPolicy.allowedAlerts : [];

  const counts = { high: 0, medium: 0, low: 0, info: 0, total: 0 };
  const failing = [];
  const allowed = [];
  const expiredAllowed = [];
  const advisory = [];

  const sites = Array.isArray(reportJson?.site) ? reportJson.site : [];
  for (const site of sites) {
    const siteName = site?.['@name'] || site?.name || '';
    for (const alert of site?.alerts || []) {
      const pluginId = String(alert?.pluginid ?? alert?.pluginId ?? '');
      const alertRef = String(alert?.alertRef ?? pluginId);
      const name = String(alert?.name || alert?.alert || pluginId || 'Unnamed alert');
      const riskCode = Number.parseInt(String(alert?.riskcode ?? '0'), 10);
      const safeRisk = Number.isFinite(riskCode) ? riskCode : 0;
      const riskLabel = ZAP_RISK_LABELS[safeRisk] || 'Informational';
      const instances = Array.isArray(alert?.instances) ? alert.instances : [];
      const count = Number.parseInt(String(alert?.count ?? instances.length), 10) || instances.length;
      const sampleUri = instances[0]?.uri || siteName || '';

      counts.total += 1;
      if (safeRisk >= 3) counts.high += 1;
      else if (safeRisk === 2) counts.medium += 1;
      else if (safeRisk === 1) counts.low += 1;
      else counts.info += 1;

      const entry = {
        pluginId,
        alertRef,
        name,
        riskCode: safeRisk,
        riskLabel,
        count,
        sampleUri,
        cweId: String(alert?.cweid ?? ''),
        solution: stripHtmlTags(alert?.solution),
      };

      if (safeRisk < failOnRisk) {
        advisory.push(entry);
        continue;
      }

      // High-risk alerts (riskCode >= 3) can NEVER be suppressed via config.
      if (safeRisk >= 3) {
        failing.push(entry);
        continue;
      }

      const match = allowedAlerts.find(
        (ex) =>
          ex &&
          String(ex.pluginId) === pluginId &&
          (!ex.alertRef || String(ex.alertRef) === alertRef),
      );
      if (!match) {
        failing.push(entry);
        continue;
      }

      const maxRisk = Number.isInteger(match.maxRisk) ? Math.min(2, match.maxRisk) : 2;
      if (safeRisk > maxRisk) {
        failing.push(entry);
      } else if (!isExceptionActive(match.expiresOn, todayIso)) {
        expiredAllowed.push({ ...entry, expiresOn: match.expiresOn || 'invalid', reason: match.reason || '' });
      } else {
        allowed.push({ ...entry, expiresOn: match.expiresOn, reason: match.reason || '' });
      }
    }
  }

  return {
    ok: failing.length === 0 && expiredAllowed.length === 0,
    failOnRisk,
    counts,
    failing,
    allowed,
    expiredAllowed,
    advisory,
  };
}

/**
 * Map an HTTP URL found by OWASP ZAP to a repository-relative source path so
 * GitHub Code Scanning (which requires file-scheme relative URIs) accepts the SARIF upload.
 * @param {string} rawUri
 * @returns {string}
 */
export function mapZapUriToRepoPath(rawUri) {
  const text = String(rawUri || '').trim();
  if (!/^https?:\/\//i.test(text)) return text || 'deploy/security-headers.conf';
  try {
    const pathname = new URL(text).pathname;
    if (pathname.startsWith('/api/') || pathname === '/health' || pathname === '/healthz') {
      return 'server/authServer.mjs';
    }
    if (pathname.startsWith('/_expo/') || pathname.startsWith('/assets/')) {
      return 'public/index.html';
    }
    if (pathname === '/.well-known/assetlinks.json' || pathname === '/manifest.json') {
      return `public${pathname}`;
    }
    return 'deploy/security-headers.conf';
  } catch {
    return 'deploy/security-headers.conf';
  }
}

/**
 * Rewrite http(s) artifact URIs inside a ZAP SARIF 2.1.0 report to repository-relative paths
 * while preserving the original target URL in the finding message.
 * @param {object} sarifJson
 * @returns {object}
 */
export function normalizeZapSarifForGitHub(sarifJson) {
  const cloned = structuredClone(sarifJson || {});
  for (const run of cloned.runs || []) {
    for (const result of run.results || []) {
      const targetUrls = new Set();
      for (const loc of result.locations || []) {
        const artifactLoc = loc?.physicalLocation?.artifactLocation;
        if (!artifactLoc || typeof artifactLoc.uri !== 'string') continue;
        if (/^https?:\/\//i.test(artifactLoc.uri)) {
          targetUrls.add(artifactLoc.uri);
          artifactLoc.uri = mapZapUriToRepoPath(artifactLoc.uri);
          delete artifactLoc.uriBaseId;
        }
      }
      if (targetUrls.size > 0 && result.message && typeof result.message.text === 'string') {
        const sample = [...targetUrls].slice(0, 3).join(', ');
        if (!result.message.text.includes(sample)) {
          result.message.text = `${result.message.text} (target: ${sample})`;
        }
      }
    }
  }
  return cloned;
}

/**
 * Validate SAST (CodeQL) and DAST (OWASP ZAP + OpenAPI) configuration files offline.
 * @param {{ codeqlConfigText?: string, zapPlanText?: string, openApiText?: string }} configs
 * @returns {{ errors: string[], warnings: string[] }}
 */
export function evaluateSastDastConfigPolicy(configs = {}) {
  const errors = [];
  const warnings = [];
  const codeqlConfigText = String(configs.codeqlConfigText || '');
  const zapPlanText = String(configs.zapPlanText || '');
  const openApiText = String(configs.openApiText || '');

  if (!codeqlConfigText.trim()) {
    errors.push('Missing or empty .github/codeql/codeql-config.yml.');
  } else if (!/\bsecurity-extended\b/.test(codeqlConfigText)) {
    errors.push('.github/codeql/codeql-config.yml must enable the "security-extended" query suite.');
  }

  if (!zapPlanText.trim()) {
    errors.push('Missing or empty security/zap-plan.yaml.');
  } else {
    for (const requiredJob of ['openapi', 'passiveScan-wait', 'activeScan']) {
      if (!new RegExp(`type:\\s*["']?${requiredJob}["']?\\b`).test(zapPlanText)) {
        errors.push(`security/zap-plan.yaml must include a "${requiredJob}" job.`);
      }
    }
    if (/^\s*user:\s*["']?["']?\s*$/m.test(zapPlanText)) {
      errors.push('security/zap-plan.yaml must omit empty "user:" parameters.');
    }
    if (!/template:\s*["']?sarif-json["']?/.test(zapPlanText)) {
      errors.push('security/zap-plan.yaml must emit a "sarif-json" report.');
    }
    if (!/template:\s*["']?traditional-json-plus["']?/.test(zapPlanText)) {
      errors.push('security/zap-plan.yaml must emit a "traditional-json-plus" report.');
    }
  }

  if (!openApiText.trim()) {
    errors.push('Missing or empty security/openapi.yaml.');
  } else {
    if (!/^openapi:\s*3\./m.test(openApiText)) {
      errors.push('security/openapi.yaml must declare OpenAPI 3.x.');
    }
    for (const requiredPath of ['/api/v1/health:', '/api/v1/auth/me:', '/api/v1/rooms:']) {
      if (!openApiText.includes(requiredPath)) {
        errors.push(`security/openapi.yaml must document "${requiredPath.slice(0, -1)}".`);
      }
    }
  }

  return { errors, warnings };
}

/**
 * Extract the positive integer version number from a GCP Secret Manager version
 * resource name (e.g. `projects/123/secrets/foo/versions/7` -> `7`) or numeric string.
 * @param {unknown} versionName
 * @returns {number | null}
 */
export function parseSecretVersionNumber(versionName) {
  if (typeof versionName === 'number') {
    return Number.isInteger(versionName) && versionName > 0 ? versionName : null;
  }
  if (typeof versionName !== 'string') return null;
  const trimmed = versionName.trim();
  if (!trimmed) return null;
  const match = /(?:^|\/versions\/)([1-9]\d*)$/.exec(trimmed);
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Plan Secret Manager version retention and pruning during automated rotation.
 * Keeps `newVersionNumber` (current) plus up to `keepPreviousCount` most recent
 * enabled older versions (default 1, for zero-downtime dual-secret overlap and rollback),
 * and returns all older ENABLED version numbers to disable.
 *
 * @param {Array<{ name?: string, state?: string }>} versions
 * @param {number | string | null | undefined} newVersionNumber
 * @param {number} [keepPreviousCount=1]
 * @returns {{ latestEnabledVersion: number | null, previousVersion: number | null, versionsToDisable: number[] }}
 */
export function planSecretRotationPruning(versions, newVersionNumber, keepPreviousCount = 1) {
  const targetNew =
    newVersionNumber !== null && newVersionNumber !== undefined
      ? parseSecretVersionNumber(newVersionNumber)
      : null;
  const keepCount = Math.max(0, Math.floor(Number(keepPreviousCount) || 0));

  const enabledVersions = Array.from(
    new Set(
      (Array.isArray(versions) ? versions : [])
        .filter((v) => String(v?.state || '').toUpperCase() === 'ENABLED')
        .map((v) => parseSecretVersionNumber(v?.name))
        .filter((n) => n !== null),
    ),
  ).sort((a, b) => b - a);

  const latestEnabledVersion = enabledVersions[0] ?? null;
  const olderEnabled =
    targetNew !== null
      ? enabledVersions.filter((n) => n < targetNew)
      : enabledVersions;

  const previousVersion = olderEnabled[0] ?? null;
  const versionsToDisable =
    targetNew !== null
      ? olderEnabled.slice(keepCount)
      : enabledVersions.slice(keepCount + 1);

  return {
    latestEnabledVersion,
    previousVersion,
    versionsToDisable,
  };
}

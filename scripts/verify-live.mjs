import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function loadLocalDeployEnv() {
  const envPath = path.join(process.cwd(), '.env.deploy.local');
  if (!fs.existsSync(envPath)) return;
  const text = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim();
    if (key && !(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadLocalDeployEnv();

const rawArgs = process.argv.slice(2);
const runSmoke = rawArgs.includes('--smoke');
const waitReady = rawArgs.includes('--wait-ready');
const allowUnconfiguredOauth = rawArgs.includes('--allow-unconfigured-oauth');
const getArgValue = (prefix) => {
  const match = rawArgs.find((a) => a.startsWith(prefix));
  return match ? match.slice(prefix.length).trim() : '';
};
const expectBuild = getArgValue('--expect-build=');
const expectStorage = getArgValue('--expect-storage=');
const expectedOriginArg = getArgValue('--expected-origin=').replace(/\/+$/, '');
const parseMultiArg = (prefix) => [...new Set(
  rawArgs
    .filter((a) => a.startsWith(prefix))
    .flatMap((a) => a.slice(prefix.length).split(','))
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean),
)];
const extraOrigins = parseMultiArg('--extra-origin=');
const disallowedOrigins = parseMultiArg('--disallowed-origin=');
const redirectFromOrigins = parseMultiArg('--redirect-from=');
const positionalUrl = rawArgs.find((a) => !a.startsWith('--'));

const envCustomDomainUrl = (process.env.CUSTOM_DOMAIN_URL || '').trim().replace(/\/+$/, '');
const envCloudRunUrl = (process.env.CLOUD_RUN_URL || '').trim().replace(/\/+$/, '');
const baseUrl = (
  positionalUrl ||
  process.env.LIVE_BASE_URL ||
  envCustomDomainUrl ||
  envCloudRunUrl ||
  ''
).replace(/\/+$/, '');
const expectedOrigin = expectedOriginArg || baseUrl;
const isHttpsTarget = baseUrl.startsWith('https://');

if (!positionalUrl && !process.env.LIVE_BASE_URL && envCustomDomainUrl && envCloudRunUrl && envCustomDomainUrl !== envCloudRunUrl) {
  if (!redirectFromOrigins.includes(envCloudRunUrl)) redirectFromOrigins.push(envCloudRunUrl);
  if (!disallowedOrigins.includes(envCloudRunUrl)) disallowedOrigins.push(envCloudRunUrl);
}

if (!baseUrl) {
  console.error('[verify-live] Missing target URL. Pass a URL argument, set LIVE_BASE_URL/CLOUD_RUN_URL, or create .env.deploy.local.');
  process.exit(1);
}

const failures = [];

function assertCheck(name, condition, detail = '') {
  if (condition) {
    console.log(`  PASS  ${name}`);
  } else {
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
    failures.push(`${name}${detail ? ` (${detail})` : ''}`);
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchReadyWithRetry(url, shouldRetry) {
  const maxAttempts = shouldRetry ? 12 : 1;
  let lastResp = null;
  let lastJson = null;
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const resp = await fetch(`${url}/api/ready`, { signal: AbortSignal.timeout(10_000) });
      const json = await resp.json().catch(() => null);
      lastResp = resp;
      lastJson = json;
      const buildMatches = !expectBuild || json?.serverBuild === expectBuild;
      if (resp.status === 200 && json?.ok === true && json?.status === 'ready' && buildMatches) {
        return { resp, json, attempts: attempt };
      }
      if (!shouldRetry || attempt === maxAttempts) {
        return { resp, json, attempts: attempt };
      }
    } catch (err) {
      lastErr = err;
      if (!shouldRetry || attempt === maxAttempts) {
        throw err;
      }
    }
    await sleep(1_500);
  }
  if (lastErr && !lastResp) throw lastErr;
  return { resp: lastResp, json: lastJson, attempts: maxAttempts };
}

async function run() {
  console.log(`[verify-live] Checking ${baseUrl}`);
  if (expectBuild) console.log(`        Expecting build:   ${expectBuild}`);
  if (expectStorage) console.log(`        Expecting storage: ${expectStorage}`);
  if (expectedOrigin !== baseUrl) console.log(`        Expected origin:   ${expectedOrigin}`);

  // 1. Health check (accepts proxied Node JSON { ok: true } or legacy plain-text "ok")
  const health = await fetch(`${baseUrl}/health`);
  const healthText = (await health.text()).trim();
  let healthOk = healthText === 'ok';
  if (!healthOk) {
    try {
      const parsedHealth = JSON.parse(healthText);
      healthOk = parsedHealth?.ok === true;
    } catch {
      healthOk = false;
    }
  }
  assertCheck('GET /health -> 200 ok', health.status === 200 && healthOk, `${health.status} "${healthText}"`);

  // 1b. Deep readiness check (/api/ready + /api/v1/ready) — verifies engine, storage backend, auth config & build SHA
  const readyResult = await fetchReadyWithRetry(baseUrl, waitReady);
  const readyJson = readyResult.json;
  const authCheckOk = allowUnconfiguredOauth
    ? readyJson?.checks?.authConfig === 'ok' || readyJson?.checks?.authConfig === 'unconfigured'
    : readyJson?.checks?.authConfig === 'ok';
  const storageMatches = !expectStorage || readyJson?.storageBackend === expectStorage;
  const readyBuildMatches = !expectBuild || readyJson?.serverBuild === expectBuild;
  assertCheck(
    `GET /api/ready -> 200 ready${readyResult.attempts > 1 ? ` (attempt ${readyResult.attempts})` : ''}`,
    readyResult.resp?.status === 200 &&
      readyJson?.ok === true &&
      readyJson?.status === 'ready' &&
      readyJson?.checks?.engine === 'ok' &&
      readyJson?.checks?.storage === 'ok' &&
      authCheckOk &&
      storageMatches &&
      readyBuildMatches,
    `status=${readyResult.resp?.status} body=${JSON.stringify(readyJson)}`,
  );

  const readyV1 = await fetch(`${baseUrl}/api/v1/ready`);
  const readyV1Json = await readyV1.json().catch(() => null);
  assertCheck(
    'GET /api/v1/ready -> 200 ready',
    readyV1.status === 200 && readyV1Json?.ok === true && readyV1Json?.status === 'ready',
    `status=${readyV1.status} body=${JSON.stringify(readyV1Json)}`,
  );

  // 2. SPA HTML + security headers
  const home = await fetch(`${baseUrl}/`);
  const homeHtml = await home.text();
  assertCheck('GET / -> 200 HTML', home.status === 200 && homeHtml.includes('The Sheepshead Fold'), `status=${home.status}`);
  assertCheck('Security header CSP', Boolean(home.headers.get('content-security-policy')));
  assertCheck(
    "Security header CSP base-uri 'none'",
    (home.headers.get('content-security-policy') || '').includes("base-uri 'none'"),
    `csp=${home.headers.get('content-security-policy')}`,
  );
  if (isHttpsTarget) {
    assertCheck('Security header HSTS', Boolean(home.headers.get('strict-transport-security')));
    assertCheck(
      'GET /health includes HSTS',
      Boolean(health.headers.get('strict-transport-security')),
    );
  }
  assertCheck('Security header X-Frame-Options: DENY', home.headers.get('x-frame-options') === 'DENY');
  assertCheck('Security header X-Content-Type-Options: nosniff', home.headers.get('x-content-type-options') === 'nosniff');
  assertCheck('Security header COOP', Boolean(home.headers.get('cross-origin-opener-policy')));
  assertCheck('Security header CORP', Boolean(home.headers.get('cross-origin-resource-policy')));

  // 2b. Built web JS bundle assets (every script tag referenced by index.html)
  const scriptSrcMatches = [...homeHtml.matchAll(/<script[^>]+src="(\/_expo\/static\/[^"]+\.js)"/gi)].map((m) => m[1]);
  const uniqueScriptSrcs = [...new Set(scriptSrcMatches)];
  assertCheck('HTML references hashed /_expo/static/ JS bundle(s)', uniqueScriptSrcs.length > 0);
  for (const scriptSrc of uniqueScriptSrcs) {
    const bundleResp = await fetch(`${baseUrl}${scriptSrc}`);
    const bundleLen = (await bundleResp.arrayBuffer()).byteLength;
    const bundleType = bundleResp.headers.get('content-type') || '';
    const bundleCc = bundleResp.headers.get('cache-control') || '';
    assertCheck(
      `GET ${scriptSrc} -> 200 immutable JS`,
      bundleResp.status === 200 &&
        /javascript/i.test(bundleType) &&
        bundleLen > 0 &&
        bundleCc.includes('immutable'),
      `status=${bundleResp.status} type=${bundleType} bytes=${bundleLen} cc=${bundleCc}`,
    );
  }

  // 2c. Dotfile deny rule
  const dotfileResp = await fetch(`${baseUrl}/.env`);
  assertCheck('GET /.env -> 404 (dotfile blocked)', dotfileResp.status === 404, `status=${dotfileResp.status}`);

  // 3. SPA route fallbacks
  for (const route of ['/play', '/profile', '/auth/callback', '/multiplayer', '/join', '/room']) {
    const r = await fetch(`${baseUrl}${route}`);
    assertCheck(`GET ${route} -> 200`, r.status === 200, `status=${r.status}`);
  }

  // 4. Native Auth.js bridge fail-closed validation
  const nativeStartInvalid = await fetch(`${baseUrl}/api/auth/native-start?provider=invalid`);
  assertCheck(
    'GET /api/auth/native-start?provider=invalid -> 400',
    nativeStartInvalid.status === 400,
    `status=${nativeStartInvalid.status}`,
  );
  const nativeExchangeInvalid = await fetch(`${baseUrl}/api/auth/native-exchange`, {
    method: 'POST',
    headers: { 'X-Requested-With': 'SheepsheadFold', 'Content-Type': 'application/json' },
    body: JSON.stringify({ ticket: 'bad' }),
  });
  assertCheck(
    'POST /api/auth/native-exchange (invalid ticket) -> 400',
    nativeExchangeInvalid.status === 400,
    `status=${nativeExchangeInvalid.status}`,
  );

  // 5. Digital Asset Links & Manifest
  const PLACEHOLDER_ASSETLINKS_FP =
    '00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00';
  const requireRealAssetLinks =
    process.argv.includes('--require-real-assetlinks') ||
    process.env.EXPECT_REAL_ASSETLINKS === '1';
  const assetLinks = await fetch(`${baseUrl}/.well-known/assetlinks.json`);
  const assetText = await assetLinks.text();
  let assetValid = false;
  let assetUsesPlaceholder = false;
  try {
    const parsedAssets = JSON.parse(assetText);
    assetValid =
      Array.isArray(parsedAssets) &&
      parsedAssets.some((entry) => {
        if (
          entry?.target?.package_name !== 'dev.otoole.sheepshead' ||
          !Array.isArray(entry?.target?.sha256_cert_fingerprints)
        ) {
          return false;
        }
        const fps = entry.target.sha256_cert_fingerprints.map((fp) => String(fp).trim());
        const syntaxOk = fps.some((fp) => /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/i.test(fp));
        if (fps.every((fp) => fp.toUpperCase() === PLACEHOLDER_ASSETLINKS_FP)) {
          assetUsesPlaceholder = true;
        }
        return syntaxOk && (!requireRealAssetLinks || !assetUsesPlaceholder);
      });
  } catch {
    assetValid = false;
  }
  assertCheck(
    `GET /.well-known/assetlinks.json -> 200 valid dev.otoole.sheepshead JSON${requireRealAssetLinks ? ' (non-placeholder SHA-256)' : ''}`,
    assetLinks.status === 200 && assetValid,
    `status=${assetLinks.status}${assetUsesPlaceholder ? ' fingerprint=placeholder-all-zeros' : ''}`,
  );
  if (isHttpsTarget && assetUsesPlaceholder && !requireRealAssetLinks) {
    console.warn(
      '  [WARN] /.well-known/assetlinks.json contains the all-zeros placeholder SHA-256 fingerprint; set ANDROID_ASSETLINKS_SHA256 at build time for Android App Links autoVerify.',
    );
  }

  const manifest = await fetch(`${baseUrl}/manifest.json`);
  const manifestText = await manifest.text();
  assertCheck(
    'GET /manifest.json -> 200 application/manifest+json',
    manifest.status === 200 &&
      (manifest.headers.get('content-type') || '').includes('application/manifest+json') &&
      manifestText.includes('The Sheepshead Fold'),
    `status=${manifest.status} content-type=${manifest.headers.get('content-type')}`,
  );

  // 6. API health, versioning & auth config (both legacy /api/* and canonical /api/v1/*)
  const apiHealth = await fetch(`${baseUrl}/api/health`);
  const apiHealthJson = await apiHealth.json().catch(() => null);
  assertCheck(
    'GET /api/health -> 200 + apiVersion header',
    apiHealth.status === 200 && apiHealthJson?.ok === true && apiHealth.headers.get('x-sheepshead-api-version') === '1',
    `status=${apiHealth.status}`,
  );

  const apiV1Health = await fetch(`${baseUrl}/api/v1/health`);
  assertCheck('GET /api/v1/health -> 200', apiV1Health.status === 200, `status=${apiV1Health.status}`);

  const versionV1 = await fetch(`${baseUrl}/api/v1/version`);
  const versionV1Json = await versionV1.json().catch(() => null);
  assertCheck(
    `GET /api/v1/version -> 200 apiVersion=1 + serverVersion${expectBuild ? ` + build=${expectBuild}` : ''}`,
    versionV1.status === 200 &&
      versionV1Json?.ok === true &&
      versionV1Json?.apiVersion === 1 &&
      typeof versionV1Json?.serverVersion === 'string' &&
      versionV1Json.serverVersion.length > 0 &&
      (!expectBuild || versionV1Json?.serverBuild === expectBuild),
    `status=${versionV1.status} body=${JSON.stringify(versionV1Json)}`,
  );
  if (versionV1Json?.serverVersion) {
    const buildLabel = versionV1Json.serverBuild ? ` (${versionV1Json.serverBuild})` : '';
    console.log(`        Live server version: v${versionV1Json.serverVersion}${buildLabel}`);
  }

  const versionLegacy = await fetch(`${baseUrl}/api/version`);
  assertCheck('GET /api/version -> 200', versionLegacy.status === 200, `status=${versionLegacy.status}`);

  const authCfg = await fetch(`${baseUrl}/api/auth/config`);
  const authCfgJson = await authCfg.json().catch(() => null);
  const oauthOk = allowUnconfiguredOauth ? typeof authCfgJson?.oauthConfigured === 'boolean' : authCfgJson?.oauthConfigured === true;
  assertCheck(
    `GET /api/auth/config -> 200 authEngine=authjs${allowUnconfiguredOauth ? '' : ' oauthConfigured=true'}${expectStorage ? ` storage=${expectStorage}` : ''}`,
    authCfg.status === 200 &&
      authCfgJson?.ok === true &&
      authCfgJson?.authEngine === 'authjs' &&
      oauthOk &&
      (!expectStorage || authCfgJson?.storageBackend === expectStorage),
    `status=${authCfg.status} body=${JSON.stringify(authCfgJson)}`,
  );

  const authProviders = await fetch(`${baseUrl}/api/auth/providers`);
  const authProvidersJson = await authProviders.json().catch(() => null);
  assertCheck(
    `GET /api/auth/providers -> 200${allowUnconfiguredOauth ? '' : ' includes google'}`,
    authProviders.status === 200 &&
      authProvidersJson &&
      typeof authProvidersJson === 'object' &&
      (allowUnconfiguredOauth || Boolean(authProvidersJson.google)),
    `status=${authProviders.status} body=${JSON.stringify(authProvidersJson)}`,
  );

  const authCsrf = await fetch(`${baseUrl}/api/auth/csrf`);
  const authCsrfJson = await authCsrf.json().catch(() => null);
  assertCheck(
    'GET /api/auth/csrf -> 200 csrfToken + no-store',
    authCsrf.status === 200 &&
      typeof authCsrfJson?.csrfToken === 'string' &&
      authCsrfJson.csrfToken.length >= 16 &&
      (authCsrf.headers.get('cache-control') || '').includes('no-store'),
    `status=${authCsrf.status} cc=${authCsrf.headers.get('cache-control')}`,
  );

  const sess = await fetch(`${baseUrl}/api/auth/session`);
  const sessJson = await sess.json().catch(() => null);
  assertCheck(
    'GET /api/auth/session -> 200 null + no-store',
    sess.status === 200 &&
      sessJson === null &&
      (sess.headers.get('cache-control') || '').includes('no-store'),
    `status=${sess.status} cc=${sess.headers.get('cache-control')} body=${JSON.stringify(sessJson)}`,
  );

  const authMe = await fetch(`${baseUrl}/api/auth/me`);
  const authMeJson = await authMe.json().catch(() => null);
  assertCheck(
    'GET /api/auth/me -> 200 authenticated=false + no-store',
    authMe.status === 200 &&
      authMeJson?.authenticated === false &&
      (authMe.headers.get('cache-control') || '').includes('no-store'),
    `status=${authMe.status} cc=${authMe.headers.get('cache-control')}`,
  );

  // 6b. Fetch Metadata isolation & CORS allowlist/rejection
  const crossSite = await fetch(`${baseUrl}/api/auth/session`, {
    headers: { 'Sec-Fetch-Site': 'cross-site' },
  });
  assertCheck(
    'GET /api/auth/session (Sec-Fetch-Site: cross-site) -> 403',
    crossSite.status === 403,
    `status=${crossSite.status}`,
  );

  const badCors = await fetch(`${baseUrl}/api/auth/session`, {
    method: 'OPTIONS',
    headers: { Origin: 'https://evil.example.invalid' },
  });
  assertCheck('OPTIONS /api/auth/session (disallowed Origin) -> 403', badCors.status === 403, `status=${badCors.status}`);

  const goodCors = await fetch(`${baseUrl}/api/auth/session`, {
    method: 'OPTIONS',
    headers: { Origin: expectedOrigin },
  });
  assertCheck(
    'OPTIONS /api/auth/session (allowlisted Origin) -> 204',
    goodCors.status === 204 && goodCors.headers.get('access-control-allow-origin') === expectedOrigin,
    `status=${goodCors.status} acao=${goodCors.headers.get('access-control-allow-origin')}`,
  );

  for (const extraOrigin of extraOrigins) {
    if (extraOrigin === expectedOrigin) continue;
    const extraCors = await fetch(`${baseUrl}/api/auth/session`, {
      method: 'OPTIONS',
      headers: { Origin: extraOrigin },
    });
    assertCheck(
      `OPTIONS /api/auth/session (extra allowlisted Origin ${extraOrigin}) -> 204`,
      extraCors.status === 204 && extraCors.headers.get('access-control-allow-origin') === extraOrigin,
      `status=${extraCors.status} acao=${extraCors.headers.get('access-control-allow-origin')}`,
    );
  }

  for (const disallowedOrigin of disallowedOrigins) {
    const blockedCors = await fetch(`${baseUrl}/api/auth/session`, {
      method: 'OPTIONS',
      headers: { Origin: disallowedOrigin },
    });
    assertCheck(
      `OPTIONS /api/auth/session (disallowed Origin ${disallowedOrigin}) -> 403`,
      blockedCors.status === 403 && !blockedCors.headers.get('access-control-allow-origin'),
      `status=${blockedCors.status} acao=${blockedCors.headers.get('access-control-allow-origin')}`,
    );
  }

  for (const redirectOrigin of redirectFromOrigins) {
    const redirectHttps = redirectOrigin.startsWith('https://');
    for (const checkPath of ['/', '/play?ref=redirect-check']) {
      const resp = await fetch(`${redirectOrigin}${checkPath}`, { redirect: 'manual' });
      const loc = resp.headers.get('location') || '';
      const expectedLoc = `${baseUrl}${checkPath}`;
      assertCheck(
        `GET ${redirectOrigin}${checkPath} -> 301 ${expectedLoc}`,
        resp.status === 301 && loc === expectedLoc,
        `status=${resp.status} location=${loc}`,
      );
      if (redirectHttps) {
        assertCheck(
          `GET ${redirectOrigin}${checkPath} includes HSTS`,
          Boolean(resp.headers.get('strict-transport-security')),
        );
      }
    }
    const rHealth = await fetch(`${redirectOrigin}/health`, { redirect: 'manual' });
    const rHealthText = (await rHealth.text()).trim();
    let rHealthOk = rHealthText === 'ok';
    if (!rHealthOk) {
      try {
        rHealthOk = JSON.parse(rHealthText)?.ok === true;
      } catch {
        rHealthOk = false;
      }
    }
    assertCheck(
      `GET ${redirectOrigin}/health -> 200 ok (no redirect)`,
      rHealth.status === 200 && rHealthOk,
      `status=${rHealth.status} body="${rHealthText}"`,
    );
    if (redirectHttps) {
      assertCheck(
        `GET ${redirectOrigin}/health includes HSTS`,
        Boolean(rHealth.headers.get('strict-transport-security')),
      );
    }
  }

  // 7. Profile, History & Rooms CSRF + Auth guards (every protected API rejects unauthenticated access)
  const profileUnauth = await fetch(`${baseUrl}/api/profile`);
  assertCheck('GET /api/profile (no auth) -> 401', profileUnauth.status === 401, `status=${profileUnauth.status}`);

  const historyUnauth = await fetch(`${baseUrl}/api/history`);
  assertCheck('GET /api/history (no auth) -> 401', historyUnauth.status === 401, `status=${historyUnauth.status}`);

  const roomNoCsrf = await fetch(`${baseUrl}/api/rooms`, { method: 'POST', body: '{}' });
  assertCheck('POST /api/rooms (no CSRF) -> 403', roomNoCsrf.status === 403, `status=${roomNoCsrf.status}`);

  const roomUnauthProbe = await fetch(`${baseUrl}/api/v1/rooms`, {
    method: 'POST',
    headers: { 'X-Requested-With': 'SheepsheadFold', 'Content-Type': 'application/json' },
    body: '{}',
  });
  assertCheck('POST /api/v1/rooms (no auth) -> 401', roomUnauthProbe.status === 401, `status=${roomUnauthProbe.status}`);

  const roomMine = await fetch(`${baseUrl}/api/rooms/mine`);
  assertCheck('GET /api/rooms/mine (no auth) -> 401', roomMine.status === 401, `status=${roomMine.status}`);

  const roomStateUnauth = await fetch(`${baseUrl}/api/rooms/K7P4M9TX2R`);
  assertCheck('GET /api/rooms/K7P4M9TX2R (no auth) -> 401', roomStateUnauth.status === 401, `status=${roomStateUnauth.status}`);

  const roomJoinUnauth = await fetch(`${baseUrl}/api/rooms/K7P4M9TX2R/join`, {
    method: 'POST',
    headers: { 'X-Requested-With': 'SheepsheadFold', 'Content-Type': 'application/json' },
    body: '{}',
  });
  assertCheck('POST /api/rooms/K7P4M9TX2R/join (no auth) -> 401', roomJoinUnauth.status === 401, `status=${roomJoinUnauth.status}`);

  const roomPreview = await fetch(`${baseUrl}/api/rooms/K7P4M9TX2R/preview`);
  assertCheck('GET /api/rooms/K7P4M9TX2R/preview (no auth) -> 401', roomPreview.status === 401, `status=${roomPreview.status}`);

  const roomPreviewWithTok = await fetch(`${baseUrl}/api/rooms/K7P4M9TX2R/preview?t=aaaaaaaaaaaaaaaaaaaa`);
  assertCheck(
    'GET /api/rooms/K7P4M9TX2R/preview?t=... (no auth) -> 401',
    roomPreviewWithTok.status === 401,
    `status=${roomPreviewWithTok.status}`,
  );

  if (failures.length > 0) {
    console.error(`\n[verify-live] FAILED (${failures.length} check(s))`);
    process.exit(1);
  }
  console.log('\n[verify-live] All live checks passed.');

  if (runSmoke) {
    console.log(`\n[verify-live] Running Playwright @smoke tests against ${baseUrl}...`);
    const smoke = spawnSync(process.execPath, ['scripts/run-e2e.mjs', '--grep', '@smoke'], {
      stdio: 'inherit',
      env: { ...process.env, E2E_BASE_URL: baseUrl },
    });
    if (smoke.error) {
      console.error('[verify-live] Failed to run smoke E2E:', smoke.error.message);
      process.exit(1);
    }
    if (smoke.status !== 0) {
      process.exit(smoke.status || 1);
    }
  }
}

run().catch((err) => {
  console.error('[verify-live] Error:', err);
  process.exit(1);
});

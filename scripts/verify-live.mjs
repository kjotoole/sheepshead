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
const positionalUrl = rawArgs.find((a) => !a.startsWith('--'));

const baseUrl = (
  positionalUrl ||
  process.env.LIVE_BASE_URL ||
  process.env.CLOUD_RUN_URL ||
  ''
).replace(/\/+$/, '');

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

async function run() {
  console.log(`[verify-live] Checking ${baseUrl}`);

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
  assertCheck('Security header HSTS', Boolean(home.headers.get('strict-transport-security')));
  assertCheck(
    'GET /health includes HSTS',
    Boolean(health.headers.get('strict-transport-security')),
  );
  assertCheck('Security header X-Frame-Options: DENY', home.headers.get('x-frame-options') === 'DENY');
  assertCheck('Security header X-Content-Type-Options: nosniff', home.headers.get('x-content-type-options') === 'nosniff');

  // 3. SPA route fallbacks
  for (const route of ['/play', '/profile', '/auth/callback', '/multiplayer', '/join', '/room']) {
    const r = await fetch(`${baseUrl}${route}`);
    assertCheck(`GET ${route} -> 200`, r.status === 200, `status=${r.status}`);
  }

  // 4. Native OAuth callback relay
  const relay = await fetch(
    `${baseUrl}/auth/callback?code=smoke_code&state=native.0123456789abcdef`,
    { redirect: 'manual' },
  );
  const loc = relay.headers.get('location') || '';
  assertCheck(
    'GET /auth/callback native relay -> 302 sheepshead://',
    relay.status === 302 && loc.startsWith('sheepshead://auth/callback?code=smoke_code&state=native.0123456789abcdef'),
    `status=${relay.status} location=${loc}`,
  );

  // 5. Digital Asset Links & Manifest
  const assetLinks = await fetch(`${baseUrl}/.well-known/assetlinks.json`);
  const assetText = await assetLinks.text();
  assertCheck(
    'GET /.well-known/assetlinks.json -> 200 dev.otoole.sheepshead',
    assetLinks.status === 200 && assetText.includes('dev.otoole.sheepshead'),
    `status=${assetLinks.status}`,
  );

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
    'GET /api/v1/version -> 200 apiVersion=1 + serverVersion',
    versionV1.status === 200 &&
      versionV1Json?.ok === true &&
      versionV1Json?.apiVersion === 1 &&
      typeof versionV1Json?.serverVersion === 'string' &&
      versionV1Json.serverVersion.length > 0,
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
  assertCheck(
    'GET /api/auth/config -> 200 oauthConfigured=true',
    authCfg.status === 200 && authCfgJson?.ok === true && authCfgJson?.oauthConfigured === true,
    `status=${authCfg.status} body=${JSON.stringify(authCfgJson)}`,
  );

  const sess = await fetch(`${baseUrl}/api/auth/session`);
  const sessJson = await sess.json().catch(() => null);
  assertCheck(
    'GET /api/auth/session -> 200 authenticated=false',
    sess.status === 200 && sessJson?.authenticated === false,
    `status=${sess.status}`,
  );

  // 7. Rooms CSRF + Auth + Preview guards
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

  const roomPreview = await fetch(`${baseUrl}/api/rooms/K7P4M9TX2R/preview`);
  assertCheck('GET /api/rooms/K7P4M9TX2R/preview (no token) -> 404', roomPreview.status === 404, `status=${roomPreview.status}`);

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

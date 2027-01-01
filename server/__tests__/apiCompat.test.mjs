import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { createAuthServer } from '../authServer.mjs';
import { createMemoryStore } from '../firestoreStore.mjs';

const pkgVersion = JSON.parse(
  fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
).version;

const silentLogger = {
  emit() {},
  debug() {},
  info() {},
  warn() {},
  error() {},
  critical() {},
};

function startTestServer(opts = {}) {
  const store = createMemoryStore();
  const server = createAuthServer({
    store,
    secureCookie: false,
    logger: silentLogger,
    ...opts,
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

describe('API versioning & backward compatibility contract', () => {
  let baseUrl;
  let server;
  let strictBaseUrl;
  let strictServer;

  before(async () => {
    const s1 = await startTestServer();
    server = s1.server;
    baseUrl = s1.baseUrl;

    const s2 = await startTestServer({
      minSupportedApiVersion: 1,
      minSupportedAppVersion: '1.2.0',
      latestAppVersion: '1.3.0',
      serverVersion: '1.3.0',
      serverBuild: 'abc12345',
    });
    strictServer = s2.server;
    strictBaseUrl = s2.baseUrl;
  });

  after(() => {
    server?.close();
    strictServer?.close();
  });

  it('serves legacy unversioned /api/* routes with version headers for shipped 1.0.0 builds', async () => {
    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('x-sheepshead-api-version'), '1');
    assert.equal(health.headers.get('x-sheepshead-min-api-version'), '1');
    assert.equal(health.headers.get('x-sheepshead-min-app-version'), '1.0.0');
    const healthJson = await health.json();
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.apiVersion, 1);

    const cfg = await fetch(`${baseUrl}/api/auth/config`);
    assert.equal(cfg.status, 200);
    const cfgJson = await cfg.json();
    assert.equal(cfgJson.ok, true);
    assert.equal(cfgJson.apiVersion, 1);
    assert.deepEqual(cfgJson.supportedApiVersions, [1]);

    const sess = await fetch(`${baseUrl}/api/auth/me`);
    assert.equal(sess.status, 200);
    assert.deepEqual(await sess.json(), { authenticated: false });

    const roomsNoAuth = await fetch(`${baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'X-Requested-With': 'SheepsheadFold', 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(roomsNoAuth.status, 401);
  });

  it('serves canonical /api/v1/* routes identically including /api/v1/version', async () => {
    const ver = await fetch(`${baseUrl}/api/v1/version`);
    assert.equal(ver.status, 200);
    const verJson = await ver.json();
    assert.equal(verJson.ok, true);
    assert.equal(verJson.apiVersion, 1);
    assert.deepEqual(verJson.supportedApiVersions, [1]);
    assert.equal(verJson.minSupportedApiVersion, 1);
    assert.equal(verJson.minSupportedAppVersion, '1.0.0');
    assert.equal(verJson.latestAppVersion, pkgVersion);
    assert.equal(verJson.serverVersion, pkgVersion);
    assert.match(verJson.storeUrls.android, /dev\.otoole\.sheepshead/);

    const strictVer = await fetch(`${strictBaseUrl}/api/v1/version`);
    assert.equal(strictVer.status, 200);
    const strictVerJson = await strictVer.json();
    assert.equal(strictVerJson.serverVersion, '1.3.0');
    assert.equal(strictVerJson.serverBuild, 'abc12345');

    const healthV1 = await fetch(`${baseUrl}/api/v1/health`);
    assert.equal(healthV1.status, 200);
    const cfgV1 = await fetch(`${baseUrl}/api/v1/auth/config`);
    assert.equal(cfgV1.status, 200);
    const sessV1 = await fetch(`${baseUrl}/api/v1/auth/session`);
    assert.equal(sessV1.status, 200);
    const roomsV1 = await fetch(`${baseUrl}/api/v1/rooms`, {
      method: 'POST',
      headers: { 'X-Requested-With': 'SheepsheadFold', 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(roomsV1.status, 401);
  });

  it('returns 426 Upgrade Required when client app version is below minSupportedAppVersion', async () => {
    const oldClient = await fetch(`${strictBaseUrl}/api/v1/auth/me`, {
      headers: {
        'X-Sheepshead-Api-Version': '1',
        'X-Sheepshead-App-Version': '1.0.0',
      },
    });
    assert.equal(oldClient.status, 426);
    const body = await oldClient.json();
    assert.equal(body.code, 'UPGRADE_REQUIRED');
    assert.equal(body.minSupportedAppVersion, '1.2.0');
    assert.equal(body.latestAppVersion, '1.3.0');

    // Handshake, health, config, and native OAuth relay remain exempt from 426
    const ver = await fetch(`${strictBaseUrl}/api/v1/version`, {
      headers: { 'X-Sheepshead-App-Version': '1.0.0' },
    });
    assert.equal(ver.status, 200);
    const health = await fetch(`${strictBaseUrl}/api/health`);
    assert.equal(health.status, 200);
    const cfg = await fetch(`${strictBaseUrl}/api/auth/config`);
    assert.equal(cfg.status, 200);
    const relay = await fetch(
      `${strictBaseUrl}/api/auth/native-callback?code=smoke_code&state=native.0123456789abcdef`,
      { redirect: 'manual' },
    );
    assert.equal(relay.status, 302);
  });

  it('returns 404 for unknown future /api/v2/* and 426 for retired /api/v0/*', async () => {
    const v2 = await fetch(`${baseUrl}/api/v2/health`);
    assert.equal(v2.status, 404);
    const v2Json = await v2.json();
    assert.deepEqual(v2Json.supportedApiVersions, [1]);

    const v0 = await fetch(`${baseUrl}/api/v0/profile`);
    assert.equal(v0.status, 426);
  });
});

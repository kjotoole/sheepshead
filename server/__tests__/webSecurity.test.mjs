import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildBaseSecurityHeaders,
  buildClearSessionCookies,
  buildCorsHeaders,
  buildSessionCookie,
  CLEAR_SITE_DATA_HEADER_VALUE,
  FETCH_METADATA_PUBLIC_NAV_PATHS,
  HOST_SESSION_COOKIE_NAME,
  isFetchMetadataAllowed,
  resolveSessionCookieToken,
  SESSION_COOKIE_NAME,
} from '../webSecurity.mjs';

test('constants expose safe cookie names, clear-site-data without storage, and public nav paths', () => {
  assert.equal(SESSION_COOKIE_NAME, 'sheepshead_session');
  assert.equal(HOST_SESSION_COOKIE_NAME, '__Host-sheepshead_session');
  assert.equal(CLEAR_SITE_DATA_HEADER_VALUE, '"cookies", "cache"');
  assert.ok(!CLEAR_SITE_DATA_HEADER_VALUE.includes('storage'));
  assert.deepEqual(
    [...FETCH_METADATA_PUBLIC_NAV_PATHS],
    ['/health', '/api/health', '/api/ready', '/api/version', '/api/auth/config', '/api/auth/native-callback'],
  );
});

test('buildSessionCookie uses __Host- and Secure only when secureCookie is true and clamps Max-Age', () => {
  const secure = buildSessionCookie('tok123', 60.9, true);
  assert.equal(
    secure,
    '__Host-sheepshead_session=tok123; Max-Age=60; Path=/; HttpOnly; SameSite=Lax; Secure',
  );
  assert.ok(!/Domain=/i.test(secure));

  const insecure = buildSessionCookie('tok456', -15, false);
  assert.equal(
    insecure,
    'sheepshead_session=tok456; Max-Age=0; Path=/; HttpOnly; SameSite=Lax',
  );
  assert.ok(!insecure.includes('Secure'));

  const explicit = buildSessionCookie('abc', 0, true, SESSION_COOKIE_NAME);
  assert.equal(
    explicit,
    'sheepshead_session=abc; Max-Age=0; Path=/; HttpOnly; SameSite=Lax; Secure',
  );

  const exactZero = buildSessionCookie('z', 0.1, false);
  assert.equal(
    exactZero,
    'sheepshead_session=z; Max-Age=0; Path=/; HttpOnly; SameSite=Lax',
  );
});

test('buildClearSessionCookies clears both cookies under HTTPS and single legacy cookie over HTTP', () => {
  const secureCleared = buildClearSessionCookies(true);
  assert.ok(Array.isArray(secureCleared));
  assert.equal(secureCleared.length, 2);
  assert.equal(
    secureCleared[0],
    '__Host-sheepshead_session=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax; Secure',
  );
  assert.equal(
    secureCleared[1],
    'sheepshead_session=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax; Secure',
  );

  const insecureCleared = buildClearSessionCookies(false);
  assert.equal(
    insecureCleared,
    'sheepshead_session=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax',
  );
});

test('resolveSessionCookieToken prefers __Host-, falls back to legacy, and returns null when empty', () => {
  assert.equal(
    resolveSessionCookieToken(
      new Map([
        [SESSION_COOKIE_NAME, 'legacy'],
        [HOST_SESSION_COOKIE_NAME, 'host'],
      ]),
    ),
    'host',
  );
  assert.equal(
    resolveSessionCookieToken(new Map([[SESSION_COOKIE_NAME, 'legacy']])),
    'legacy',
  );
  assert.equal(
    resolveSessionCookieToken(new Map([[HOST_SESSION_COOKIE_NAME, 'host']])),
    'host',
  );
  assert.equal(resolveSessionCookieToken(new Map([[HOST_SESSION_COOKIE_NAME, '']])), null);
  assert.equal(resolveSessionCookieToken(new Map()), null);
});

test('isFetchMetadataAllowed enforces Fetch Metadata resource isolation accurately', () => {
  const allowedOrigins = new Set(['https://app.example.com']);

  // Missing header (non-browser / native / curl / health probes)
  assert.equal(isFetchMetadataAllowed({}, '/api/profile', 'POST', allowedOrigins), true);
  assert.equal(
    isFetchMetadataAllowed({ 'sec-fetch-site': '   ' }, '/api/profile', 'DELETE', allowedOrigins),
    true,
  );

  // Same-origin and user-initiated none (case-insensitive + trimmed)
  assert.equal(
    isFetchMetadataAllowed({ 'sec-fetch-site': ' SAME-ORIGIN ' }, '/api/profile', 'PUT', allowedOrigins),
    true,
  );
  assert.equal(
    isFetchMetadataAllowed({ 'sec-fetch-site': 'None' }, '/api/profile', 'GET', allowedOrigins),
    true,
  );

  // Allowlisted cross-origin vs untrusted origin
  assert.equal(
    isFetchMetadataAllowed(
      { 'sec-fetch-site': 'cross-site', origin: 'https://app.example.com' },
      '/api/profile',
      'POST',
      allowedOrigins,
    ),
    true,
  );
  assert.equal(
    isFetchMetadataAllowed(
      { 'sec-fetch-site': 'cross-site', origin: 'https://evil.example.com' },
      '/api/profile',
      'POST',
      allowedOrigins,
    ),
    false,
  );

  // Same-site & cross-site without allowlisted origin blocked for private / mutation endpoints
  assert.equal(
    isFetchMetadataAllowed({ 'sec-fetch-site': 'same-site' }, '/api/profile', 'GET', allowedOrigins),
    false,
  );
  assert.equal(
    isFetchMetadataAllowed({ 'sec-fetch-site': 'cross-site' }, '/api/auth/session', 'GET', allowedOrigins),
    false,
  );
  assert.equal(
    isFetchMetadataAllowed(
      { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' },
      '/api/profile',
      'GET',
      allowedOrigins,
    ),
    false,
  );

  // Public GET top-level navigations allowed, non-GET / non-navigate / object / embed rejected
  for (const pubPath of FETCH_METADATA_PUBLIC_NAV_PATHS) {
    assert.equal(
      isFetchMetadataAllowed(
        {
          'sec-fetch-site': 'cross-site',
          'sec-fetch-mode': ' NAVIGATE ',
          'sec-fetch-dest': ' DOCUMENT ',
        },
        pubPath,
        'GET',
        allowedOrigins,
      ),
      true,
      `Expected public GET navigate allowed for ${pubPath}`,
    );
    assert.equal(
      isFetchMetadataAllowed(
        { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' },
        pubPath,
        'POST',
        allowedOrigins,
      ),
      false,
    );
    assert.equal(
      isFetchMetadataAllowed(
        { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'document' },
        pubPath,
        'GET',
        allowedOrigins,
      ),
      false,
    );
    assert.equal(
      isFetchMetadataAllowed(
        { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': ' OBJECT ' },
        pubPath,
        'GET',
        allowedOrigins,
      ),
      false,
    );
    assert.equal(
      isFetchMetadataAllowed(
        { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': ' EMBED ' },
        pubPath,
        'GET',
        allowedOrigins,
      ),
      false,
    );
  }
});

test('buildCorsHeaders returns CORS headers with Fetch Metadata Vary tokens only for allowlisted origins', () => {
  const allowed = new Set(['https://allowed.example.com']);
  assert.deepEqual(buildCorsHeaders(undefined, allowed, 'x-requested-with'), {});
  assert.deepEqual(buildCorsHeaders('https://evil.example.com', allowed, 'x-requested-with'), {});

  const cors = buildCorsHeaders('https://allowed.example.com', allowed, 'x-requested-with');
  assert.deepEqual(cors, {
    'Access-Control-Allow-Origin': 'https://allowed.example.com',
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, Authorization, x-requested-with, X-Sheepshead-Api-Version, X-Sheepshead-App-Version, X-Sheepshead-Platform, X-Sheepshead-Profile-Id',
    'Access-Control-Expose-Headers':
      'X-Sheepshead-Api-Version, X-Sheepshead-Min-Api-Version, X-Sheepshead-Min-App-Version',
    Vary: 'Origin, Sec-Fetch-Dest, Sec-Fetch-Mode, Sec-Fetch-Site',
  });
});

test('buildBaseSecurityHeaders sets hardened defaults and allows explicit overrides', () => {
  const base = buildBaseSecurityHeaders();
  assert.deepEqual(base, {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    Vary: 'Sec-Fetch-Dest, Sec-Fetch-Mode, Sec-Fetch-Site',
  });

  const merged = buildBaseSecurityHeaders({
    Vary: 'Origin, Sec-Fetch-Dest, Sec-Fetch-Mode, Sec-Fetch-Site',
    'Content-Type': 'application/json; charset=utf-8',
  });
  assert.equal(merged.Vary, 'Origin, Sec-Fetch-Dest, Sec-Fetch-Mode, Sec-Fetch-Site');
  assert.equal(merged['Content-Type'], 'application/json; charset=utf-8');
  assert.equal(merged['Cross-Origin-Opener-Policy'], 'same-origin');
});

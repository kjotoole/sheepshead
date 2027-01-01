import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AUTHJS_SECURE_SESSION_COOKIE_NAME,
  AUTHJS_SESSION_COOKIE_NAME,
  buildBaseSecurityHeaders,
  buildClearNativeHandoffCookies,
  buildClearSessionCookies,
  buildCorsHeaders,
  buildNativeHandoffCookie,
  buildSessionCookie,
  CLEAR_SITE_DATA_HEADER_VALUE,
  FETCH_METADATA_PUBLIC_NAV_PATHS,
  HOST_NATIVE_HANDOFF_COOKIE_NAME,
  HOST_SESSION_COOKIE_NAME,
  isFetchMetadataAllowed,
  NATIVE_HANDOFF_COOKIE_NAME,
  parseCookieHeader,
  resolveAuthJsSessionToken,
  resolveNativeHandoffCookieToken,
  SESSION_COOKIE_NAME,
} from '../webSecurity.mjs';

test('constants expose safe cookie names, clear-site-data without storage, and public nav paths', () => {
  assert.equal(SESSION_COOKIE_NAME, 'sheepshead_session');
  assert.equal(HOST_SESSION_COOKIE_NAME, '__Host-sheepshead_session');
  assert.equal(AUTHJS_SESSION_COOKIE_NAME, 'authjs.session-token');
  assert.equal(AUTHJS_SECURE_SESSION_COOKIE_NAME, '__Secure-authjs.session-token');
  assert.equal(CLEAR_SITE_DATA_HEADER_VALUE, '"cookies", "cache"');
  assert.ok(!CLEAR_SITE_DATA_HEADER_VALUE.includes('storage'));
  assert.ok(FETCH_METADATA_PUBLIC_NAV_PATHS.has('/health'));
  assert.ok(FETCH_METADATA_PUBLIC_NAV_PATHS.has('/api/health'));
  assert.ok(FETCH_METADATA_PUBLIC_NAV_PATHS.has('/api/ready'));
  assert.ok(FETCH_METADATA_PUBLIC_NAV_PATHS.has('/api/version'));
  assert.ok(FETCH_METADATA_PUBLIC_NAV_PATHS.has('/api/auth/config'));
  assert.ok(FETCH_METADATA_PUBLIC_NAV_PATHS.has('/api/auth/providers'));
  assert.ok(FETCH_METADATA_PUBLIC_NAV_PATHS.has('/api/auth/error'));
  assert.ok(FETCH_METADATA_PUBLIC_NAV_PATHS.has('/api/auth/native-start'));
  assert.equal(FETCH_METADATA_PUBLIC_NAV_PATHS.has('/api/auth/native-complete'), false);
  assert.ok(FETCH_METADATA_PUBLIC_NAV_PATHS.has('/api/auth/native-callback'));
});

test('buildSessionCookie uses __Host- and Secure only when secureCookie is true and clamps Max-Age', () => {
  const secure = buildSessionCookie('tok123', 60.9, true);
  assert.equal(
    secure,
    '__Host-sheepshead_session=tok123; Max-Age=60; Path=/; HttpOnly; Secure; SameSite=Lax',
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
    'sheepshead_session=abc; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax',
  );

  const exactZero = buildSessionCookie('z', 0.1, false);
  assert.equal(
    exactZero,
    'sheepshead_session=z; Max-Age=0; Path=/; HttpOnly; SameSite=Lax',
  );
});

test('buildClearSessionCookies clears Auth.js and legacy cookies', () => {
  const secureCleared = buildClearSessionCookies(true);
  assert.ok(Array.isArray(secureCleared));
  assert.equal(secureCleared.length, 4);
  assert.equal(
    secureCleared[0],
    '__Secure-authjs.session-token=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax',
  );
  assert.equal(
    secureCleared[1],
    'authjs.session-token=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax',
  );
  assert.equal(
    secureCleared[2],
    '__Host-sheepshead_session=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax',
  );
  assert.equal(
    secureCleared[3],
    'sheepshead_session=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax',
  );

  const insecureCleared = buildClearSessionCookies(false);
  assert.ok(Array.isArray(insecureCleared));
  assert.equal(insecureCleared.length, 2);
  assert.equal(
    insecureCleared[0],
    'authjs.session-token=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax',
  );
  assert.equal(
    insecureCleared[1],
    'sheepshead_session=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax',
  );
});

test('parseCookieHeader strips prototype-pollution names and resolveAuthJsSessionToken reads Auth.js cookies only', () => {
  const parsed = parseCookieHeader('a=1; __proto__=bad; constructor=evil; prototype=bad; authjs.session-token=tok%201');
  assert.equal(parsed.get('a'), '1');
  assert.equal(parsed.get('__proto__'), undefined);
  assert.equal(parsed.get('constructor'), undefined);
  assert.equal(parsed.get('prototype'), undefined);
  assert.equal(parsed.get(AUTHJS_SESSION_COOKIE_NAME), 'tok 1');
  assert.equal(parseCookieHeader('').size, 0);
  assert.equal(parseCookieHeader(null).size, 0);

  assert.equal(
    resolveAuthJsSessionToken(
      new Map([
        [SESSION_COOKIE_NAME, 'legacy'],
        [HOST_SESSION_COOKIE_NAME, 'host'],
        [AUTHJS_SESSION_COOKIE_NAME, 'authjs'],
        [AUTHJS_SECURE_SESSION_COOKIE_NAME, 'authjs-secure'],
      ]),
    ),
    'authjs-secure',
  );
  assert.equal(
    resolveAuthJsSessionToken(new Map([[AUTHJS_SECURE_SESSION_COOKIE_NAME, 'only-secure']])),
    'only-secure',
  );
  assert.equal(
    resolveAuthJsSessionToken(new Map([[AUTHJS_SESSION_COOKIE_NAME, 'only-plain']])),
    'only-plain',
  );
  assert.equal(
    resolveAuthJsSessionToken(new Map([[HOST_SESSION_COOKIE_NAME, 'legacy-host']])),
    null,
  );
  assert.equal(
    resolveAuthJsSessionToken(new Map([[AUTHJS_SECURE_SESSION_COOKIE_NAME, '   ']])),
    null,
  );
  assert.equal(
    resolveAuthJsSessionToken(new Map([[AUTHJS_SESSION_COOKIE_NAME, '']])),
    null,
  );
  assert.equal(resolveAuthJsSessionToken(new Map()), null);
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
      'Content-Type, Authorization, x-requested-with, X-Auth-Return-Redirect, X-Sheepshead-Api-Version, X-Sheepshead-App-Version, X-Sheepshead-Platform, X-Sheepshead-Profile-Id',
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

test('isFetchMetadataAllowed allows Apple form_post callback navigation only from Apple origin', () => {
  const allowed = new Set(['https://app.example.com']);
  assert.equal(
    isFetchMetadataAllowed(
      {
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
        origin: 'https://appleid.apple.com',
      },
      '/api/auth/callback/apple',
      'POST',
      allowed,
    ),
    true,
  );
  assert.equal(
    isFetchMetadataAllowed(
      {
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
        origin: 'https://evil.example.com',
      },
      '/api/auth/callback/apple',
      'POST',
      allowed,
    ),
    false,
  );
  assert.equal(
    isFetchMetadataAllowed(
      {
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
        origin: 'https://appleid.apple.com',
      },
      '/api/auth/callback/google',
      'POST',
      allowed,
    ),
    false,
  );
  assert.equal(
    isFetchMetadataAllowed(
      {
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'cors',
        'sec-fetch-dest': 'document',
        origin: 'https://appleid.apple.com',
      },
      '/api/auth/callback/apple',
      'POST',
      allowed,
    ),
    false,
  );
  assert.equal(
    isFetchMetadataAllowed(
      {
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'iframe',
        origin: 'https://appleid.apple.com',
      },
      '/api/auth/callback/apple',
      'POST',
      allowed,
    ),
    false,
  );
  assert.equal(
    isFetchMetadataAllowed(
      {
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
        origin: 'https://appleid.apple.com',
      },
      '/api/auth/callback/apple',
      'DELETE',
      allowed,
    ),
    false,
  );
  // Auth.js GET callback/signin navigation prefixes allowed only as prefix
  for (const prefixPath of ['/api/auth/signin/google', '/api/auth/callback/google']) {
    assert.equal(
      isFetchMetadataAllowed(
        { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' },
        prefixPath,
        'GET',
        allowed,
      ),
      true,
    );
  }
  assert.equal(
    isFetchMetadataAllowed(
      { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' },
      '/foo/api/auth/callback/',
      'GET',
      allowed,
    ),
    false,
  );
});

test('native handoff cookies and Fetch Metadata gate /api/auth/native-complete against cross-site drive-by hijacking', () => {
  const allowed = new Set(['https://app.example.com']);

  assert.equal(
    buildNativeHandoffCookie('h123', 300, true),
    '__Host-sheepshead_native_handoff=h123; Max-Age=300; Path=/; HttpOnly; Secure; SameSite=Lax',
  );
  assert.equal(
    buildNativeHandoffCookie('h456', 300, false),
    'sheepshead_native_handoff=h456; Max-Age=300; Path=/; HttpOnly; SameSite=Lax',
  );
  assert.deepEqual(buildClearNativeHandoffCookies(true), [
    '__Host-sheepshead_native_handoff=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax',
    'sheepshead_native_handoff=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax',
  ]);
  assert.deepEqual(buildClearNativeHandoffCookies(false), [
    'sheepshead_native_handoff=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax',
  ]);
  assert.equal(
    resolveNativeHandoffCookieToken(
      new Map([
        [NATIVE_HANDOFF_COOKIE_NAME, 'plain-tok'],
        [HOST_NATIVE_HANDOFF_COOKIE_NAME, 'host-tok'],
      ]),
    ),
    'host-tok',
  );
  assert.equal(
    resolveNativeHandoffCookieToken(new Map([[NATIVE_HANDOFF_COOKIE_NAME, 'plain-tok']])),
    'plain-tok',
  );
  assert.equal(resolveNativeHandoffCookieToken(new Map()), null);

  // Cross-site drive-by GET /api/auth/native-complete without cookie, empty string, non-string, malformed, or session-only cookie -> BLOCKED
  assert.equal(
    isFetchMetadataAllowed(
      {
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
      },
      '/api/auth/native-complete',
      'GET',
      allowed,
    ),
    false,
  );
  assert.equal(
    isFetchMetadataAllowed(
      {
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
        cookie: '',
      },
      '/api/auth/native-complete',
      'GET',
      allowed,
    ),
    false,
  );
  assert.equal(
    isFetchMetadataAllowed(
      {
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
        cookie: 12345,
      },
      '/api/auth/native-complete',
      'GET',
      allowed,
    ),
    false,
  );
  assert.equal(
    isFetchMetadataAllowed(
      {
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
        cookie: '=leading-eq; baretoken; __Secure-authjs.session-token=victim-live-session',
      },
      '/api/auth/native-complete',
      'GET',
      allowed,
    ),
    false,
  );

  // Empty or whitespace-only handoff cookie value -> BLOCKED
  assert.equal(
    isFetchMetadataAllowed(
      {
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
        cookie: '__Host-sheepshead_native_handoff=   ; __Secure-authjs.session-token=victim',
      },
      '/api/auth/native-complete',
      'GET',
      allowed,
    ),
    false,
  );

  // Legitimate IdP -> callback -> native-complete 302 redirect carrying either __Host- or plain handoff cookie (with surrounding spaces) -> ALLOWED
  assert.equal(
    isFetchMetadataAllowed(
      {
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
        cookie: ' __Host-sheepshead_native_handoff = active-handoff ; __Secure-authjs.session-token=s1',
      },
      '/api/auth/native-complete',
      'GET',
      allowed,
    ),
    true,
  );
  assert.equal(
    isFetchMetadataAllowed(
      {
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
        cookie: 'foo=1;  sheepshead_native_handoff = plain-handoff ',
      },
      '/api/auth/native-complete',
      'GET',
      allowed,
    ),
    true,
  );

  // POST, subresource, object, or embed with handoff cookie -> BLOCKED
  assert.equal(
    isFetchMetadataAllowed(
      {
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
        cookie: 'sheepshead_native_handoff=active-handoff',
      },
      '/api/auth/native-complete',
      'POST',
      allowed,
    ),
    false,
  );
  assert.equal(
    isFetchMetadataAllowed(
      {
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'no-cors',
        'sec-fetch-dest': 'document',
        cookie: 'sheepshead_native_handoff=active-handoff',
      },
      '/api/auth/native-complete',
      'GET',
      allowed,
    ),
    false,
  );
  assert.equal(
    isFetchMetadataAllowed(
      {
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'object',
        cookie: 'sheepshead_native_handoff=active-handoff',
      },
      '/api/auth/native-complete',
      'GET',
      allowed,
    ),
    false,
  );
  assert.equal(
    isFetchMetadataAllowed(
      {
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'embed',
        cookie: 'sheepshead_native_handoff=active-handoff',
      },
      '/api/auth/native-complete',
      'GET',
      allowed,
    ),
    false,
  );
  assert.equal(
    isFetchMetadataAllowed(
      {
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
        cookie: 'sheepshead_native_handoff=   ',
      },
      '/api/auth/native-complete',
      'GET',
      allowed,
    ),
    false,
  );
});

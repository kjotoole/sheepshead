import { parseCookie, stringifySetCookie } from 'cookie';

export const SESSION_COOKIE_NAME = 'sheepshead_session';
export const HOST_SESSION_COOKIE_NAME = '__Host-sheepshead_session';
export const AUTHJS_SESSION_COOKIE_NAME = 'authjs.session-token';
export const AUTHJS_SECURE_SESSION_COOKIE_NAME = '__Secure-authjs.session-token';
export const NATIVE_HANDOFF_COOKIE_NAME = 'sheepshead_native_handoff';
export const HOST_NATIVE_HANDOFF_COOKIE_NAME = '__Host-sheepshead_native_handoff';
export const CLEAR_SITE_DATA_HEADER_VALUE = '"cookies", "cache"';

const FORBIDDEN_COOKIE_NAMES = new Set(['__proto__', 'constructor', 'prototype']);

export const FETCH_METADATA_PUBLIC_NAV_PATHS = new Set([
  '/health',
  '/api/health',
  '/api/ready',
  '/api/version',
  '/api/auth/config',
  '/api/auth/providers',
  '/api/auth/signin',
  '/api/auth/error',
  '/api/auth/native-start',
  '/api/auth/native-callback',
]);

const AUTHJS_NAV_PREFIXES = [
  '/api/auth/signin/',
  '/api/auth/callback/',
];

const APPLE_ORIGIN = 'https://appleid.apple.com';

/**
 * Parses an HTTP `Cookie` header using RFC 6265-compliant `cookie.parseCookie`,
 * dropping prototype-pollution cookie names into a clean `Map`.
 */
export function parseCookieHeader(cookieHeader, options) {
  const out = new Map();
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  const parsed = parseCookie(cookieHeader, options);
  for (const [name, val] of Object.entries(parsed)) {
    if (name && !FORBIDDEN_COOKIE_NAMES.has(name) && typeof val === 'string') {
      out.set(name, val);
    }
  }
  return out;
}

/**
 * Formats a hardened HttpOnly session cookie header value via RFC 6265 `cookie.stringifySetCookie`.
 * Uses the `__Host-` prefix when `secureCookie` is enabled and no explicit `cookieName` is given.
 */
export function buildSessionCookie(
  token,
  maxAgeSec,
  secureCookie,
  cookieName = secureCookie ? HOST_SESSION_COOKIE_NAME : SESSION_COOKIE_NAME,
) {
  return stringifySetCookie({
    name: cookieName,
    value: token,
    maxAge: Math.max(0, Math.floor(maxAgeSec)),
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: Boolean(secureCookie),
  });
}

/**
 * Builds cookie-clearing header value(s) for both Auth.js and legacy session cookies.
 */
export function buildClearSessionCookies(secureCookie) {
  if (secureCookie) {
    return [
      buildSessionCookie('', 0, true, AUTHJS_SECURE_SESSION_COOKIE_NAME),
      buildSessionCookie('', 0, true, AUTHJS_SESSION_COOKIE_NAME),
      buildSessionCookie('', 0, true, HOST_SESSION_COOKIE_NAME),
      buildSessionCookie('', 0, true, SESSION_COOKIE_NAME),
    ];
  }
  return [
    buildSessionCookie('', 0, false, AUTHJS_SESSION_COOKIE_NAME),
    buildSessionCookie('', 0, false, SESSION_COOKIE_NAME),
  ];
}

/**
 * Reads only the Auth.js session token from a parsed cookie Map.
 */
export function resolveAuthJsSessionToken(cookies) {
  const secure = cookies.get(AUTHJS_SECURE_SESSION_COOKIE_NAME);
  if (typeof secure === 'string' && secure.trim().length > 0) return secure.trim();
  const plain = cookies.get(AUTHJS_SESSION_COOKIE_NAME);
  if (typeof plain === 'string' && plain.trim().length > 0) return plain.trim();
  return null;
}

/**
 * Formats a short-lived HttpOnly single-use cookie binding `/api/auth/native-start`
 * to `/api/auth/native-complete` within the same OS authentication browser session.
 */
export function buildNativeHandoffCookie(
  token,
  maxAgeSec,
  secureCookie,
  cookieName = secureCookie ? HOST_NATIVE_HANDOFF_COOKIE_NAME : NATIVE_HANDOFF_COOKIE_NAME,
) {
  return buildSessionCookie(token, maxAgeSec, secureCookie, cookieName);
}

/**
 * Builds cookie-clearing header values for the native OAuth handoff cookie.
 */
export function buildClearNativeHandoffCookies(secureCookie) {
  if (secureCookie) {
    return [
      buildNativeHandoffCookie('', 0, true, HOST_NATIVE_HANDOFF_COOKIE_NAME),
      buildNativeHandoffCookie('', 0, true, NATIVE_HANDOFF_COOKIE_NAME),
    ];
  }
  return [buildNativeHandoffCookie('', 0, false, NATIVE_HANDOFF_COOKIE_NAME)];
}

/**
 * Reads the single-use native OAuth handoff token from a parsed cookie Map.
 */
export function resolveNativeHandoffCookieToken(cookies) {
  return (
    cookies.get(HOST_NATIVE_HANDOFF_COOKIE_NAME) ||
    cookies.get(NATIVE_HANDOFF_COOKIE_NAME) ||
    null
  );
}

function hasNativeHandoffCookieHeader(cookieHeader) {
  const parsed = parseCookieHeader(cookieHeader);
  const val = resolveNativeHandoffCookieToken(parsed);
  return typeof val === 'string' && val.trim().length > 0;
}

/**
 * Enforces W3C Fetch Metadata resource isolation before auth or mutation handling.
 */
export function isFetchMetadataAllowed(headers, pathname, method, allowedOrigins) {
  const site = String(headers['sec-fetch-site'] || '').trim().toLowerCase();
  if (!site || site === 'same-origin' || site === 'none') {
    return true;
  }
  const origin = headers.origin;
  if (origin && allowedOrigins.has(origin)) {
    return true;
  }
  const mode = String(headers['sec-fetch-mode'] || '').trim().toLowerCase();
  const dest = String(headers['sec-fetch-dest'] || '').trim().toLowerCase();

  // Apple Sign In uses OIDC response_mode=form_post (cross-site top-level POST navigation from appleid.apple.com)
  if (
    method === 'POST' &&
    pathname === '/api/auth/callback/apple' &&
    mode === 'navigate' &&
    dest === 'document' &&
    (!origin || origin === APPLE_ORIGIN)
  ) {
    return true;
  }

  // Native Auth.js completion is only reachable during an active native-start handoff
  // (browsers preserve Sec-Fetch-Site: cross-site across the IdP -> callback -> native-complete 302 chain).
  if (pathname === '/api/auth/native-complete') {
    return (
      method === 'GET' &&
      mode === 'navigate' &&
      dest !== 'object' &&
      dest !== 'embed' &&
      hasNativeHandoffCookieHeader(headers.cookie)
    );
  }

  const isNavAllowedPath =
    FETCH_METADATA_PUBLIC_NAV_PATHS.has(pathname) ||
    AUTHJS_NAV_PREFIXES.some((prefix) => pathname.startsWith(prefix));

  return (
    method === 'GET' &&
    mode === 'navigate' &&
    dest !== 'object' &&
    dest !== 'embed' &&
    isNavAllowedPath
  );
}

/**
 * Builds CORS headers for an allowlisted browser origin, preserving Fetch Metadata Vary tokens.
 */
export function buildCorsHeaders(origin, allowedOrigins, csrfHeaderName) {
  if (!origin || !allowedOrigins.has(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': `Content-Type, Authorization, ${csrfHeaderName}, X-Auth-Return-Redirect, X-Sheepshead-Api-Version, X-Sheepshead-App-Version, X-Sheepshead-Platform, X-Sheepshead-Profile-Id`,
    'Access-Control-Expose-Headers': 'X-Sheepshead-Api-Version, X-Sheepshead-Min-Api-Version, X-Sheepshead-Min-App-Version',
    Vary: 'Origin, Sec-Fetch-Dest, Sec-Fetch-Mode, Sec-Fetch-Site',
  };
}

/**
 * Builds baseline HTTP security headers for API responses.
 */
export function buildBaseSecurityHeaders(extraHeaders = {}) {
  return {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    Vary: 'Sec-Fetch-Dest, Sec-Fetch-Mode, Sec-Fetch-Site',
    ...extraHeaders,
  };
}

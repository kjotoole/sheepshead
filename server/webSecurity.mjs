export const SESSION_COOKIE_NAME = 'sheepshead_session';
export const HOST_SESSION_COOKIE_NAME = '__Host-sheepshead_session';
export const CLEAR_SITE_DATA_HEADER_VALUE = '"cookies", "cache"';

export const FETCH_METADATA_PUBLIC_NAV_PATHS = new Set([
  '/health',
  '/api/health',
  '/api/ready',
  '/api/version',
  '/api/auth/config',
  '/api/auth/native-callback',
]);

/**
 * Formats a hardened HttpOnly session cookie header value.
 * Uses the `__Host-` prefix when `secureCookie` is enabled and no explicit `cookieName` is given.
 */
export function buildSessionCookie(
  token,
  maxAgeSec,
  secureCookie,
  cookieName = secureCookie ? HOST_SESSION_COOKIE_NAME : SESSION_COOKIE_NAME,
) {
  const parts = [
    `${cookieName}=${token}`,
    `Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (secureCookie) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

/**
 * Builds cookie-clearing header value(s).
 * Under HTTPS (`secureCookie: true`), clears both `__Host-` and legacy session cookies.
 */
export function buildClearSessionCookies(secureCookie) {
  if (secureCookie) {
    return [
      buildSessionCookie('', 0, true, HOST_SESSION_COOKIE_NAME),
      buildSessionCookie('', 0, true, SESSION_COOKIE_NAME),
    ];
  }
  return buildSessionCookie('', 0, false, SESSION_COOKIE_NAME);
}

/**
 * Reads the session token from a parsed cookie Map, preferring `__Host-` over legacy name.
 */
export function resolveSessionCookieToken(cookies) {
  return cookies.get(HOST_SESSION_COOKIE_NAME) || cookies.get(SESSION_COOKIE_NAME) || null;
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
  return (
    method === 'GET' &&
    mode === 'navigate' &&
    dest !== 'object' &&
    dest !== 'embed' &&
    FETCH_METADATA_PUBLIC_NAV_PATHS.has(pathname)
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
    'Access-Control-Allow-Headers': `Content-Type, Authorization, ${csrfHeaderName}, X-Sheepshead-Api-Version, X-Sheepshead-App-Version, X-Sheepshead-Platform, X-Sheepshead-Profile-Id`,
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

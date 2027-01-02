import crypto from 'node:crypto';
import Apple from '@auth/core/providers/apple';
import Google from '@auth/core/providers/google';
import Keycloak from '@auth/core/providers/keycloak';

export const ALLOWED_AUTH_PROVIDERS = new Set(['google', 'apple', 'keycloak']);

const SAFE_INTERNAL_ROUTES = new Set([
  '/',
  '/profile',
  '/settings',
  '/play',
  '/multiplayer',
  '/training',
  '/history',
  '/join',
  '/room',
  '/auth/callback',
  '/api/auth/native-complete',
]);

const SAFE_POPUP_NONCE_RE = /^[A-Za-z0-9_-]{8,128}$/;
const SAFE_AUTH_ERROR_CODE_RE = /^[A-Za-z0-9_-]{1,64}$/;

const SAFE_ROOM_CODE_RE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{10}$/;
const SAFE_INVITE_TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;
const UNSAFE_TEXT_RE = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
const SAFE_EMAIL_RE =
  /^[^\s@<>()[\]\\,;:"]{1,64}@[^\s@<>()[\]\\,;:"]{1,190}\.[^\s@<>()[\]\\,;:"]{2,24}$/;
const ALLOWED_AVATAR_HOSTS = new Set([
  'lh3.googleusercontent.com',
  'lh4.googleusercontent.com',
  'lh5.googleusercontent.com',
  'lh6.googleusercontent.com',
  'googleusercontent.com',
  'ggpht.com',
]);

function base64UrlEncode(input) {
  return Buffer.from(input).toString('base64url');
}

/**
 * Generates an ES256-signed Apple Sign-In client secret JWT (valid up to 180 days;
 * defaults to 150 days) using Node's built-in `node:crypto`.
 */
export function generateAppleClientSecret({
  clientId,
  teamId,
  keyId,
  privateKeyPem,
  nowSeconds = Math.floor(Date.now() / 1000),
  ttlSeconds = 150 * 24 * 60 * 60,
} = {}) {
  const cleanClientId = String(clientId || '').trim();
  const cleanTeamId = String(teamId || '').trim();
  const cleanKeyId = String(keyId || '').trim();
  const normalizedPem = String(privateKeyPem || '')
    .replace(/\\n/g, '\n')
    .trim();

  if (!cleanClientId || !cleanTeamId || !cleanKeyId || !normalizedPem) {
    throw new Error('Apple client secret generation requires clientId, teamId, keyId, and privateKeyPem');
  }
  const safeTtl = Math.max(60, Math.min(180 * 24 * 60 * 60, Math.floor(Number(ttlSeconds) || 0)));

  const headerB64 = base64UrlEncode(JSON.stringify({ alg: 'ES256', kid: cleanKeyId, typ: 'JWT' }));
  const payloadB64 = base64UrlEncode(
    JSON.stringify({
      iss: cleanTeamId,
      iat: nowSeconds,
      exp: nowSeconds + safeTtl,
      aud: 'https://appleid.apple.com',
      sub: cleanClientId,
    }),
  );
  const signingInput = `${headerB64}.${payloadB64}`;
  const sig = crypto.sign('sha256', Buffer.from(signingInput, 'utf8'), {
    key: normalizedPem,
    dsaEncoding: 'ieee-p1363',
  });
  return `${signingInput}.${base64UrlEncode(sig)}`;
}

/**
 * Resolves Google, Apple, and opt-in E2E Keycloak provider configuration from explicit
 * options or environment variables.
 */
export function resolveAuthProvidersConfig(config = {}, env = process.env) {
  const googleClientId = String(
    config.googleClientId ?? env.AUTH_GOOGLE_ID ?? env.GOOGLE_CLIENT_ID ?? '',
  ).trim();
  const googleClientSecret = String(
    config.googleClientSecret ?? env.AUTH_GOOGLE_SECRET ?? env.GOOGLE_CLIENT_SECRET ?? '',
  ).trim();

  const appleClientId = String(
    config.appleClientId ?? env.AUTH_APPLE_ID ?? env.APPLE_CLIENT_ID ?? '',
  ).trim();
  let appleClientSecret = String(
    config.appleClientSecret ?? env.AUTH_APPLE_SECRET ?? env.APPLE_CLIENT_SECRET ?? '',
  ).trim();
  const appleTeamId = String(config.appleTeamId ?? env.AUTH_APPLE_TEAM_ID ?? '').trim();
  const appleKeyId = String(config.appleKeyId ?? env.AUTH_APPLE_KEY_ID ?? '').trim();
  const applePrivateKey = String(
    config.applePrivateKey ?? env.AUTH_APPLE_PRIVATE_KEY ?? '',
  ).trim();
  const appleConfiguredViaKey = Boolean(
    appleClientId && !appleClientSecret && appleTeamId && appleKeyId && applePrivateKey,
  );
  if (appleConfiguredViaKey) {
    try {
      appleClientSecret = generateAppleClientSecret({
        clientId: appleClientId,
        teamId: appleTeamId,
        keyId: appleKeyId,
        privateKeyPem: applePrivateKey,
      });
    } catch {
      appleClientSecret = '';
    }
  }

  const keycloakAllowed =
    config.allowKeycloakTestProvider !== undefined
      ? Boolean(config.allowKeycloakTestProvider)
      : env.NODE_ENV !== 'production' || env.ALLOW_KEYCLOAK_TEST_PROVIDER === '1';

  const kcConfig = config.keycloak || {};
  const keycloakClientId = String(kcConfig.clientId ?? env.AUTH_KEYCLOAK_ID ?? '').trim();
  const keycloakClientSecret = String(
    kcConfig.clientSecret ?? env.AUTH_KEYCLOAK_SECRET ?? '',
  ).trim();
  const keycloakIssuer = String(kcConfig.issuer ?? env.AUTH_KEYCLOAK_ISSUER ?? '')
    .trim()
    .replace(/\/+$/, '');

  const google =
    googleClientId && googleClientSecret
      ? { clientId: googleClientId, clientSecret: googleClientSecret }
      : null;
  const apple =
    appleClientId && appleClientSecret
      ? {
          clientId: appleClientId,
          clientSecret: appleClientSecret,
          ...(appleConfiguredViaKey
            ? {
                teamId: appleTeamId,
                keyId: appleKeyId,
                privateKeyPem: applePrivateKey,
              }
            : {}),
        }
      : null;
  const keycloak =
    keycloakAllowed && keycloakClientId && keycloakClientSecret && keycloakIssuer
      ? {
          clientId: keycloakClientId,
          clientSecret: keycloakClientSecret,
          issuer: keycloakIssuer,
        }
      : null;

  return {
    google,
    apple,
    keycloak,
    availability: {
      google: Boolean(google),
      apple: Boolean(apple),
      keycloak: Boolean(keycloak),
    },
    hasAnyProvider: Boolean(google || apple || keycloak),
  };
}

/**
 * Validates and normalizes internal redirect targets to prevent open-redirect attacks.
 */
export function resolveSafeAuthRedirect(url, baseUrl) {
  let base;
  try {
    base = new URL(baseUrl);
  } catch {
    return '/profile';
  }
  const fallback = `${base.origin}/profile`;
  if (typeof url !== 'string') return fallback;
  const trimmed = url.trim();
  if (!trimmed || UNSAFE_TEXT_RE.test(trimmed)) return fallback;

  let parsed;
  try {
    if (trimmed.startsWith('/')) {
      if (trimmed.startsWith('//') || trimmed.includes('\\')) return fallback;
      parsed = new URL(trimmed, base.origin);
    } else {
      parsed = new URL(trimmed);
    }
  } catch {
    return fallback;
  }

  if (parsed.origin !== base.origin) return fallback;
  const pathname = parsed.pathname;
  if (!SAFE_INTERNAL_ROUTES.has(pathname)) return fallback;

  if (pathname === '/join' || pathname === '/room') {
    const code = (parsed.searchParams.get('code') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!SAFE_ROOM_CODE_RE.test(code)) return fallback;
    const out = new URLSearchParams({ code });
    if (pathname === '/join') {
      const token = (parsed.searchParams.get('t') || '').trim();
      if (token) {
        if (!SAFE_INVITE_TOKEN_RE.test(token)) return fallback;
        out.set('t', token);
      }
    }
    if (parsed.searchParams.get('authReturn') === '1') {
      out.set('authReturn', '1');
    }
    return `${base.origin}${pathname}?${out.toString()}`;
  }

  if (pathname === '/auth/callback') {
    const out = new URLSearchParams();
    if (parsed.searchParams.get('popup') === '1') {
      out.set('popup', '1');
    }
    const nonce = (parsed.searchParams.get('nonce') || '').trim();
    if (nonce && SAFE_POPUP_NONCE_RE.test(nonce)) {
      out.set('nonce', nonce);
    }
    const rawReturnTo = parsed.searchParams.get('returnTo');
    if (rawReturnTo !== null) {
      const safeReturn = resolveSafeAuthRedirect(rawReturnTo, base.origin);
      let relReturn = '/profile';
      if (safeReturn.startsWith(base.origin)) {
        const candidateRel = safeReturn.slice(base.origin.length);
        const candidatePath = candidateRel.split('?')[0];
        if (candidatePath !== '/auth/callback' && candidatePath !== '/api/auth/native-complete') {
          relReturn = candidateRel || '/profile';
        }
      }
      out.set('returnTo', relReturn);
    }
    const errorCode = (parsed.searchParams.get('error') || '').trim();
    if (errorCode && SAFE_AUTH_ERROR_CODE_RE.test(errorCode)) {
      out.set('error', errorCode);
    }
    const qs = out.toString();
    return `${base.origin}/auth/callback${qs ? `?${qs}` : ''}`;
  }

  if (pathname === '/api/auth/native-complete') {
    const returnTo = parsed.searchParams.get('returnTo') || '/profile';
    const provider = parsed.searchParams.get('provider') || '';
    const handoff = (parsed.searchParams.get('handoff') || '').trim();
    const safeReturn = resolveSafeAuthRedirect(returnTo, base.origin);
    const relReturn = safeReturn.startsWith(base.origin)
      ? safeReturn.slice(base.origin.length)
      : '/profile';
    const out = new URLSearchParams({ returnTo: relReturn });
    if (ALLOWED_AUTH_PROVIDERS.has(provider)) {
      out.set('provider', provider);
    }
    if (/^[A-Za-z0-9_-]{32,128}$/.test(handoff)) {
      out.set('handoff', handoff);
    }
    return `${base.origin}${pathname}?${out.toString()}`;
  }

  return `${base.origin}${pathname}${parsed.search}`;
}

export function sanitizeAuthDisplayName(raw, fallback = 'Player') {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(UNSAFE_TEXT_RE, '').replace(/\s+/g, ' ').trim();
  return cleaned ? cleaned.slice(0, 16) : fallback;
}

export function sanitizeAuthEmail(raw) {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.replace(UNSAFE_TEXT_RE, '').trim().toLowerCase();
  if (!cleaned || cleaned.length > 254 || !SAFE_EMAIL_RE.test(cleaned)) return undefined;
  return cleaned;
}

export function sanitizeAuthAvatarUrl(raw) {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512 || UNSAFE_TEXT_RE.test(trimmed)) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return undefined;
    const host = parsed.hostname.toLowerCase();
    const ok =
      ALLOWED_AVATAR_HOSTS.has(host) ||
      host.endsWith('.googleusercontent.com') ||
      host.endsWith('.ggpht.com');
    if (!ok) return undefined;
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return undefined;
  }
}

/**
 * Evaluates Auth.js `callbacks.signIn` policy per provider:
 * - Google: require verified email (`email_verified === true`).
 * - Apple: require `sub`; if email is present require `email_verified` true/'true'.
 * - Keycloak: require `sub`; reject explicit `email_verified === false`.
 */
export function evaluateAuthSignInPolicy({ account, profile } = {}) {
  const provider = String(account?.provider || '').toLowerCase();
  if (!ALLOWED_AUTH_PROVIDERS.has(provider)) {
    return false;
  }
  if (!profile || typeof profile !== 'object') {
    return false;
  }
  if (provider === 'google') {
    return profile.email_verified === true;
  }
  if (provider === 'apple') {
    if (typeof profile.sub !== 'string' || !profile.sub.trim()) return false;
    if (profile.email !== undefined && profile.email !== null && profile.email !== '') {
      return profile.email_verified === true || profile.email_verified === 'true';
    }
    return true;
  }
  // Keycloak (E2E test provider)
  if (typeof profile.sub !== 'string' || !profile.sub.trim()) return false;
  if (profile.email_verified === false) return false;
  return true;
}

/**
 * Builds the complete Auth.js configuration object shared by `ExpressAuth` and `getSession`.
 */
export function buildAuthJsConfig({
  adapter,
  providersConfig,
  secret,
  secureCookie = false,
  logger = null,
  onProfileSync = null,
}) {
  const providers = [];

  if (providersConfig.google) {
    providers.push(
      Google({
        clientId: providersConfig.google.clientId,
        clientSecret: providersConfig.google.clientSecret,
        authorization: {
          params: {
            prompt: 'select_account',
            scope: 'openid email profile',
          },
        },
      }),
    );
  }

  if (providersConfig.apple) {
    providers.push(
      Apple({
        clientId: providersConfig.apple.clientId,
        clientSecret: providersConfig.apple.clientSecret,
      }),
    );
  }

  if (providersConfig.keycloak) {
    providers.push(
      Keycloak({
        clientId: providersConfig.keycloak.clientId,
        clientSecret: providersConfig.keycloak.clientSecret,
        issuer: providersConfig.keycloak.issuer,
        checks: ['pkce', 'state'],
      }),
    );
  }

  const sessionMaxAgeSec = 30 * 24 * 60 * 60; // 30 days
  const sessionCookieName = secureCookie
    ? '__Secure-authjs.session-token'
    : 'authjs.session-token';
  const csrfCookieName = secureCookie
    ? '__Host-authjs.csrf-token'
    : 'authjs.csrf-token';
  const callbackCookieName = secureCookie
    ? '__Secure-authjs.callback-url'
    : 'authjs.callback-url';

  return {
    basePath: '/api/auth',
    trustHost: true,
    secret,
    adapter,
    providers,
    useSecureCookies: secureCookie,
    session: {
      strategy: 'database',
      maxAge: sessionMaxAgeSec,
      updateAge: 24 * 60 * 60,
    },
    cookies: {
      sessionToken: {
        name: sessionCookieName,
        options: {
          httpOnly: true,
          sameSite: 'lax',
          path: '/',
          secure: secureCookie,
        },
      },
      callbackUrl: {
        name: callbackCookieName,
        options: {
          httpOnly: true,
          sameSite: 'lax',
          path: '/',
          secure: secureCookie,
        },
      },
      csrfToken: {
        name: csrfCookieName,
        options: {
          httpOnly: true,
          sameSite: 'lax',
          path: '/',
          secure: secureCookie,
        },
      },
    },
    pages: {
      signIn: '/profile',
      error: '/auth/callback',
    },
    callbacks: {
      async signIn({ account, profile }) {
        const allowed = evaluateAuthSignInPolicy({ account, profile });
        if (!allowed) {
          logger?.warn?.('authjs_signin_denied', 'Sign-in rejected by provider policy', {
            context: { provider: account?.provider || 'unknown' },
          });
        }
        return allowed;
      },
      async redirect({ url, baseUrl }) {
        return resolveSafeAuthRedirect(url, baseUrl);
      },
      async session({ session, user }) {
        if (session?.user && user?.id) {
          session.user.id = user.id;
        }
        return session;
      },
    },
    events: {
      async signIn({ user, account, profile }) {
        if (typeof onProfileSync === 'function' && user?.id) {
          try {
            await onProfileSync({ user, account, profile });
          } catch (err) {
            logger?.error?.('authjs_profile_sync_failed', err?.message || 'Profile sync on signIn failed', {
              context: { provider: account?.provider || 'unknown' },
            });
          }
        }
      },
    },
    logger: {
      error(err) {
        logger?.error?.('authjs_error', String(err?.message || err), {
          errorName: err?.name,
        });
      },
      warn(code) {
        logger?.warn?.('authjs_warn', String(code));
      },
      debug() {},
    },
  };
}

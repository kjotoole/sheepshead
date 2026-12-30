export type AuthPlatformOs = 'web' | 'ios' | 'android' | 'windows' | 'macos';

export interface ResolveAuthApiUrlParams {
  platformOs: AuthPlatformOs;
  envApiUrl?: string;
  webOrigin?: string;
}

export function sanitizeApiUrl(raw: string | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const isLocalhost =
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '::1' ||
      parsed.hostname === '[::1]';
    if (parsed.protocol !== 'https:' && !(isLocalhost && parsed.protocol === 'http:')) {
      return '';
    }
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
  } catch {
    return '';
  }
}

export function isLocalhostUrl(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '::1' ||
      parsed.hostname === '[::1]'
    );
  } catch {
    return false;
  }
}

/**
 * Resolves the API base URL for auth/profile/online requests.
 * On web, any non-localhost HTTPS origin MUST stay strictly same-origin so browser
 * requests satisfy `connect-src 'self'` CSP, `SameSite=Lax` / `__Secure-` cookies,
 * and Fetch Metadata isolation across custom domains and Cloud Run URLs.
 */
export function resolveAuthApiUrl({
  platformOs,
  envApiUrl,
  webOrigin,
}: ResolveAuthApiUrlParams): string {
  const cleanEnvUrl = sanitizeApiUrl(envApiUrl);
  if (platformOs !== 'web') {
    return cleanEnvUrl;
  }

  const cleanWebOrigin = sanitizeApiUrl(webOrigin);
  if (cleanWebOrigin && cleanWebOrigin.startsWith('https://') && !isLocalhostUrl(cleanWebOrigin)) {
    return cleanWebOrigin;
  }
  return cleanEnvUrl || cleanWebOrigin;
}

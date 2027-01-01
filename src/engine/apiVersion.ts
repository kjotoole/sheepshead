export const CURRENT_API_VERSION = 1;
/** @public Loaded dynamically by server/authServer.mjs */
export const SUPPORTED_API_VERSIONS = [1] as const;
export const API_PREFIX = '/api/v1';
/** @public Loaded dynamically by server/authServer.mjs */
export const DEFAULT_MIN_SUPPORTED_API_VERSION = 1;
/** @public Loaded dynamically by server/authServer.mjs */
export const DEFAULT_MIN_SUPPORTED_APP_VERSION = '1.0.0';

/** @public Loaded dynamically by server/authServer.mjs */
export const API_VERSION_HEADER = 'x-sheepshead-api-version';
/** @public Loaded dynamically by server/authServer.mjs */
export const APP_VERSION_HEADER = 'x-sheepshead-app-version';

export const PLAY_STORE_URL =
  'https://play.google.com/store/apps/details?id=dev.otoole.sheepshead';
export const PLAY_STORE_MARKET_URL = 'market://details?id=dev.otoole.sheepshead';

const ALLOWED_STORE_HOSTS = new Set(['play.google.com', 'apps.apple.com']);

/**
 * Validates a server-supplied app store URL before passing it to Linking.openURL().
 * Requires https: protocol and an allowlisted store hostname; falls back to PLAY_STORE_URL.
 */
export function sanitizeStoreUrl(raw: unknown, fallback: string = PLAY_STORE_URL): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return fallback;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return fallback;
    if (parsed.username || parsed.password) return fallback;
    if (!ALLOWED_STORE_HOSTS.has(parsed.hostname.toLowerCase())) return fallback;
    return parsed.toString();
  } catch {
    return fallback;
  }
}

export type SemverTuple = [number, number, number];

const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+][0-9A-Za-z.+-]+)?$/;
const VERSIONED_API_PATH_RE = /^\/api\/v(\d+)(?:(\/.*)|$)/;

/**
 * Parses a SemVer string (MAJOR.MINOR.PATCH with optional pre-release/build suffix).
 * Returns null if the input is not a valid SemVer string.
 */
export function parseSemver(raw: unknown): SemverTuple | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const match = SEMVER_RE.exec(trimmed);
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch)
  ) {
    return null;
  }
  return [major, minor, patch];
}

/**
 * Compares two SemVer strings. Returns -1 if a < b, 1 if a > b, and 0 if equal or unparseable.
 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) {
    if (pa[i] < pb[i]) return -1;
    if (pa[i] > pb[i]) return 1;
  }
  return 0;
}

export interface CanonicalizedApiPath {
  canonicalPath: string;
  requestedApiVersion: number;
  isVersioned: boolean;
  unsupportedVersion: boolean;
}

/**
 * Normalizes `/api/v1/*` and unversioned legacy `/api/*` paths to the canonical
 * internal `/api/*` route shape while detecting unsupported `/api/v<N>/*` versions.
 */
export function canonicalizeApiPath(pathname: string): CanonicalizedApiPath {
  const match = VERSIONED_API_PATH_RE.exec(pathname);
  if (match) {
    const version = Number(match[1]);
    const rest = match[2] || '';
    if (version === CURRENT_API_VERSION) {
      return {
        canonicalPath: `/api${rest}`,
        requestedApiVersion: version,
        isVersioned: true,
        unsupportedVersion: false,
      };
    }
    return {
      canonicalPath: pathname,
      requestedApiVersion: version,
      isVersioned: true,
      unsupportedVersion: true,
    };
  }

  return {
    canonicalPath: pathname,
    requestedApiVersion: CURRENT_API_VERSION,
    isVersioned: false,
    unsupportedVersion: false,
  };
}

export interface ClientCompatibilityInput {
  clientApiVersion?: number | null;
  clientAppVersion?: string | null;
  minSupportedApiVersion: number;
  minSupportedAppVersion: string;
  latestAppVersion?: string | null;
  maxSupportedApiVersion?: number;
}

export interface ClientCompatibilityResult {
  compatible: boolean;
  updateRequired: boolean;
  updateRecommended: boolean;
  reason?: string;
}

/**
 * Evaluates whether a client's API version and installed app version remain
 * compatible with the deployed backend.
 *
 * - Missing `clientApiVersion` defaults to 1 (legacy v1 client).
 * - Missing `clientAppVersion` does NOT fail the `minSupportedAppVersion` check
 *   so already-shipped 1.0.0 builds without version headers keep working unless
 *   `minSupportedApiVersion` is raised above 1.
 */
export function evaluateClientCompatibility(
  params: ClientCompatibilityInput,
): ClientCompatibilityResult {
  const {
    clientApiVersion,
    clientAppVersion,
    minSupportedApiVersion,
    minSupportedAppVersion,
    latestAppVersion,
    maxSupportedApiVersion = CURRENT_API_VERSION,
  } = params;

  const effectiveApiVersion =
    typeof clientApiVersion === 'number' && Number.isFinite(clientApiVersion)
      ? Math.floor(clientApiVersion)
      : CURRENT_API_VERSION;

  if (effectiveApiVersion < minSupportedApiVersion) {
    return {
      compatible: false,
      updateRequired: true,
      updateRecommended: false,
      reason: `API version ${effectiveApiVersion} is below minimum supported version ${minSupportedApiVersion}.`,
    };
  }

  if (effectiveApiVersion > maxSupportedApiVersion) {
    return {
      compatible: false,
      updateRequired: false,
      updateRecommended: false,
      reason: `API version ${effectiveApiVersion} is not yet supported by this server.`,
    };
  }

  const parsedApp = parseSemver(clientAppVersion);
  if (parsedApp && parseSemver(minSupportedAppVersion)) {
    if (compareSemver(clientAppVersion as string, minSupportedAppVersion) < 0) {
      return {
        compatible: false,
        updateRequired: true,
        updateRecommended: false,
        reason: `App version ${clientAppVersion} is below minimum supported version ${minSupportedAppVersion}.`,
      };
    }
  }

  let updateRecommended = false;
  if (parsedApp && latestAppVersion && parseSemver(latestAppVersion)) {
    updateRecommended = compareSemver(clientAppVersion as string, latestAppVersion) < 0;
  }

  return {
    compatible: true,
    updateRequired: false,
    updateRecommended,
  };
}

const SAFE_BUILD_ID_RE = /^[A-Za-z0-9._-]{1,48}$/;

/**
 * Sanitizes a build identifier (short git SHA, Cloud Run revision, native build number).
 * Returns null if empty or containing disallowed characters.
 */
export function sanitizeBuildId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || !SAFE_BUILD_ID_RE.test(trimmed)) return null;
  return trimmed;
}

export interface ResolveClientBuildIdInput {
  envBuild?: unknown;
  extraBuild?: unknown;
  nativeBuildVersion?: unknown;
}

/**
 * Resolves the client build identifier in priority order:
 * 1. Explicit `EXPO_PUBLIC_APP_BUILD` env var
 * 2. Embedded `expo.extra.appBuild` (populated by `app.config.js`)
 * 3. Optional native build number fallback (Android `versionCode` / iOS `buildNumber`)
 */
export function resolveClientBuildId(input: ResolveClientBuildIdInput): string | null {
  const envBuild = sanitizeBuildId(input.envBuild);
  if (envBuild) return envBuild;
  const extraBuild = sanitizeBuildId(input.extraBuild);
  if (extraBuild) return extraBuild;
  if (
    typeof input.nativeBuildVersion === 'number' &&
    Number.isInteger(input.nativeBuildVersion) &&
    input.nativeBuildVersion > 0
  ) {
    return sanitizeBuildId(String(input.nativeBuildVersion));
  }
  return sanitizeBuildId(input.nativeBuildVersion);
}

function formatPlatformLabel(platform?: string | null): string | null {
  if (!platform || typeof platform !== 'string') return null;
  const lower = platform.trim().toLowerCase();
  if (!lower) return null;
  if (lower === 'ios') return 'iOS';
  if (lower === 'android') return 'Android';
  if (lower === 'web') return 'Web';
  return platform.trim();
}

export interface FormatVersionLabelParams {
  version?: string | null;
  build?: string | null;
  apiVersion?: number | null;
  platform?: string | null;
}

/**
 * Formats a human-readable version label such as `v1.0.0 (abc12345) · Web · API v1`.
 */
export function formatVersionLabel(params: FormatVersionLabelParams): string {
  const rawVersion = typeof params.version === 'string' ? params.version.trim() : '';
  if (!rawVersion) return 'Unknown';

  const prefixed = /^v/i.test(rawVersion) ? `v${rawVersion.slice(1)}` : `v${rawVersion}`;
  const build = sanitizeBuildId(params.build);
  const head = build ? `${prefixed} (${build})` : prefixed;

  const parts = [head];
  const platformLabel = formatPlatformLabel(params.platform);
  if (platformLabel) parts.push(platformLabel);

  if (
    typeof params.apiVersion === 'number' &&
    Number.isInteger(params.apiVersion) &&
    params.apiVersion >= 1
  ) {
    parts.push(`API v${params.apiVersion}`);
  }

  return parts.join(' · ');
}

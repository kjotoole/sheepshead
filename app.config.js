const { execFileSync } = require('child_process');
const baseConfig = require('./app.json');

const SAFE_BUILD_ID_RE = /^[A-Za-z0-9._-]{1,48}$/;
const SAFE_APP_ID_RE = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_-]+)+$/;
const ANDROID_APP_LINK_PATH_PREFIXES = ['/join', '/room'];

function resolveOptionalAppId(raw) {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (!SAFE_APP_ID_RE.test(trimmed)) {
    throw new Error(`Invalid appId override: "${trimmed}"`);
  }
  return trimmed;
}

function resolveAppBuild() {
  const envBuild = (process.env.EXPO_PUBLIC_APP_BUILD || '').trim();
  if (envBuild && SAFE_BUILD_ID_RE.test(envBuild)) {
    return envBuild;
  }
  try {
    const gitSha = execFileSync('git', ['rev-parse', '--short=8', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (gitSha && SAFE_BUILD_ID_RE.test(gitSha)) {
      return gitSha;
    }
  } catch {
    // .git may be absent inside Docker web-builder or EAS_NO_VCS uploads
  }
  return '';
}

function extractNonLocalHttpsHost(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return '';
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return '';
    return parsed.hostname;
  } catch {
    return '';
  }
}

module.exports = ({ config }) => {
  const expo = {
    ...baseConfig.expo,
    ...config,
    ios: {
      ...baseConfig.expo.ios,
      ...(config?.ios || {}),
    },
    android: {
      ...baseConfig.expo.android,
      ...(config?.android || {}),
    },
    extra: {
      ...baseConfig.expo.extra,
      ...(config?.extra || {}),
      router: {
        ...(baseConfig.expo.extra?.router || {}),
        ...(config?.extra?.router || {}),
        sitemap: false,
      },
    },
  };

  const androidAppIdOverride = resolveOptionalAppId(process.env.ANDROID_APP_ID);
  if (androidAppIdOverride) {
    expo.android.package = androidAppIdOverride;
  }

  const iosAppIdOverride = resolveOptionalAppId(process.env.IOS_APP_ID);
  if (iosAppIdOverride) {
    expo.ios.bundleIdentifier = iosAppIdOverride;
  }

  const owner = (process.env.EXPO_OWNER || '').trim();
  if (owner) {
    expo.owner = owner;
  }

  const easProjectId = (process.env.EAS_PROJECT_ID || '').trim();
  if (easProjectId) {
    expo.extra = {
      ...expo.extra,
      eas: {
        ...(expo.extra?.eas || {}),
        projectId: easProjectId,
      },
    };
  }

  const appBuild = resolveAppBuild();
  if (appBuild) {
    expo.extra = {
      ...expo.extra,
      appBuild,
    };
  }

  const apiHost = extractNonLocalHttpsHost(process.env.EXPO_PUBLIC_AUTH_API_URL);
  if (apiHost) {
    expo.android.intentFilters = [
      {
        action: 'VIEW',
        autoVerify: true,
        data: ANDROID_APP_LINK_PATH_PREFIXES.map((pathPrefix) => ({
          scheme: 'https',
          host: apiHost,
          pathPrefix,
        })),
        category: ['BROWSABLE', 'DEFAULT'],
      },
    ];
  }

  return expo;
};

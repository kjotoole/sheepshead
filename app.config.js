const baseConfig = require('./app.json');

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
    android: {
      ...baseConfig.expo.android,
      ...(config?.android || {}),
    },
    extra: {
      ...baseConfig.expo.extra,
      ...(config?.extra || {}),
    },
  };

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

  const apiHost = extractNonLocalHttpsHost(process.env.EXPO_PUBLIC_AUTH_API_URL);
  if (apiHost) {
    expo.android.intentFilters = [
      {
        action: 'VIEW',
        autoVerify: true,
        data: [
          {
            scheme: 'https',
            host: apiHost,
            pathPrefix: '/',
          },
        ],
        category: ['BROWSABLE', 'DEFAULT'],
      },
    ];
  }

  return expo;
};

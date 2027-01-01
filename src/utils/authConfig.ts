import { Platform } from 'react-native';
import { resolveAuthApiUrl } from './authConfigCore';

export interface AuthRuntimeConfig {
  authApiUrl: string;
  isBackendConfigured: boolean;
}

export function getAuthRuntimeConfig(): AuthRuntimeConfig {
  const webOrigin =
    Platform.OS === 'web' && typeof window !== 'undefined' ? window.location?.origin : undefined;
  const authApiUrl = resolveAuthApiUrl({
    platformOs: Platform.OS,
    envApiUrl: process.env.EXPO_PUBLIC_AUTH_API_URL,
    webOrigin,
  });

  return {
    authApiUrl,
    isBackendConfigured: Boolean(authApiUrl),
  };
}

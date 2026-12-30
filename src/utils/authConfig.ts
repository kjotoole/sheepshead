import { Platform } from 'react-native';
import { resolveAuthApiUrl } from './authConfigCore';

export interface AuthRuntimeConfig {
  googleClientId: string;
  googleIosClientId: string;
  googleAndroidClientId: string;
  googlePlayGamesAppId: string;
  authApiUrl: string;
  activeGoogleClientId: string;
  isGoogleOAuthConfigured: boolean;
  isBackendConfigured: boolean;
  isPlayGamesConfigured: boolean;
  isAndroidPlayGamesNative: boolean;
  missingConfigKeys: string[];
}

export function getAuthRuntimeConfig(): AuthRuntimeConfig {
  const googleClientId = (process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID ?? '').trim();
  const googleIosClientId = (process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID ?? '').trim();
  const googleAndroidClientId = (process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID ?? '').trim();
  const googlePlayGamesAppId = (process.env.EXPO_PUBLIC_GOOGLE_PLAY_GAMES_APP_ID ?? '').trim();
  const webOrigin =
    Platform.OS === 'web' && typeof window !== 'undefined' ? window.location?.origin : undefined;
  const authApiUrl = resolveAuthApiUrl({
    platformOs: Platform.OS,
    envApiUrl: process.env.EXPO_PUBLIC_AUTH_API_URL,
    webOrigin,
  });

  const activeGoogleClientId =
    Platform.OS === 'ios' && googleIosClientId
      ? googleIosClientId
      : Platform.OS === 'android' && googleAndroidClientId
        ? googleAndroidClientId
        : googleClientId;

  const isBackendConfigured = Boolean(authApiUrl);
  // Auth.js discovers configured providers dynamically from GET /api/auth/config
  const isGoogleOAuthConfigured = Boolean(activeGoogleClientId || isBackendConfigured);
  const isPlayGamesConfigured = Boolean(
    googlePlayGamesAppId || (isGoogleOAuthConfigured && isBackendConfigured),
  );
  const isAndroidPlayGamesNative = Platform.OS === 'android' && Boolean(googlePlayGamesAppId);

  const missingConfigKeys: string[] = [];
  if (!authApiUrl) {
    missingConfigKeys.push('EXPO_PUBLIC_AUTH_API_URL');
  }

  return {
    googleClientId,
    googleIosClientId,
    googleAndroidClientId,
    googlePlayGamesAppId,
    authApiUrl,
    activeGoogleClientId,
    isGoogleOAuthConfigured,
    isBackendConfigured,
    isPlayGamesConfigured,
    isAndroidPlayGamesNative,
    missingConfigKeys,
  };
}

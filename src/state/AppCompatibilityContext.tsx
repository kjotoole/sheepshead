import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  CURRENT_API_VERSION,
  evaluateClientCompatibility,
  PLAY_STORE_URL,
} from '../engine/apiVersion';
import { getAuthRuntimeConfig } from '../utils/authConfig';
import {
  buildVersionedApiUrl,
  getClientVersionHeaders,
  getInstalledAppVersion,
  subscribeUpgradeRequired,
} from '../utils/clientVersion';

export interface AppCompatibilityState {
  updateRequired: boolean;
  updateRecommended: boolean;
  minSupportedAppVersion: string | null;
  latestAppVersion: string | null;
  storeUrl: string;
  requiredDismissedForOffline: boolean;
  recommendedDismissed: boolean;
  dismissRequiredForOffline: () => void;
  dismissRecommended: () => void;
  recheckVersion: () => Promise<void>;
}

const defaultState: AppCompatibilityState = {
  updateRequired: false,
  updateRecommended: false,
  minSupportedAppVersion: null,
  latestAppVersion: null,
  storeUrl: PLAY_STORE_URL,
  requiredDismissedForOffline: false,
  recommendedDismissed: false,
  dismissRequiredForOffline: () => {},
  dismissRecommended: () => {},
  recheckVersion: async () => {},
};

const AppCompatibilityContext = createContext<AppCompatibilityState>(defaultState);

export function AppCompatibilityProvider({ children }: { children: React.ReactNode }) {
  const [updateRequired, setUpdateRequired] = useState(false);
  const [updateRecommended, setUpdateRecommended] = useState(false);
  const [minSupportedAppVersion, setMinSupportedAppVersion] = useState<string | null>(null);
  const [latestAppVersion, setLatestAppVersion] = useState<string | null>(null);
  const [storeUrl, setStoreUrl] = useState(PLAY_STORE_URL);
  const [requiredDismissedForOffline, setRequiredDismissedForOffline] = useState(false);
  const [recommendedDismissed, setRecommendedDismissed] = useState(false);

  const recheckVersion = useCallback(async () => {
    const config = getAuthRuntimeConfig();
    if (!config.isBackendConfigured) return;
    try {
      const resp = await fetch(buildVersionedApiUrl(config.authApiUrl, '/version'), {
        method: 'GET',
        headers: getClientVersionHeaders(),
      });
      if (!resp.ok) return;
      const data = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
      if (!data) return;

      const minApi = typeof data.minSupportedApiVersion === 'number' ? data.minSupportedApiVersion : 1;
      const minApp =
        typeof data.minSupportedAppVersion === 'string' ? data.minSupportedAppVersion : '1.0.0';
      const latestApp =
        typeof data.latestAppVersion === 'string' ? data.latestAppVersion : null;
      const urls = data.storeUrls as Record<string, unknown> | undefined;
      const androidStoreUrl =
        typeof urls?.android === 'string' && urls.android.trim()
          ? urls.android.trim()
          : PLAY_STORE_URL;

      const compat = evaluateClientCompatibility({
        clientApiVersion: CURRENT_API_VERSION,
        clientAppVersion: getInstalledAppVersion(),
        minSupportedApiVersion: minApi,
        minSupportedAppVersion: minApp,
        latestAppVersion: latestApp,
      });

      setMinSupportedAppVersion(minApp);
      setLatestAppVersion(latestApp);
      setStoreUrl(androidStoreUrl);
      if (compat.updateRequired) {
        setUpdateRequired(true);
        setUpdateRecommended(false);
      } else {
        setUpdateRequired(false);
        setUpdateRecommended(compat.updateRecommended);
      }
    } catch {
      // Fail open when offline so Solo vs. Bots and Pass & Play are never blocked
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      recheckVersion().catch(() => {});
    }, 0);
    return () => clearTimeout(timer);
  }, [recheckVersion]);

  useEffect(() => {
    return subscribeUpgradeRequired((event) => {
      if (event.minSupportedAppVersion) setMinSupportedAppVersion(event.minSupportedAppVersion);
      if (event.latestAppVersion) setLatestAppVersion(event.latestAppVersion);
      if (event.storeUrl) setStoreUrl(event.storeUrl);
      setUpdateRequired(true);
      setUpdateRecommended(false);
      setRequiredDismissedForOffline(false);
    });
  }, []);

  const dismissRequiredForOffline = useCallback(() => {
    setRequiredDismissedForOffline(true);
  }, []);

  const dismissRecommended = useCallback(() => {
    setRecommendedDismissed(true);
  }, []);

  return (
    <AppCompatibilityContext.Provider
      value={{
        updateRequired,
        updateRecommended,
        minSupportedAppVersion,
        latestAppVersion,
        storeUrl,
        requiredDismissedForOffline,
        recommendedDismissed,
        dismissRequiredForOffline,
        dismissRecommended,
        recheckVersion,
      }}
    >
      {children}
    </AppCompatibilityContext.Provider>
  );
}

export function useAppCompatibility(): AppCompatibilityState {
  return useContext(AppCompatibilityContext);
}

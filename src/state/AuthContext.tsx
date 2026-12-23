import AsyncStorage from '@react-native-async-storage/async-storage';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActiveMatchSnapshot,
  isValidActiveMatchSnapshot,
} from '../engine/matchSession';
import {
  CareerHandMeta,
  createInitialProfileStore,
  getLinkedAccount,
  getProfileStorageKeys,
  GUEST_PROFILE_ID,
  hasMeaningfulGuestProgress,
  mergeGuestProfileIntoRegistered,
  PROFILE_STORE_STORAGE_KEY,
  ProfileStorageKeys,
  ProfileStoreSnapshot,
  recordCareerHandResult,
  removeProfileFromStore,
  unlinkProviderFromProfile,
  upsertProfileInStore,
  UserProfileRecord,
  validateProfileStore,
} from '../engine/profiles';
import { sanitizePlayerNameInput, validatePersistedSettings } from '../engine/settingsValidation';
import { AuthRuntimeConfig, getAuthRuntimeConfig } from '../utils/authConfig';
import { logger } from '../utils/logger';
import {
  completeGoogleOAuthCallback,
  deleteAccountOnBackend,
  fetchBackendProfile,
  fetchBackendSession,
  logoutFromBackend,
  OAuthCallbackResult,
  pushBackendProfile,
  startGoogleOAuthFlow,
  unlinkGooglePlayOnBackend,
} from '../utils/oauthClient';

export type CloudSyncStatus =
  | 'local-only'
  | 'idle'
  | 'syncing'
  | 'synced'
  | 'offline'
  | 'session-expired'
  | 'error';

export interface PendingGuestImport {
  targetProfileId: string;
  targetProfileName: string;
  guestRating: number;
  guestHandsPlayed: number;
  guestLessonsCount: number;
  guestHasActiveMatch: boolean;
}

interface AuthContextValue {
  hydrated: boolean;
  store: ProfileStoreSnapshot;
  activeProfile: UserProfileRecord;
  profiles: UserProfileRecord[];
  isGuest: boolean;
  isAuthenticated: boolean;
  storageKeys: ProfileStorageKeys;
  authConfig: AuthRuntimeConfig;
  authBusy: boolean;
  authError: string | null;
  syncStatus: CloudSyncStatus;
  lastSyncedAt: number | null;
  pendingGuestImport: PendingGuestImport | null;
  clearAuthError: () => void;
  signInWithGoogle: (returnTo?: string) => Promise<{ ok: boolean; error?: string; redirected?: boolean }>;
  completeOAuthCallback: (params: {
    code?: string;
    state?: string;
    error?: string;
  }) => Promise<OAuthCallbackResult>;
  linkGooglePlay: (returnTo?: string) => Promise<{ ok: boolean; error?: string; redirected?: boolean }>;
  unlinkGooglePlay: () => Promise<{ ok: boolean; error?: string }>;
  signOut: () => Promise<void>;
  continueAsGuest: () => void;
  switchToProfile: (profileId: string) => void;
  updateProfileDisplayName: (name: string) => void;
  recordProfileHandResult: (seatDelta: number, meta?: CareerHandMeta) => void;
  resolveGuestImport: (importGuestData: boolean) => Promise<void>;
  syncNow: () => Promise<void>;
  deleteActiveAccount: () => Promise<{ ok: boolean; error?: string }>;
  scheduleCloudSync: () => void;
  registerSettingsSync: (fns: {
    getSnapshot: () => unknown;
    applySnapshot: (raw: unknown) => void;
  }) => () => void;
  registerMatchSync: (fns: {
    getSnapshot: () => ActiveMatchSnapshot | null;
    applySnapshot: (raw: ActiveMatchSnapshot | null) => void;
  }) => () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [store, setStore] = useState<ProfileStoreSnapshot>(() => createInitialProfileStore());
  const storeRef = useRef<ProfileStoreSnapshot>(store);
  const [hydrated, setHydrated] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const authConfig = useMemo(() => getAuthRuntimeConfig(), []);
  const [syncStatus, setSyncStatus] = useState<CloudSyncStatus>(() =>
    authConfig.isBackendConfigured ? 'idle' : 'local-only',
  );
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [pendingGuestImport, setPendingGuestImport] = useState<PendingGuestImport | null>(null);

  const settingsSyncRef = useRef<{
    getSnapshot: () => unknown;
    applySnapshot: (raw: unknown) => void;
  } | null>(null);
  const matchSyncRef = useRef<{
    getSnapshot: () => ActiveMatchSnapshot | null;
    applySnapshot: (raw: ActiveMatchSnapshot | null) => void;
  } | null>(null);
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const syncInFlightRef = useRef(false);
  const backendSessionActiveRef = useRef(false);

  const persistStore = useCallback(
    (updater: (prev: ProfileStoreSnapshot) => ProfileStoreSnapshot) => {
      setStore((prev) => {
        const next = updater(prev);
        storeRef.current = next;
        AsyncStorage.setItem(PROFILE_STORE_STORAGE_KEY, JSON.stringify(next)).catch(() => {});
        return next;
      });
    },
    [],
  );

  useEffect(() => {
    storeRef.current = store;
  }, [store]);

  // Register adapters from GameSettingsProvider & ActiveMatchProvider
  const registerSettingsSync = useCallback(
    (fns: { getSnapshot: () => unknown; applySnapshot: (raw: unknown) => void }) => {
      settingsSyncRef.current = fns;
      return () => {
        if (settingsSyncRef.current === fns) settingsSyncRef.current = null;
      };
    },
    [],
  );

  const registerMatchSync = useCallback(
    (fns: {
      getSnapshot: () => ActiveMatchSnapshot | null;
      applySnapshot: (raw: ActiveMatchSnapshot | null) => void;
    }) => {
      matchSyncRef.current = fns;
      return () => {
        if (matchSyncRef.current === fns) matchSyncRef.current = null;
      };
    },
    [],
  );

  const clearAuthError = useCallback(() => setAuthError(null), []);

  // Hydrate persisted profile store + verify live backend session on startup
  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(PROFILE_STORE_STORAGE_KEY)
      .then(async (raw) => {
        if (!active) return;
        let current = createInitialProfileStore();
        if (raw) {
          try {
            const parsed: unknown = JSON.parse(raw);
            const validated = validateProfileStore(parsed);
            if (validated) {
              current = validated;
            } else {
              AsyncStorage.removeItem(PROFILE_STORE_STORAGE_KEY).catch(() => {});
            }
          } catch {
            AsyncStorage.removeItem(PROFILE_STORE_STORAGE_KEY).catch(() => {});
          }
        }
        storeRef.current = current;
        setStore(current);

        // If backend Auth API is configured, confirm session validity silently
        if (authConfig.isBackendConfigured) {
          const session = await fetchBackendSession();
          if (!active) return;
          if (session?.authenticated && session.profile) {
            const serverProfile = session.profile;
            const nextStore = upsertProfileInStore(
              { ...storeRef.current, activeProfileId: serverProfile.id },
              {
                ...serverProfile,
                lastActiveAt: Date.now(),
              },
            );
            storeRef.current = nextStore;
            setStore(nextStore);
            AsyncStorage.setItem(PROFILE_STORE_STORAGE_KEY, JSON.stringify(nextStore)).catch(() => {});
            backendSessionActiveRef.current = true;
            setSyncStatus('synced');
          } else if (session && !session.authenticated) {
            backendSessionActiveRef.current = false;
            if (storeRef.current.activeProfileId !== GUEST_PROFILE_ID) {
              setSyncStatus('session-expired');
              logger.warn(
                'auth_session_expired',
                'Backend session is not active for cached signed-in profile; pausing auto-sync until re-auth.',
                { report: false },
              );
            } else {
              setSyncStatus('idle');
            }
          } else {
            setSyncStatus('offline');
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setHydrated(true);
      });

    return () => {
      active = false;
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    };
  }, [authConfig.isBackendConfigured]);

  const activeProfile = useMemo(() => {
    const found = store.profiles.find((p) => p.id === store.activeProfileId);
    if (found) return found;
    return store.profiles.find((p) => p.id === GUEST_PROFILE_ID) ?? store.profiles[0];
  }, [store.activeProfileId, store.profiles]);

  const storageKeys = useMemo(
    () => getProfileStorageKeys(activeProfile.id),
    [activeProfile.id],
  );

  const isGuest = activeProfile.id === GUEST_PROFILE_ID;
  const isAuthenticated =
    !isGuest && Boolean(getLinkedAccount(activeProfile, 'google')?.verified);

  const applyServerStateForProfile = useCallback(
    async (profileId: string, rawSettings: unknown, rawActiveMatch: unknown) => {
      const keys = getProfileStorageKeys(profileId);
      if (rawSettings !== null && rawSettings !== undefined) {
        const validated = validatePersistedSettings(rawSettings);
        if (validated) {
          await AsyncStorage.setItem(keys.settingsKey, JSON.stringify(validated)).catch(() => {});
          if (storeRef.current.activeProfileId === profileId) {
            settingsSyncRef.current?.applySnapshot(validated);
          }
        }
      }
      if (rawActiveMatch !== null && rawActiveMatch !== undefined) {
        if (isValidActiveMatchSnapshot(rawActiveMatch)) {
          await AsyncStorage.setItem(keys.activeMatchKey, JSON.stringify(rawActiveMatch)).catch(
            () => {},
          );
          if (storeRef.current.activeProfileId === profileId) {
            matchSyncRef.current?.applySnapshot(rawActiveMatch);
          }
        }
      }
    },
    [],
  );

  const cancelPendingSync = useCallback(() => {
    if (syncTimerRef.current) {
      clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
  }, []);

  const syncNow = useCallback(async () => {
    if (!authConfig.isBackendConfigured) {
      setSyncStatus('local-only');
      return;
    }
    const targetProfileId = storeRef.current.activeProfileId;
    const current = storeRef.current.profiles.find((p) => p.id === targetProfileId);
    if (!current || current.id === GUEST_PROFILE_ID) return;
    if (syncInFlightRef.current) return;

    syncInFlightRef.current = true;
    setSyncStatus('syncing');
    try {
      const settingsSnap = settingsSyncRef.current?.getSnapshot() ?? undefined;
      const matchSnap = matchSyncRef.current?.getSnapshot() ?? undefined;

      const result = await pushBackendProfile({
        expectedSyncVersion: current.syncVersion,
        displayName: current.displayName,
        stats: current.stats,
        settings: settingsSnap,
        activeMatch: matchSnap,
      });

      // Abort applying result if the user switched accounts or signed out while in flight
      if (storeRef.current.activeProfileId !== targetProfileId) {
        return;
      }

      if (result.ok) {
        backendSessionActiveRef.current = true;
        persistStore((prev) => upsertProfileInStore(prev, result.profile));
        setLastSyncedAt(result.updatedAt);
        setSyncStatus('synced');
      } else if (result.conflict && result.serverSnapshot) {
        // Prefer latest server snapshot on conflict to avoid silent overwrite across devices
        backendSessionActiveRef.current = true;
        const snap = result.serverSnapshot;
        persistStore((prev) => upsertProfileInStore(prev, snap.profile));
        await applyServerStateForProfile(snap.profile.id, snap.settings, snap.activeMatch);
        setLastSyncedAt(snap.updatedAt);
        setSyncStatus('synced');
      } else if (result.status === 401) {
        backendSessionActiveRef.current = false;
        setSyncStatus('session-expired');
        logger.warn(
          'profile_sync_unauthorized',
          'Cloud sync returned 401; pausing auto-sync until user signs in again.',
          { context: { status: 401 } },
        );
      } else {
        const offline = result.error.toLowerCase().includes('network');
        setSyncStatus(offline ? 'offline' : 'error');
        if (!offline) {
          logger.warn('profile_sync_failed', result.error, {
            context: { status: result.status ?? null },
          });
        }
      }
    } catch {
      if (storeRef.current.activeProfileId === targetProfileId) {
        setSyncStatus('offline');
      }
    } finally {
      syncInFlightRef.current = false;
    }
  }, [applyServerStateForProfile, authConfig.isBackendConfigured, persistStore]);

  const scheduleCloudSync = useCallback(() => {
    if (!authConfig.isBackendConfigured) return;
    if (storeRef.current.activeProfileId === GUEST_PROFILE_ID) return;
    if (!backendSessionActiveRef.current) return;
    if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    syncTimerRef.current = setTimeout(() => {
      syncTimerRef.current = null;
      syncNow().catch(() => {});
    }, 1800);
  }, [authConfig.isBackendConfigured, syncNow]);

  // Check if a newly signed-in user should be offered to import existing Guest progress
  const maybeOfferGuestImport = useCallback(async (targetProfile: UserProfileRecord) => {
    if (targetProfile.stats.handsPlayed > 0) return;
    const guestProfile = storeRef.current.profiles.find((p) => p.id === GUEST_PROFILE_ID);
    const guestKeys = getProfileStorageKeys(GUEST_PROFILE_ID);
    try {
      const [rawGuestSettings, rawGuestMatch] = await Promise.all([
        AsyncStorage.getItem(guestKeys.settingsKey),
        AsyncStorage.getItem(guestKeys.activeMatchKey),
      ]);
      const parsedSettings = rawGuestSettings
        ? validatePersistedSettings(JSON.parse(rawGuestSettings))
        : null;
      const parsedMatch =
        rawGuestMatch && isValidActiveMatchSnapshot(JSON.parse(rawGuestMatch))
          ? true
          : false;

      if (
        guestProfile &&
        hasMeaningfulGuestProgress({
          guestStats: guestProfile.stats,
          humanRating: parsedSettings?.humanRating,
          completedLessonsCount: parsedSettings?.completedLessons.length,
          handsObserved: parsedSettings?.playerMemory.handsObserved,
          hasActiveMatch: parsedMatch,
        })
      ) {
        setPendingGuestImport({
          targetProfileId: targetProfile.id,
          targetProfileName: targetProfile.displayName,
          guestRating: parsedSettings?.humanRating ?? 1200,
          guestHandsPlayed: guestProfile.stats.handsPlayed,
          guestLessonsCount: parsedSettings?.completedLessons.length ?? 0,
          guestHasActiveMatch: parsedMatch,
        });
      }
    } catch {
      // Ignore storage parsing errors
    }
  }, []);

  const handleSuccessfulOAuth = useCallback(
    async (result: Extract<OAuthCallbackResult, { ok: true }>) => {
      cancelPendingSync();
      const isExistingLocal = storeRef.current.profiles.some((p) => p.id === result.profile.id);
      const nextStore = upsertProfileInStore(
        {
          ...storeRef.current,
          activeProfileId: result.profile.id,
        },
        {
          ...result.profile,
          lastActiveAt: Date.now(),
        },
      );
      storeRef.current = nextStore;
      setStore(nextStore);
      await AsyncStorage.setItem(PROFILE_STORE_STORAGE_KEY, JSON.stringify(nextStore)).catch(() => {});

      await applyServerStateForProfile(result.profile.id, result.settings, result.activeMatch);
      backendSessionActiveRef.current = authConfig.isBackendConfigured;
      setSyncStatus(authConfig.isBackendConfigured ? 'synced' : 'local-only');
      setLastSyncedAt(Date.now());
      setAuthError(null);

      if (result.intent === 'sign-in' && !isExistingLocal && !result.settings && !result.activeMatch) {
        await maybeOfferGuestImport(result.profile);
      }
    },
    [
      applyServerStateForProfile,
      authConfig.isBackendConfigured,
      cancelPendingSync,
      maybeOfferGuestImport,
    ],
  );

  const signInWithGoogle = useCallback(
    async (returnTo?: string) => {
      setAuthBusy(true);
      setAuthError(null);
      try {
        const res = await startGoogleOAuthFlow({
          intent: 'sign-in',
          returnTo: returnTo ?? '/profile',
        });
        if (res.ok && 'redirected' in res) {
          return { ok: true, redirected: true };
        }
        if (!res.ok) {
          setAuthError(res.error);
          return { ok: false, error: res.error };
        }
        await handleSuccessfulOAuth(res);
        return { ok: true };
      } finally {
        setAuthBusy(false);
      }
    },
    [handleSuccessfulOAuth],
  );

  const completeOAuthCallback = useCallback(
    async (params: { code?: string; state?: string; error?: string }) => {
      setAuthBusy(true);
      setAuthError(null);
      try {
        const res = await completeGoogleOAuthCallback(params);
        if (!res.ok) {
          logger.warn('oauth_callback_failed', res.error, {
            context: { code: res.code ?? 'unknown' },
          });
          setAuthError(res.error);
          return res;
        }
        await handleSuccessfulOAuth(res);
        return res;
      } finally {
        setAuthBusy(false);
      }
    },
    [handleSuccessfulOAuth],
  );

  const linkGooglePlay = useCallback(
    async (returnTo?: string) => {
      if (isGuest) {
        const msg = 'Sign in with Google before linking a Google Play account.';
        setAuthError(msg);
        return { ok: false, error: msg };
      }
      setAuthBusy(true);
      setAuthError(null);
      try {
        const res = await startGoogleOAuthFlow({
          intent: 'link-google-play',
          returnTo: returnTo ?? '/profile',
          loginHint: activeProfile.email,
        });
        if (res.ok && 'redirected' in res) {
          return { ok: true, redirected: true };
        }
        if (!res.ok) {
          setAuthError(res.error);
          return { ok: false, error: res.error };
        }
        await handleSuccessfulOAuth(res);
        return { ok: true };
      } finally {
        setAuthBusy(false);
      }
    },
    [activeProfile.email, handleSuccessfulOAuth, isGuest],
  );

  const unlinkGooglePlay = useCallback(async () => {
    if (isGuest) return { ok: false, error: 'Guest profiles cannot have linked accounts.' };
    setAuthBusy(true);
    setAuthError(null);
    try {
      if (authConfig.isBackendConfigured) {
        const res = await unlinkGooglePlayOnBackend();
        if (!res.ok) {
          setAuthError(res.error);
          return { ok: false, error: res.error };
        }
        persistStore((prev) => upsertProfileInStore(prev, res.profile));
        return { ok: true };
      }
      persistStore((prev) => {
        const current = prev.profiles.find((p) => p.id === prev.activeProfileId);
        if (!current) return prev;
        return upsertProfileInStore(prev, unlinkProviderFromProfile(current, 'google-play'));
      });
      return { ok: true };
    } finally {
      setAuthBusy(false);
    }
  }, [authConfig.isBackendConfigured, isGuest, persistStore]);

  const signOut = useCallback(async () => {
    setAuthBusy(true);
    setAuthError(null);
    cancelPendingSync();
    try {
      await logoutFromBackend();
      backendSessionActiveRef.current = false;
      setPendingGuestImport(null);
      persistStore((prev) => ({ ...prev, activeProfileId: GUEST_PROFILE_ID }));
      setSyncStatus(authConfig.isBackendConfigured ? 'idle' : 'local-only');
    } finally {
      setAuthBusy(false);
    }
  }, [authConfig.isBackendConfigured, cancelPendingSync, persistStore]);

  const continueAsGuest = useCallback(() => {
    cancelPendingSync();
    backendSessionActiveRef.current = false;
    setAuthError(null);
    setPendingGuestImport(null);
    persistStore((prev) => ({ ...prev, activeProfileId: GUEST_PROFILE_ID }));
  }, [cancelPendingSync, persistStore]);

  const switchToProfile = useCallback(
    (profileId: string) => {
      cancelPendingSync();
      setAuthError(null);
      const exists = storeRef.current.profiles.some((p) => p.id === profileId);
      if (!exists) return;
      persistStore((prev) => {
        const target = prev.profiles.find((p) => p.id === profileId);
        if (!target) return prev;
        return upsertProfileInStore(
          { ...prev, activeProfileId: profileId },
          { ...target, lastActiveAt: Date.now() },
        );
      });
      if (authConfig.isBackendConfigured && profileId !== GUEST_PROFILE_ID) {
        fetchBackendProfile()
          .then((snap) => {
            if (
              snap &&
              snap.profile.id === profileId &&
              storeRef.current.activeProfileId === profileId
            ) {
              backendSessionActiveRef.current = true;
              persistStore((prev) => upsertProfileInStore(prev, snap.profile));
              applyServerStateForProfile(snap.profile.id, snap.settings, snap.activeMatch).catch(
                () => {},
              );
              setLastSyncedAt(snap.updatedAt);
              setSyncStatus('synced');
            }
          })
          .catch(() => {});
      }
    },
    [applyServerStateForProfile, authConfig.isBackendConfigured, cancelPendingSync, persistStore],
  );

  const updateProfileDisplayName = useCallback(
    (name: string) => {
      const clean = sanitizePlayerNameInput(name);
      persistStore((prev) => {
        const current = prev.profiles.find((p) => p.id === prev.activeProfileId);
        if (!current) return prev;
        return upsertProfileInStore(prev, {
          ...current,
          displayName: clean,
          lastActiveAt: Date.now(),
        });
      });
      scheduleCloudSync();
    },
    [persistStore, scheduleCloudSync],
  );

  const recordProfileHandResult = useCallback(
    (seatDelta: number, meta?: CareerHandMeta) => {
      persistStore((prev) => {
        const current = prev.profiles.find((p) => p.id === prev.activeProfileId);
        if (!current) return prev;
        return upsertProfileInStore(prev, {
          ...current,
          lastActiveAt: Date.now(),
          stats: recordCareerHandResult(current.stats, seatDelta, meta),
        });
      });
      scheduleCloudSync();
    },
    [persistStore, scheduleCloudSync],
  );

  const resolveGuestImport = useCallback(
    async (importGuestData: boolean) => {
      const pending = pendingGuestImport;
      setPendingGuestImport(null);
      if (!pending || !importGuestData) return;

      const guestKeys = getProfileStorageKeys(GUEST_PROFILE_ID);
      const targetKeys = getProfileStorageKeys(pending.targetProfileId);
      try {
        const [rawSettings, rawMatch] = await Promise.all([
          AsyncStorage.getItem(guestKeys.settingsKey),
          AsyncStorage.getItem(guestKeys.activeMatchKey),
        ]);
        if (rawSettings) {
          const validated = validatePersistedSettings(JSON.parse(rawSettings));
          if (validated) {
            await AsyncStorage.setItem(targetKeys.settingsKey, JSON.stringify(validated));
            if (storeRef.current.activeProfileId === pending.targetProfileId) {
              settingsSyncRef.current?.applySnapshot(validated);
            }
          }
        }
        if (rawMatch) {
          const parsedMatch: unknown = JSON.parse(rawMatch);
          if (isValidActiveMatchSnapshot(parsedMatch)) {
            await AsyncStorage.setItem(targetKeys.activeMatchKey, JSON.stringify(parsedMatch));
            if (storeRef.current.activeProfileId === pending.targetProfileId) {
              matchSyncRef.current?.applySnapshot(parsedMatch);
            }
          }
        }
        persistStore((prev) => {
          const guest = prev.profiles.find((p) => p.id === GUEST_PROFILE_ID);
          const target = prev.profiles.find((p) => p.id === pending.targetProfileId);
          if (!guest || !target) return prev;
          return upsertProfileInStore(prev, mergeGuestProfileIntoRegistered(target, guest));
        });
        scheduleCloudSync();
      } catch {
        setAuthError('Could not import all guest data. Your guest progress remains safe.');
      }
    },
    [pendingGuestImport, persistStore, scheduleCloudSync],
  );

  const deleteActiveAccount = useCallback(async () => {
    if (isGuest) {
      return { ok: false, error: 'Guest profile cannot be deleted.' };
    }
    cancelPendingSync();
    const targetId = activeProfile.id;
    setAuthBusy(true);
    setAuthError(null);
    try {
      if (authConfig.isBackendConfigured) {
        const res = await deleteAccountOnBackend();
        if (!res.ok) {
          setAuthError(res.error ?? 'Failed to delete remote account.');
          return res;
        }
      }
      const keys = getProfileStorageKeys(targetId);
      await Promise.all([
        AsyncStorage.removeItem(keys.settingsKey).catch(() => {}),
        AsyncStorage.removeItem(keys.activeMatchKey).catch(() => {}),
      ]);
      persistStore((prev) => removeProfileFromStore(prev, targetId));
      setSyncStatus(authConfig.isBackendConfigured ? 'idle' : 'local-only');
      return { ok: true };
    } finally {
      setAuthBusy(false);
    }
  }, [activeProfile.id, authConfig.isBackendConfigured, cancelPendingSync, isGuest, persistStore]);

  const value = useMemo<AuthContextValue>(
    () => ({
      hydrated,
      store,
      activeProfile,
      profiles: store.profiles,
      isGuest,
      isAuthenticated,
      storageKeys,
      authConfig,
      authBusy,
      authError,
      syncStatus,
      lastSyncedAt,
      pendingGuestImport,
      clearAuthError,
      signInWithGoogle,
      completeOAuthCallback,
      linkGooglePlay,
      unlinkGooglePlay,
      signOut,
      continueAsGuest,
      switchToProfile,
      updateProfileDisplayName,
      recordProfileHandResult,
      resolveGuestImport,
      syncNow,
      deleteActiveAccount,
      scheduleCloudSync,
      registerSettingsSync,
      registerMatchSync,
    }),
    [
      hydrated,
      store,
      activeProfile,
      isGuest,
      isAuthenticated,
      storageKeys,
      authConfig,
      authBusy,
      authError,
      syncStatus,
      lastSyncedAt,
      pendingGuestImport,
      clearAuthError,
      signInWithGoogle,
      completeOAuthCallback,
      linkGooglePlay,
      unlinkGooglePlay,
      signOut,
      continueAsGuest,
      switchToProfile,
      updateProfileDisplayName,
      recordProfileHandResult,
      resolveGuestImport,
      syncNow,
      deleteActiveAccount,
      scheduleCloudSync,
      registerSettingsSync,
      registerMatchSync,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}

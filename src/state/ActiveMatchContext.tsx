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
import { AppState, Platform } from 'react-native';
import {
  ActiveMatchSnapshot,
  isValidActiveMatchSnapshot,
} from '../engine/matchSession';
import { useAuth } from './AuthContext';

interface ActiveMatchContextValue {
  activeMatch: ActiveMatchSnapshot | null;
  hydrated: boolean;
  saveActiveMatch: (snapshot: ActiveMatchSnapshot, opts?: { immediate?: boolean }) => void;
  flushActiveMatch: () => void;
  clearActiveMatch: () => void;
  createMatchId: () => string;
}

const ActiveMatchContext = createContext<ActiveMatchContextValue | null>(null);

export function ActiveMatchProvider({ children }: { children: React.ReactNode }) {
  const {
    storageKeys,
    hydrated: authHydrated,
    registerMatchSync,
    scheduleCloudSync,
  } = useAuth();
  const storageKey = storageKeys.activeMatchKey;
  const storageKeyRef = useRef(storageKey);
  const localRevisionRef = useRef(0);
  const [activeMatch, setActiveMatch] = useState<ActiveMatchSnapshot | null>(null);
  const activeMatchRef = useRef<ActiveMatchSnapshot | null>(null);
  const [hydratedKey, setHydratedKey] = useState<string | null>(null);
  const hydrated = authHydrated && hydratedKey === storageKey;

  useEffect(() => {
    storageKeyRef.current = storageKey;
  }, [storageKey]);

  useEffect(() => {
    activeMatchRef.current = activeMatch;
  }, [activeMatch]);

  useEffect(() => {
    if (!authHydrated) return;
    let active = true;
    const keyToLoad = storageKey;
    const startRev = localRevisionRef.current;
    AsyncStorage.getItem(keyToLoad)
      .then((raw) => {
        if (!active || localRevisionRef.current !== startRev) return;
        if (!raw) {
          activeMatchRef.current = null;
          setActiveMatch(null);
          return;
        }
        try {
          const parsed: unknown = JSON.parse(raw);
          if (isValidActiveMatchSnapshot(parsed)) {
            activeMatchRef.current = parsed;
            setActiveMatch(parsed);
          } else {
            AsyncStorage.removeItem(keyToLoad).catch(() => {});
            activeMatchRef.current = null;
            setActiveMatch(null);
          }
        } catch {
          AsyncStorage.removeItem(keyToLoad).catch(() => {});
          activeMatchRef.current = null;
          setActiveMatch(null);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setHydratedKey(keyToLoad);
      });

    return () => {
      active = false;
    };
  }, [authHydrated, storageKey]);

  useEffect(() => {
    return registerMatchSync({
      getSnapshot: () => activeMatchRef.current,
      applySnapshot: (raw) => {
        localRevisionRef.current += 1;
        activeMatchRef.current = raw;
        setActiveMatch(raw);
      },
    });
  }, [registerMatchSync]);

  const persistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingPersistRef = useRef<{ key: string; snapshot: ActiveMatchSnapshot } | null>(null);

  const flushPendingPersist = useCallback(() => {
    if (persistTimerRef.current) {
      clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    const pending = pendingPersistRef.current;
    if (!pending) return;
    pendingPersistRef.current = null;
    AsyncStorage.setItem(pending.key, JSON.stringify(pending.snapshot)).catch(() => {});
  }, []);

  useEffect(() => {
    const appSub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') flushPendingPersist();
    });
    const onPageHide = () => flushPendingPersist();
    const onBeforeUnload = () => flushPendingPersist();
    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        flushPendingPersist();
      }
    };
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.addEventListener('pagehide', onPageHide);
      window.addEventListener('beforeunload', onBeforeUnload);
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', onVisibilityChange);
      }
    }
    return () => {
      appSub.remove();
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.removeEventListener('pagehide', onPageHide);
        window.removeEventListener('beforeunload', onBeforeUnload);
        if (typeof document !== 'undefined') {
          document.removeEventListener('visibilitychange', onVisibilityChange);
        }
      }
      flushPendingPersist();
    };
  }, [flushPendingPersist]);

  const saveActiveMatch = useCallback(
    (snapshot: ActiveMatchSnapshot, opts?: { immediate?: boolean }) => {
      const prevSnapshot = activeMatchRef.current;
      localRevisionRef.current += 1;
      activeMatchRef.current = snapshot;
      setActiveMatch(snapshot);
      const key = storageKeyRef.current;
      const shouldFlushImmediately =
        opts?.immediate === true ||
        snapshot.state.phase === 'hand-over' ||
        !prevSnapshot ||
        prevSnapshot.matchId !== snapshot.matchId;
      if (shouldFlushImmediately) {
        if (persistTimerRef.current) {
          clearTimeout(persistTimerRef.current);
          persistTimerRef.current = null;
        }
        pendingPersistRef.current = null;
        AsyncStorage.setItem(key, JSON.stringify(snapshot)).catch(() => {});
      } else {
        pendingPersistRef.current = { key, snapshot };
        if (persistTimerRef.current) clearTimeout(persistTimerRef.current);
        persistTimerRef.current = setTimeout(() => {
          flushPendingPersist();
        }, 150);
      }
      // Debounce mid-hand match snapshots so every card play doesn't hammer Firestore
      // while hand completions and clears still flush immediately.
      scheduleCloudSync({ debounceMs: 3500 });
    },
    [flushPendingPersist, scheduleCloudSync],
  );

  const clearActiveMatch = useCallback(() => {
    if (persistTimerRef.current) {
      clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    pendingPersistRef.current = null;
    localRevisionRef.current += 1;
    activeMatchRef.current = null;
    setActiveMatch(null);
    AsyncStorage.removeItem(storageKeyRef.current).catch(() => {});
    scheduleCloudSync({ immediate: true });
  }, [scheduleCloudSync]);

  const createMatchId = useCallback(() => {
    const gCrypto = (
      globalThis as {
        crypto?: {
          randomUUID?: () => string;
          getRandomValues?: (arr: Uint8Array) => Uint8Array;
        };
      }
    ).crypto;
    if (gCrypto && typeof gCrypto.randomUUID === 'function') {
      return `match-${gCrypto.randomUUID()}`;
    }
    if (gCrypto && typeof gCrypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(8);
      gCrypto.getRandomValues(bytes);
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      return `match-${Date.now()}-${hex}`;
    }
    return `match-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }, []);

  const value = useMemo<ActiveMatchContextValue>(
    () => ({
      activeMatch,
      hydrated,
      saveActiveMatch,
      flushActiveMatch: flushPendingPersist,
      clearActiveMatch,
      createMatchId,
    }),
    [activeMatch, hydrated, saveActiveMatch, flushPendingPersist, clearActiveMatch, createMatchId],
  );

  return (
    <ActiveMatchContext.Provider value={value}>
      {children}
    </ActiveMatchContext.Provider>
  );
}

export function useActiveMatch(): ActiveMatchContextValue {
  const ctx = useContext(ActiveMatchContext);
  if (!ctx) {
    throw new Error('useActiveMatch must be used inside ActiveMatchProvider');
  }
  return ctx;
}

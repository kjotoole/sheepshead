import AsyncStorage from '@react-native-async-storage/async-storage';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  ActiveMatchSnapshot,
  isValidActiveMatchSnapshot,
} from '../engine/matchSession';

const ACTIVE_MATCH_STORAGE_KEY = 'sheepshead_club_active_match_v1';

interface ActiveMatchContextValue {
  activeMatch: ActiveMatchSnapshot | null;
  hydrated: boolean;
  saveActiveMatch: (snapshot: ActiveMatchSnapshot) => void;
  clearActiveMatch: () => void;
  createMatchId: () => string;
}

const ActiveMatchContext = createContext<ActiveMatchContextValue | null>(null);

export function ActiveMatchProvider({ children }: { children: React.ReactNode }) {
  const [activeMatch, setActiveMatch] = useState<ActiveMatchSnapshot | null>(null);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(ACTIVE_MATCH_STORAGE_KEY)
      .then((raw) => {
        if (!active || !raw) return;
        try {
          const parsed: unknown = JSON.parse(raw);
          if (isValidActiveMatchSnapshot(parsed)) {
            setActiveMatch(parsed);
          } else {
            AsyncStorage.removeItem(ACTIVE_MATCH_STORAGE_KEY).catch(() => {});
          }
        } catch {
          AsyncStorage.removeItem(ACTIVE_MATCH_STORAGE_KEY).catch(() => {});
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setHydrated(true);
      });

    return () => {
      active = false;
    };
  }, []);

  const saveActiveMatch = useCallback((snapshot: ActiveMatchSnapshot) => {
    setActiveMatch(snapshot);
    AsyncStorage.setItem(ACTIVE_MATCH_STORAGE_KEY, JSON.stringify(snapshot)).catch(() => {});
  }, []);

  const clearActiveMatch = useCallback(() => {
    setActiveMatch(null);
    AsyncStorage.removeItem(ACTIVE_MATCH_STORAGE_KEY).catch(() => {});
  }, []);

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
      clearActiveMatch,
      createMatchId,
    }),
    [activeMatch, hydrated, saveActiveMatch, clearActiveMatch, createMatchId],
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

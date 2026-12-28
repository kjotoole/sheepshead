import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { Platform, useColorScheme } from 'react-native';
import type { ResolvedTheme, ThemeMode } from '../engine/types';
import { useGameSettings } from '../state/GameSettingsContext';
import {
  DARK_THEME,
  getMoveClassStyle,
  getThemePalette,
  MOVE_CLASS_STYLE,
  type MoveClassStyleMap,
  type ThemePalette,
} from './colors';

interface ThemeContextValue {
  themeMode: ThemeMode;
  systemTheme: ResolvedTheme;
  resolvedTheme: ResolvedTheme;
  isDark: boolean;
  theme: ThemePalette;
  moveClassStyle: MoveClassStyleMap;
  setThemeMode: (mode: ThemeMode) => void;
  cycleThemeMode: () => void;
}

const DEFAULT_THEME_VALUE: ThemeContextValue = {
  themeMode: 'system',
  systemTheme: 'dark',
  resolvedTheme: 'dark',
  isDark: true,
  theme: DARK_THEME,
  moveClassStyle: MOVE_CLASS_STYLE,
  setThemeMode: () => {},
  cycleThemeMode: () => {},
};

const ThemeContext = createContext<ThemeContextValue>(DEFAULT_THEME_VALUE);

function readWebSystemTheme(): ResolvedTheme {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.matchMedia) {
    return 'dark';
  }
  try {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const { settings, setThemeMode, cycleThemeMode } = useGameSettings();
  const rnScheme = useColorScheme();
  const [webScheme, setWebScheme] = useState<ResolvedTheme>(() => readWebSystemTheme());

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.matchMedia) {
      return;
    }
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const apply = (matches: boolean) => setWebScheme(matches ? 'light' : 'dark');
    apply(mq.matches);
    const onChange = (e: MediaQueryListEvent) => apply(e.matches);
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    // Legacy Safari fallback
    if (typeof mq.addListener === 'function') {
      mq.addListener(onChange);
      return () => mq.removeListener(onChange);
    }
    return undefined;
  }, []);

  const systemTheme: ResolvedTheme =
    Platform.OS === 'web' ? webScheme : rnScheme === 'light' ? 'light' : 'dark';

  const resolvedTheme: ResolvedTheme =
    settings.themeMode === 'light'
      ? 'light'
      : settings.themeMode === 'dark'
        ? 'dark'
        : systemTheme;

  const theme = getThemePalette(resolvedTheme);
  const moveClassStyle = useMemo(() => getMoveClassStyle(theme), [theme]);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const root = document.documentElement;
    root.dataset.theme = resolvedTheme;
    root.style.colorScheme = resolvedTheme;
    root.style.backgroundColor = theme.bgDeep;
    if (document.body) {
      document.body.style.backgroundColor = theme.bgDeep;
      document.body.style.color = theme.textPrimary;
    }
    const themeColorMeta = document.querySelector('meta[name="theme-color"]');
    if (themeColorMeta) {
      themeColorMeta.setAttribute('content', theme.bgDeep);
    }
  }, [resolvedTheme, theme]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      themeMode: settings.themeMode,
      systemTheme,
      resolvedTheme,
      isDark: resolvedTheme === 'dark',
      theme,
      moveClassStyle,
      setThemeMode,
      cycleThemeMode,
    }),
    [settings.themeMode, systemTheme, resolvedTheme, theme, moveClassStyle, setThemeMode, cycleThemeMode],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}

const styleCache = new WeakMap<
  (theme: ThemePalette) => unknown,
  Partial<Record<ResolvedTheme, unknown>>
>();

/**
 * Memoizes a `StyleSheet.create` factory per resolved theme so switching between
 * light and dark themes never rebuilds stylesheets on re-render.
 */
export function useThemedStyles<T>(factory: (theme: ThemePalette) => T): T {
  const { resolvedTheme, theme } = useTheme();
  let perTheme = styleCache.get(factory);
  if (!perTheme) {
    perTheme = {};
    styleCache.set(factory, perTheme);
  }
  const existing = perTheme[resolvedTheme];
  if (existing !== undefined) {
    return existing as T;
  }
  const created = factory(theme);
  perTheme[resolvedTheme] = created;
  return created;
}

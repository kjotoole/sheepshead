import { Platform, type TextStyle } from 'react-native';

/**
 * Modern 2026 font pairing:
 * - Display / Headings / CTAs: Plus Jakarta Sans (geometric warmth & crisp legibility)
 * - Body / UI / Tabular Data: Inter (neutral optical clarity with tabular numerals)
 * - Codes / Versions: crisp system monospace
 *
 * Web serves self-hosted Latin variable WOFF2 files from `/fonts/`.
 * Native iOS/Android embed static TTFs via the `expo-font` config plugin in `app.json`.
 */
export const FONT_FAMILY = {
  display: Platform.select({
    web: "'Plus Jakarta Sans', 'Plus Jakarta Sans Fallback', 'Inter', system-ui, -apple-system, sans-serif",
    default: 'Plus Jakarta Sans',
  }) as string,
  sans: Platform.select({
    web: "'Inter', 'Inter Fallback', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
    default: 'Inter',
  }) as string,
  mono: Platform.select({
    web: "ui-monospace, 'SFMono-Regular', 'Cascadia Mono', Menlo, Consolas, monospace",
    ios: 'Menlo',
    default: 'monospace',
  }) as string,
} as const;

export const TYPOGRAPHY: Record<string, TextStyle> = {
  display: {
    fontFamily: FONT_FAMILY.display,
    fontSize: 22,
    fontWeight: '800',
    lineHeight: 28,
    letterSpacing: -0.35,
  },
  h1: {
    fontFamily: FONT_FAMILY.display,
    fontSize: 20,
    fontWeight: '800',
    lineHeight: 26,
    letterSpacing: -0.25,
  },
  h2: {
    fontFamily: FONT_FAMILY.display,
    fontSize: 17,
    fontWeight: '700',
    lineHeight: 22,
    letterSpacing: -0.15,
  },
  h3: {
    fontFamily: FONT_FAMILY.display,
    fontSize: 15,
    fontWeight: '700',
    lineHeight: 20,
  },
  kicker: {
    fontFamily: FONT_FAMILY.sans,
    fontSize: 10.5,
    fontWeight: '800',
    lineHeight: 14,
    letterSpacing: 0.9,
  },
  body: {
    fontFamily: FONT_FAMILY.sans,
    fontSize: 14,
    fontWeight: '500',
    lineHeight: 20,
  },
  bodySmall: {
    fontFamily: FONT_FAMILY.sans,
    fontSize: 12.5,
    fontWeight: '500',
    lineHeight: 18,
  },
  label: {
    fontFamily: FONT_FAMILY.sans,
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 16,
  },
  caption: {
    fontFamily: FONT_FAMILY.sans,
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 15,
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
  monoCode: {
    fontFamily: FONT_FAMILY.mono,
    fontVariant: ['tabular-nums'],
  },
};

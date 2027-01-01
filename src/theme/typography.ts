import { Platform } from 'react-native';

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

import type { MoveClassification, ResolvedTheme } from '../engine/types';

/**
 * Modern Wisconsin Clubroom (2026) — Unified Semantic Color System (Dark).
 * Every foreground/background text pair is mathematically verified >= 4.5:1 (WCAG 2.2 AA)
 * and interactive UI boundaries >= 3.0:1 (WCAG 1.4.11) by `npm run test:wcag:tokens`.
 */
export const DARK_THEME = {
  // Surfaces (Warm Obsidian-Slate)
  bgDeep: '#161816',
  bgInset: '#1C201D',
  bgSurface: '#232824',
  bgCard: '#232824',
  bgCardElevated: '#2C322D',
  backdrop: 'rgba(10, 12, 11, 0.82)',
  backdropSoft: 'rgba(10, 12, 11, 0.66)',
  overlaySurface: 'rgba(22, 24, 22, 0.92)',
  overlaySurfaceSoft: 'rgba(22, 24, 22, 0.72)',
  surfaceLight: '#FFFFFF',
  surfaceLightBorder: 'rgba(20, 23, 21, 0.22)',

  // Tournament Baize Felt
  bgFelt: '#182C1E',
  bgFeltLight: '#1F3927',
  feltBorder: 'rgba(110, 207, 138, 0.28)',
  feltInset: 'rgba(11, 22, 15, 0.42)',

  // Primary Club Emerald Ramp (single unified green family)
  actionPrimary: '#1F7A4C',
  actionPrimaryHover: '#1B6B42',
  actionPrimaryLip: '#155836',
  actionPrimarySub: '#DDF7E8',
  accentEmerald: '#34B872',
  accentEmeraldText: '#6EE7A8',
  accentEmeraldSubtle: 'rgba(52, 184, 114, 0.14)',
  accentEmeraldSubtleStrong: 'rgba(52, 184, 114, 0.22)',
  accentEmeraldBorder: 'rgba(52, 184, 114, 0.48)',

  // Secondary Controls & Borders
  secondaryBtn: '#2C332D',
  secondaryBtnLip: '#1A1F1B',
  borderSubtle: 'rgba(255, 255, 255, 0.08)',
  borderDefault: '#333A34',
  borderStrong: '#454F47',
  borderInteractive: '#66746A',
  borderGold: 'rgba(242, 193, 78, 0.45)',
  borderLightHairline: 'rgba(255, 255, 255, 0.14)',
  neutralTintBg: 'rgba(255, 255, 255, 0.06)',
  neutralTintBorder: 'rgba(255, 255, 255, 0.16)',
  switchTrackOff: '#363E38',
  switchThumbOff: '#E6EBE7',

  // Championship Gold
  gold: '#F2C14E',
  goldLight: '#FBE094',
  goldAction: '#F2C14E',
  goldActionLip: '#B8861B',
  goldDark: '#B5841E',
  goldSubtle: 'rgba(242, 193, 78, 0.14)',
  goldSubtleStrong: 'rgba(242, 193, 78, 0.22)',
  goldPillBg: 'rgba(242, 193, 78, 0.94)',
  goldHaloBorder: 'rgba(242, 193, 78, 0.28)',
  warningSubtle: 'rgba(226, 158, 43, 0.18)',
  warningBorder: 'rgba(226, 158, 43, 0.52)',

  // Coral-Crimson Danger Ramp (single unified red family)
  dangerAction: '#C4363B',
  dangerActionLip: '#8F2327',
  dangerActionSub: '#FFF0F0',
  dangerText: '#FF9B9E',
  dangerSubtle: 'rgba(196, 54, 59, 0.16)',
  dangerSubtleStrong: 'rgba(196, 54, 59, 0.24)',
  dangerBorder: 'rgba(229, 92, 97, 0.52)',

  // Slate-Teal Coach / Info Ramp
  coachAction: '#137A76',
  coachActionLip: '#0D5956',
  coachActionSub: '#E2FBF9',
  coachTeal: '#2AB5AE',
  coachTealText: '#7CEBE4',
  coachSubtle: 'rgba(42, 181, 174, 0.15)',
  coachBorder: 'rgba(124, 235, 228, 0.44)',
  coachBlue: '#3B6FA0',
  infoSubtle: 'rgba(147, 197, 253, 0.16)',
  infoBorder: 'rgba(147, 197, 253, 0.45)',

  // Active Turn Indicator (Teal — distinct from Picker gold & Partner emerald)
  turnActive: '#2AB5AE',
  turnActiveText: '#7CEBE4',
  turnActiveSubtle: 'rgba(42, 181, 174, 0.16)',
  turnActiveBorder: 'rgba(42, 181, 174, 0.58)',

  // Semantic Badges & Brand Buttons
  badgeNeutral: '#48524A',
  badgeHostBg: '#9A5B13',
  badgePlayBg: '#0E728A',
  badgeDealerBg: '#E6EBE7',
  brandGoogleBg: '#FFFFFF',
  brandGoogleLip: '#CBD5E1',
  brandGoogleBadgeBg: '#F1F5F9',
  brandGoogleBlue: '#2563EB',
  brandGoogleText: '#1F2937',
  brandGoogleMarkBlue: '#4285F4',
  brandGoogleMarkGreen: '#34A853',
  brandGoogleMarkYellow: '#FBBC05',
  brandGoogleMarkRed: '#EA4335',
  brandAppleMark: '#FFFFFF',
  authSheetBg: '#1F2320',
  authSheetPillBg: '#2A2F2B',
  authSheetPillBorder: '#66746A',
  authSheetPillText: '#F7F9F7',
  authSheetHandle: '#66746A',
  brandPlayBg: '#017A56',
  shadowColor: '#000000',

  // Typography Inks
  textPrimary: '#F7F9F7',
  textSecondary: '#C5CCC6',
  textMuted: '#A3ADA5',
  textOnAccent: '#FFFFFF',
  textOnGold: '#141715',
  textOnLight: '#141715',
  textMutedOnLight: '#4E5650',
} as const;

export type ThemePalette = Record<keyof typeof DARK_THEME, string>;

/**
 * Sunlit Wisconsin Clubroom (2026) — Unified Semantic Color System (Light).
 * Every foreground/background text pair is mathematically verified >= 4.5:1 (WCAG 2.2 AA)
 * and interactive UI boundaries >= 3.0:1 (WCAG 1.4.11) by `npm run test:wcag:tokens`.
 */
export const LIGHT_THEME: ThemePalette = {
  // Surfaces (Warm Sunlit Alabaster / Linen)
  bgDeep: '#F4F5F2',
  bgInset: '#E9ECE8',
  bgSurface: '#FFFFFF',
  bgCard: '#FFFFFF',
  bgCardElevated: '#F7F9F6',
  backdrop: 'rgba(20, 25, 21, 0.56)',
  backdropSoft: 'rgba(20, 25, 21, 0.42)',
  overlaySurface: 'rgba(255, 255, 255, 0.96)',
  overlaySurfaceSoft: 'rgba(244, 245, 242, 0.88)',
  surfaceLight: '#FFFFFF',
  surfaceLightBorder: 'rgba(20, 25, 21, 0.18)',

  // Tournament Baize Felt (Soft Sunlit Sage)
  bgFelt: '#E1EFE5',
  bgFeltLight: '#EAF4ED',
  feltBorder: 'rgba(21, 122, 70, 0.34)',
  feltInset: 'rgba(21, 90, 54, 0.08)',

  // Primary Club Emerald Ramp (single unified green family)
  actionPrimary: '#176B40',
  actionPrimaryHover: '#135A36',
  actionPrimaryLip: '#0E472A',
  actionPrimarySub: '#E6F9EE',
  accentEmerald: '#157A46',
  accentEmeraldText: '#0C5A31',
  accentEmeraldSubtle: 'rgba(21, 122, 70, 0.11)',
  accentEmeraldSubtleStrong: 'rgba(21, 122, 70, 0.18)',
  accentEmeraldBorder: 'rgba(21, 122, 70, 0.42)',

  // Secondary Controls & Borders
  secondaryBtn: '#E2E7E3',
  secondaryBtnLip: '#C2CCC4',
  borderSubtle: 'rgba(20, 25, 21, 0.09)',
  borderDefault: '#CFD7D0',
  borderStrong: '#AEB9B0',
  borderInteractive: '#5C6960',
  borderGold: 'rgba(138, 86, 0, 0.42)',
  borderLightHairline: 'rgba(20, 25, 21, 0.12)',
  neutralTintBg: 'rgba(20, 25, 21, 0.05)',
  neutralTintBorder: 'rgba(20, 25, 21, 0.16)',
  switchTrackOff: '#C2CCC4',
  switchThumbOff: '#FFFFFF',

  // Burnished Bronze Gold
  gold: '#8A5600',
  goldLight: '#704400',
  goldAction: '#8F5400',
  goldActionLip: '#6B3E00',
  goldDark: '#6E4300',
  goldSubtle: 'rgba(180, 118, 12, 0.11)',
  goldSubtleStrong: 'rgba(180, 118, 12, 0.18)',
  goldPillBg: 'rgba(143, 84, 0, 0.94)',
  goldHaloBorder: 'rgba(138, 86, 0, 0.30)',
  warningSubtle: 'rgba(180, 118, 12, 0.13)',
  warningBorder: 'rgba(138, 86, 0, 0.48)',

  // Coral-Crimson Danger Ramp (single unified red family)
  dangerAction: '#B42329',
  dangerActionLip: '#891A1E',
  dangerActionSub: '#FFF1F2',
  dangerText: '#B42329',
  dangerSubtle: 'rgba(180, 35, 41, 0.10)',
  dangerSubtleStrong: 'rgba(180, 35, 41, 0.16)',
  dangerBorder: 'rgba(180, 35, 41, 0.42)',

  // Slate-Teal Coach / Info Ramp
  coachAction: '#0F6B67',
  coachActionLip: '#0B514E',
  coachActionSub: '#E6FAF9',
  coachTeal: '#0E7470',
  coachTealText: '#0B635F',
  coachSubtle: 'rgba(14, 116, 112, 0.10)',
  coachBorder: 'rgba(14, 116, 112, 0.40)',
  coachBlue: '#2B5B88',
  infoSubtle: 'rgba(37, 99, 235, 0.10)',
  infoBorder: 'rgba(37, 99, 235, 0.38)',

  // Active Turn Indicator (Teal — distinct from Picker gold & Partner emerald)
  turnActive: '#0E7470',
  turnActiveText: '#0B635F',
  turnActiveSubtle: 'rgba(14, 116, 112, 0.12)',
  turnActiveBorder: 'rgba(14, 116, 112, 0.48)',

  // Semantic Badges & Brand Buttons
  badgeNeutral: '#4B554D',
  badgeHostBg: '#8F5400',
  badgePlayBg: '#0C657A',
  badgeDealerBg: '#2C352E',
  brandGoogleBg: '#FFFFFF',
  brandGoogleLip: '#CBD5E1',
  brandGoogleBadgeBg: '#F1F5F9',
  brandGoogleBlue: '#2563EB',
  brandGoogleText: '#1F2937',
  brandGoogleMarkBlue: '#4285F4',
  brandGoogleMarkGreen: '#34A853',
  brandGoogleMarkYellow: '#FBBC05',
  brandGoogleMarkRed: '#EA4335',
  brandAppleMark: '#000000',
  authSheetBg: '#FFFFFF',
  authSheetPillBg: '#F4F5F2',
  authSheetPillBorder: '#5C6960',
  authSheetPillText: '#141915',
  authSheetHandle: '#AEB9B0',
  brandPlayBg: '#016B4B',
  shadowColor: '#141915',

  // Typography Inks
  textPrimary: '#141915',
  textSecondary: '#3B443D',
  textMuted: '#525C54',
  textOnAccent: '#FFFFFF',
  textOnGold: '#FFFFFF',
  textOnLight: '#141715',
  textMutedOnLight: '#4E5650',
};

/** Backward-compatible static dark palette alias */
export const THEME: ThemePalette = DARK_THEME;

export function getThemePalette(resolved: ResolvedTheme): ThemePalette {
  return resolved === 'light' ? LIGHT_THEME : DARK_THEME;
}

export type MoveClassStyleMap = Record<
  MoveClassification,
  { symbol: string; label: string; bg: string; text: string }
>;

export function getMoveClassStyle(theme: ThemePalette): MoveClassStyleMap {
  return {
    best: {
      symbol: '★',
      label: 'Best',
      bg: theme.actionPrimary,
      text: theme.textOnAccent,
    },
    good: {
      symbol: '✓',
      label: 'Good',
      bg: theme.coachAction,
      text: theme.textOnAccent,
    },
    mistake: {
      symbol: '?',
      label: 'Mistake',
      bg: theme.goldAction,
      text: theme.textOnGold,
    },
    blunder: {
      symbol: '??',
      label: 'Blunder',
      bg: theme.dangerAction,
      text: theme.textOnAccent,
    },
  };
}

export const MOVE_CLASS_STYLE: MoveClassStyleMap = getMoveClassStyle(DARK_THEME);

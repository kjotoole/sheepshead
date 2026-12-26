import type { MoveClassification } from '../engine/types';

/**
 * Modern Wisconsin Clubroom (2026) — Unified Semantic Color System.
 * Every foreground/background text pair is mathematically verified >= 4.5:1 (WCAG 2.2 AA)
 * and interactive UI boundaries >= 3.0:1 (WCAG 1.4.11) by `npm run test:wcag:tokens`.
 */
export const THEME = {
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
  goldAction: '#E29E2B',
  goldActionLip: '#A86D14',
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

export const MOVE_CLASS_STYLE: Record<
  MoveClassification,
  { symbol: string; label: string; bg: string; text: string }
> = {
  best: {
    symbol: '★',
    label: 'Best',
    bg: THEME.actionPrimary,
    text: THEME.textOnAccent,
  },
  good: {
    symbol: '✓',
    label: 'Good',
    bg: '#2B6E68',
    text: THEME.textOnAccent,
  },
  mistake: {
    symbol: '?',
    label: 'Mistake',
    bg: THEME.goldAction,
    text: THEME.textOnGold,
  },
  blunder: {
    symbol: '??',
    label: 'Blunder',
    bg: THEME.dangerAction,
    text: THEME.textOnAccent,
  },
};

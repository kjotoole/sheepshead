import type { MoveClassification } from '../engine/types';

export const THEME = {
  // Chess.com warm dark charcoal surfaces
  bgDeep: '#262421',
  bgSurface: '#302E2B',
  bgCard: '#302E2B',
  bgCardElevated: '#3B3936',
  bgInset: '#21201D',

  // Tournament board green felt surfaces
  bgFelt: '#263822',
  bgFeltLight: '#31492B',
  feltBorder: 'rgba(129, 182, 76, 0.35)',

  // Chess.com signature 3D action & accent colors
  chessGreen: '#81B64C',
  chessGreenLight: '#95BB4A',
  chessGreenDark: '#45753C',
  secondaryBtn: '#3C3A37',
  secondaryBtnShadow: '#242220',

  // Borders & dividers
  borderSubtle: 'rgba(255, 255, 255, 0.09)',
  borderStrong: '#4B4845',
  borderGold: 'rgba(247, 198, 49, 0.45)',

  // Semantic accents
  gold: '#F7C631',
  goldLight: '#FDE68A',
  goldDark: '#B5881A',
  emerald: '#81B64C',
  emeraldDark: '#5D9948',
  crimson: '#CA3431',
  crimsonDark: '#8F211F',
  coachBlue: '#5C8BB0',
  coachTeal: '#1BADA6',

  // Typography
  textPrimary: '#FFFFFF',
  textSecondary: '#C8C6C3',
  textMuted: '#B3B1AD',
};

export const MOVE_CLASS_STYLE: Record<
  MoveClassification,
  { symbol: string; label: string; bg: string; text: string }
> = {
  best: {
    symbol: '★',
    label: 'Best',
    bg: '#45753C',
    text: '#FFFFFF',
  },
  good: {
    symbol: '✓',
    label: 'Good',
    bg: '#507D38',
    text: '#FFFFFF',
  },
  mistake: {
    symbol: '?',
    label: 'Mistake',
    bg: '#E58F2A',
    text: '#1F1E1C',
  },
  blunder: {
    symbol: '??',
    label: 'Blunder',
    bg: '#CA3431',
    text: '#FFFFFF',
  },
};

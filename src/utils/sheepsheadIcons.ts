import type { OnlineReactionId } from '../engine/online';
import type { CoachAssistMode, ResolvedTheme } from '../engine/types';
import type { ThemePalette } from '../theme/colors';

export const SHEEPSHEAD_ICON_NAMES = [
  // Table & Navigation
  'sound-on',
  'sound-off',
  'table-talk',
  'table-talk-off',
  'deck',
  'suit-colors',
  'seats',
  'rules',
  'house-rules',
  'settings',
  'more-menu',
  'bots',
  'academy',
  'guide',
  'guided-compass',
  // Coach Modes
  'coach-live',
  'coach-hints',
  'coach-challenge',
  // Theme
  'theme-light',
  'theme-dark',
  // Playback & Progression
  'auto-advance',
  'pace-timer',
  'play-auto',
  'pause-auto',
  'replay',
  'history',
  'eye',
  'eye-off',
  'target',
  'trash',
  'chevron-left',
  'chevron-right',
  // Status, Account & Honors
  'warning',
  'verified',
  'check',
  'invite-link',
  'play-games',
  'trick-winner',
  // Auth Providers & Sheet Controls
  'provider-google',
  'provider-apple',
  'provider-keycloak',
  'close',
  'home',
  'chevron-down',
  'play-cards',
  // Online Table Reactions (8)
  'reaction-nice',
  'reaction-schmear',
  'reaction-trump',
  'reaction-ouch',
  'reaction-oops',
  'reaction-cheers',
  'reaction-hurry',
  'reaction-gg',
] as const;

export type SheepsheadIconName = (typeof SHEEPSHEAD_ICON_NAMES)[number];

export type IconTone =
  | 'primary'
  | 'secondary'
  | 'muted'
  | 'emerald'
  | 'gold'
  | 'goldLight'
  | 'teal'
  | 'danger'
  | 'onAccent'
  | 'onGold';

export type IconCategory =
  | 'navigation'
  | 'coach'
  | 'theme'
  | 'playback'
  | 'status'
  | 'reaction';

export const ICON_TONE_TOKEN_MAP: Readonly<Record<IconTone, keyof ThemePalette>> = {
  primary: 'textPrimary',
  secondary: 'textSecondary',
  muted: 'textMuted',
  emerald: 'accentEmeraldText',
  gold: 'gold',
  goldLight: 'goldLight',
  teal: 'coachTealText',
  danger: 'dangerText',
  onAccent: 'textOnAccent',
  onGold: 'textOnGold',
};

export const SHEEPSHEAD_ICON_METADATA: Readonly<
  Record<SheepsheadIconName, { category: IconCategory; defaultLabel: string }>
> = {
  'sound-on': { category: 'navigation', defaultLabel: 'Sound on' },
  'sound-off': { category: 'navigation', defaultLabel: 'Sound muted' },
  'table-talk': { category: 'navigation', defaultLabel: 'Table talk on' },
  'table-talk-off': { category: 'navigation', defaultLabel: 'Table talk off' },
  deck: { category: 'navigation', defaultLabel: 'Card deck' },
  'suit-colors': { category: 'navigation', defaultLabel: 'Suit colors' },
  seats: { category: 'navigation', defaultLabel: 'Table seats' },
  rules: { category: 'navigation', defaultLabel: 'Rules' },
  'house-rules': { category: 'navigation', defaultLabel: 'House rules' },
  settings: { category: 'navigation', defaultLabel: 'Settings' },
  'more-menu': { category: 'navigation', defaultLabel: 'More options' },
  bots: { category: 'navigation', defaultLabel: 'Bot roster' },
  academy: { category: 'navigation', defaultLabel: 'Coach Academy' },
  guide: { category: 'navigation', defaultLabel: 'Lesson guide' },
  'guided-compass': { category: 'navigation', defaultLabel: 'Guided mode' },
  'coach-live': { category: 'coach', defaultLabel: 'Live coach advice' },
  'coach-hints': { category: 'coach', defaultLabel: 'Ask for hints' },
  'coach-challenge': { category: 'coach', defaultLabel: 'Challenge mode' },
  'theme-light': { category: 'theme', defaultLabel: 'Light theme' },
  'theme-dark': { category: 'theme', defaultLabel: 'Dark theme' },
  'auto-advance': { category: 'playback', defaultLabel: 'Auto-advance tricks' },
  'pace-timer': { category: 'playback', defaultLabel: 'Table pace' },
  'play-auto': { category: 'playback', defaultLabel: 'Start auto-play' },
  'pause-auto': { category: 'playback', defaultLabel: 'Pause auto-play' },
  replay: { category: 'playback', defaultLabel: 'Replay' },
  history: { category: 'navigation', defaultLabel: 'Game history' },
  eye: { category: 'navigation', defaultLabel: 'Show all hands' },
  'eye-off': { category: 'navigation', defaultLabel: 'Hide opponent hands' },
  target: { category: 'status', defaultLabel: 'Key moments' },
  trash: { category: 'navigation', defaultLabel: 'Remove' },
  'chevron-left': { category: 'playback', defaultLabel: 'Previous' },
  'chevron-right': { category: 'playback', defaultLabel: 'Next' },
  warning: { category: 'status', defaultLabel: 'Warning' },
  verified: { category: 'status', defaultLabel: 'Verified' },
  check: { category: 'status', defaultLabel: 'Checked' },
  'invite-link': { category: 'status', defaultLabel: 'Invite link' },
  'play-games': { category: 'status', defaultLabel: 'Google Play Games' },
  'trick-winner': { category: 'status', defaultLabel: 'Trick winner' },
  'provider-google': { category: 'status', defaultLabel: 'Google' },
  'provider-apple': { category: 'status', defaultLabel: 'Apple' },
  'provider-keycloak': { category: 'status', defaultLabel: 'Keycloak' },
  close: { category: 'navigation', defaultLabel: 'Close' },
  home: { category: 'navigation', defaultLabel: 'Home' },
  'chevron-down': { category: 'playback', defaultLabel: 'Expand' },
  'play-cards': { category: 'navigation', defaultLabel: 'New game' },
  'reaction-nice': { category: 'reaction', defaultLabel: 'Nice!' },
  'reaction-schmear': { category: 'reaction', defaultLabel: 'Schmear!' },
  'reaction-trump': { category: 'reaction', defaultLabel: 'Big trump!' },
  'reaction-ouch': { category: 'reaction', defaultLabel: 'Ouch!' },
  'reaction-oops': { category: 'reaction', defaultLabel: 'Oops' },
  'reaction-cheers': { category: 'reaction', defaultLabel: 'Cheers' },
  'reaction-hurry': { category: 'reaction', defaultLabel: 'Your turn' },
  'reaction-gg': { category: 'reaction', defaultLabel: 'Good hand' },
};

const ICON_NAME_SET = new Set<string>(SHEEPSHEAD_ICON_NAMES);

const REACTION_ICON_MAP: Readonly<Record<OnlineReactionId, SheepsheadIconName>> = {
  nice: 'reaction-nice',
  schmear: 'reaction-schmear',
  trump: 'reaction-trump',
  ouch: 'reaction-ouch',
  oops: 'reaction-oops',
  cheers: 'reaction-cheers',
  hurry: 'reaction-hurry',
  gg: 'reaction-gg',
};

const REACTION_TONE_MAP: Readonly<Record<OnlineReactionId, IconTone>> = {
  nice: 'emerald',
  schmear: 'gold',
  trump: 'gold',
  ouch: 'danger',
  oops: 'teal',
  cheers: 'gold',
  hurry: 'secondary',
  gg: 'emerald',
};

export function resolveIconToneColor(tone: IconTone, theme: ThemePalette): string {
  return theme[ICON_TONE_TOKEN_MAP[tone]];
}

export function getCoachModeIconName(mode: CoachAssistMode): SheepsheadIconName {
  if (mode === 'coach') return 'coach-live';
  if (mode === 'hints') return 'coach-hints';
  return 'coach-challenge';
}

export function getThemeIconName(resolvedTheme: ResolvedTheme): SheepsheadIconName {
  return resolvedTheme === 'light' ? 'theme-light' : 'theme-dark';
}

export function getSoundIconName(enabled: boolean): SheepsheadIconName {
  return enabled ? 'sound-on' : 'sound-off';
}

export function getTalkIconName(enabled: boolean): SheepsheadIconName {
  return enabled ? 'table-talk' : 'table-talk-off';
}

export function getReactionIconName(id: OnlineReactionId): SheepsheadIconName {
  return REACTION_ICON_MAP[id];
}

export function getReactionIconTone(id: OnlineReactionId): IconTone {
  return REACTION_TONE_MAP[id];
}

export function isSheepsheadIconName(raw: unknown): raw is SheepsheadIconName {
  return typeof raw === 'string' && ICON_NAME_SET.has(raw);
}

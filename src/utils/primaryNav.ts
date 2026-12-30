import type { SheepsheadIconName } from './sheepsheadIcons';

export type PrimaryNavTab = 'home' | 'learn' | 'history' | 'settings';

export interface PrimaryNavTabItem {
  id: PrimaryNavTab;
  label: string;
  icon: SheepsheadIconName;
  route: string;
}

export const PRIMARY_NAV_TABS: readonly PrimaryNavTabItem[] = [
  { id: 'home', label: 'Home', icon: 'home', route: '/' },
  { id: 'learn', label: 'Learn', icon: 'academy', route: '/training' },
  { id: 'history', label: 'History', icon: 'history', route: '/history' },
  { id: 'settings', label: 'Settings', icon: 'settings', route: '/settings?tab=profile' },
];

export type PrimaryNavTransition =
  | { action: 'stay' }
  | { action: 'push' | 'replace' | 'dismissTo'; href: string };

/**
 * Resolves how tapping a tab in the persistent bottom navigation bar should
 * transition routes so Home stays at the root of the stack and sibling tabs
 * swap cleanly without piling up duplicate history entries.
 */
export function resolvePrimaryNavTransition(
  activeTab: PrimaryNavTab,
  targetTab: PrimaryNavTab,
): PrimaryNavTransition {
  if (activeTab === targetTab) {
    return { action: 'stay' };
  }
  const target = PRIMARY_NAV_TABS.find((t) => t.id === targetTab);
  if (!target) {
    return { action: 'stay' };
  }
  if (targetTab === 'home') {
    return { action: 'dismissTo', href: target.route };
  }
  if (activeTab === 'home') {
    return { action: 'push', href: target.route };
  }
  return { action: 'replace', href: target.route };
}

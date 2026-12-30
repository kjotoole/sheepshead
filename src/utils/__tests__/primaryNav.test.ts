import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PRIMARY_NAV_TABS,
  type PrimaryNavTab,
  resolvePrimaryNavTransition,
} from '../primaryNav';

test('PRIMARY_NAV_TABS defines the 4 persistent bottom tabs in order', () => {
  assert.deepEqual(
    PRIMARY_NAV_TABS.map((t) => ({ id: t.id, label: t.label, icon: t.icon, route: t.route })),
    [
      { id: 'home', label: 'Home', icon: 'home', route: '/' },
      { id: 'learn', label: 'Learn', icon: 'academy', route: '/training' },
      { id: 'history', label: 'History', icon: 'history', route: '/history' },
      { id: 'settings', label: 'Settings', icon: 'settings', route: '/settings?tab=profile' },
    ],
  );
});

test('resolvePrimaryNavTransition handles stay, push, and replace correctly', () => {
  const allTabs: readonly PrimaryNavTab[] = ['home', 'learn', 'history', 'settings'];

  // Same tab always stays
  for (const tab of allTabs) {
    assert.deepEqual(resolvePrimaryNavTransition(tab, tab), { action: 'stay' });
  }

  // Leaving home pushes
  assert.deepEqual(resolvePrimaryNavTransition('home', 'learn'), {
    action: 'push',
    href: '/training',
  });
  assert.deepEqual(resolvePrimaryNavTransition('home', 'history'), {
    action: 'push',
    href: '/history',
  });
  assert.deepEqual(resolvePrimaryNavTransition('home', 'settings'), {
    action: 'push',
    href: '/settings?tab=profile',
  });

  // Returning to home dismisses back to the existing Home stack entry
  for (const tab of ['learn', 'history', 'settings'] as const) {
    assert.deepEqual(resolvePrimaryNavTransition(tab, 'home'), {
      action: 'dismissTo',
      href: '/',
    });
  }

  // Switching between non-home tabs replaces
  assert.deepEqual(resolvePrimaryNavTransition('learn', 'history'), {
    action: 'replace',
    href: '/history',
  });
  assert.deepEqual(resolvePrimaryNavTransition('learn', 'settings'), {
    action: 'replace',
    href: '/settings?tab=profile',
  });
  assert.deepEqual(resolvePrimaryNavTransition('history', 'learn'), {
    action: 'replace',
    href: '/training',
  });
  assert.deepEqual(resolvePrimaryNavTransition('history', 'settings'), {
    action: 'replace',
    href: '/settings?tab=profile',
  });
  assert.deepEqual(resolvePrimaryNavTransition('settings', 'learn'), {
    action: 'replace',
    href: '/training',
  });
  assert.deepEqual(resolvePrimaryNavTransition('settings', 'history'), {
    action: 'replace',
    href: '/history',
  });

  // Unknown target safely stays
  assert.deepEqual(
    resolvePrimaryNavTransition('home', 'unknown' as PrimaryNavTab),
    { action: 'stay' },
  );
});

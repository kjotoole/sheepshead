/**
 * Shared fault-injection mutant metadata used by both `e2e/mutants.ts`
 * (browser runtime injection) and `scripts/mutate-e2e.mjs` (CLI runner).
 */
export const E2E_MUTANTS = [
  {
    id: 'console-error',
    description: 'Emits an unexpected console.error on page load',
    targetSpecs: ['e2e/lobby-and-navigation.spec.ts'],
  },
  {
    id: 'page-error',
    description: 'Throws an uncaught runtime Error after initial render',
    targetSpecs: ['e2e/lobby-and-navigation.spec.ts'],
  },
  {
    id: 'horizontal-overflow',
    description: 'Appends a 150vw element on mobile viewports (< 600px)',
    targetSpecs: ['e2e/layout-matrix.spec.ts'],
  },
  {
    id: 'felt-oval-vertical-shift',
    description: 'Shifts play-felt-oval downward by 16px once trick play starts',
    targetSpecs: ['e2e/layout-matrix.spec.ts'],
  },
  {
    id: 'felt-oval-height-delta',
    description: 'Expands play-felt-oval height by 24px during trick play',
    targetSpecs: ['e2e/layout-matrix.spec.ts'],
  },
  {
    id: 'hand-bottom-clip',
    description: 'Translates play-hand-fan down by 120px so it clips below viewport',
    targetSpecs: ['e2e/layout-matrix.spec.ts'],
  },
  {
    id: 'persistence-wipe',
    description: 'Clears localStorage on every page load/navigation',
    targetSpecs: ['e2e/gameplay-and-persistence.spec.ts'],
  },
  {
    id: 'navigation-blank',
    description: 'Blanks #root when navigating to /settings',
    targetSpecs: ['e2e/lobby-and-navigation.spec.ts'],
  },
  {
    id: 'mobile-menu-broken',
    description: 'Swallows clicks on the mobile table menu button',
    targetSpecs: ['e2e/layout-matrix.spec.ts'],
  },
  {
    id: 'api-health-broken',
    description: 'Forces /api/health to return HTTP 500',
    targetSpecs: ['e2e/lobby-and-navigation.spec.ts'],
  },
  {
    id: 'missing-main-landmark',
    description: 'Removes main landmark semantics from the page',
    targetSpecs: ['e2e/web-best-practices.spec.ts'],
  },
  {
    id: 'modal-missing-inert',
    description: 'Forces #root.inert to stay false while a modal dialog is open',
    targetSpecs: ['e2e/web-best-practices.spec.ts'],
  },
  {
    id: 'gecko-hand-result-overflow',
    description: 'Forces HandResultModal Summary to overflow vertically in Firefox Gecko',
    targetSpecs: ['e2e/gecko-mobile.spec.ts'],
    project: 'firefox',
  },
  {
    id: 'gecko-dialog-missing-overscroll',
    description: 'Clears overscroll-behavior and overflow on [role="dialog"] in Firefox Gecko',
    targetSpecs: ['e2e/gecko-mobile.spec.ts'],
    project: 'firefox',
  },
];

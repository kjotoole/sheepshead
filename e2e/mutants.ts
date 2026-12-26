import type { Page } from '@playwright/test';

export interface E2EMutantSpec {
  id: string;
  description: string;
  targetSpecs: string[];
  targetGrep?: string;
}

/**
 * Fault-injection mutants for verifying that the Playwright E2E suite
 * actually catches real regressions (the E2E equivalent of unit mutation testing).
 * Active ONLY when `E2E_MUTANT` is set by `scripts/mutate-e2e.mjs`.
 */
export const E2E_MUTANTS: E2EMutantSpec[] = [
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
  },
  {
    id: 'gecko-dialog-missing-overscroll',
    description: 'Clears overscroll-behavior and overflow on [role="dialog"] in Firefox Gecko',
    targetSpecs: ['e2e/gecko-mobile.spec.ts'],
  },
];

export const VALID_E2E_MUTANT_IDS = new Set(E2E_MUTANTS.map((m) => m.id));

/**
 * Installs a single fault-injection mutant on the Playwright Page.
 * Strictly a no-op when `mutantId` is empty/undefined.
 */
export async function applyE2EMutant(page: Page, mutantId?: string): Promise<void> {
  const id = mutantId?.trim();
  if (!id) return;

  if (!VALID_E2E_MUTANT_IDS.has(id)) {
    throw new Error(`Unknown E2E_MUTANT "${id}". Expected one of: ${[...VALID_E2E_MUTANT_IDS].join(', ')}`);
  }

  if (id === 'api-health-broken') {
    await page.route('**/api/health', async (route) => {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ ok: false, error: 'Injected E2E mutant failure' }),
      });
    });
    return;
  }

  await page.addInitScript((activeMutant: string) => {
    if (activeMutant === 'console-error') {
      console.error('Injected E2E mutant console error');
      return;
    }

    if (activeMutant === 'page-error') {
      setTimeout(() => {
        throw new Error('Injected E2E mutant page error');
      }, 50);
      return;
    }

    if (activeMutant === 'horizontal-overflow') {
      const inject = () => {
        if (window.innerWidth < 600 && !document.getElementById('__e2e_mutant_overflow')) {
          const div = document.createElement('div');
          div.id = '__e2e_mutant_overflow';
          div.style.position = 'absolute';
          div.style.top = '0';
          div.style.left = '0';
          div.style.width = '150vw';
          div.style.height = '2px';
          div.style.pointerEvents = 'none';
          document.body.appendChild(div);
        }
      };
      if (document.body) inject();
      document.addEventListener('DOMContentLoaded', inject);
      window.addEventListener('resize', inject);
      return;
    }

    if (activeMutant === 'felt-oval-vertical-shift' || activeMutant === 'felt-oval-height-delta') {
      const mutateFelt = () => {
        const felt = document.querySelector('[data-testid="play-felt-oval"]') as HTMLElement | null;
        if (!felt) return;
        const text = (felt.textContent || '').toUpperCase();
        // Trigger after initial trick-1 play begins or trick-over occurs
        const isLaterTrickState =
          text.includes('TRICK OVER') ||
          text.includes('WIN') ||
          text.includes('PTS') ||
          text.includes('TRICK 1/') ||
          text.includes('TRICK 2/');
        if (!isLaterTrickState) return;
        if (felt.dataset.__e2eMutated === '1') return;
        // Delay slightly so the baseline measurement captures the pre-mutant rect
        felt.dataset.__e2eMutated = 'pending';
        setTimeout(() => {
          if (activeMutant === 'felt-oval-vertical-shift') {
            felt.style.setProperty('margin-top', '16px', 'important');
          } else {
            const currentH = felt.getBoundingClientRect().height;
            felt.style.setProperty('height', `${Math.round(currentH + 24)}px`, 'important');
            felt.style.setProperty('min-height', `${Math.round(currentH + 24)}px`, 'important');
          }
          felt.dataset.__e2eMutated = '1';
        }, 400);
      };
      const obs = new MutationObserver(mutateFelt);
      const start = () => obs.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
      start();
      setInterval(mutateFelt, 150);
      return;
    }

    if (activeMutant === 'hand-bottom-clip') {
      const clipHand = () => {
        const hand = document.querySelector('[data-testid="play-hand-fan"]') as HTMLElement | null;
        if (hand) {
          hand.style.setProperty('transform', 'translateY(120px)', 'important');
        }
      };
      const obs = new MutationObserver(clipHand);
      obs.observe(document.documentElement, { childList: true, subtree: true });
      setInterval(clipHand, 150);
      return;
    }

    if (activeMutant === 'persistence-wipe') {
      try {
        window.localStorage.clear();
      } catch {
        // Ignore storage restrictions
      }
      return;
    }

    if (activeMutant === 'navigation-blank') {
      const blankSettings = () => {
        if (window.location.pathname.startsWith('/settings')) {
          const root = document.getElementById('root') || document.body;
          if (root) root.innerHTML = '';
        }
      };
      setInterval(blankSettings, 80);
      window.addEventListener('popstate', blankSettings);
      return;
    }

    if (activeMutant === 'mobile-menu-broken') {
      document.addEventListener(
        'click',
        (event) => {
          const target = event.target as HTMLElement | null;
          const btn = target?.closest?.('[aria-label*="Open table menu"]');
          if (btn) {
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();
          }
        },
        true,
      );
      return;
    }

    if (activeMutant === 'missing-main-landmark') {
      const stripMain = () => {
        for (const el of Array.from(document.querySelectorAll('main, [role="main"]'))) {
          el.removeAttribute('role');
          if (el.tagName.toLowerCase() === 'main') {
            const replacement = document.createElement('div');
            replacement.className = el.className;
            while (el.firstChild) replacement.appendChild(el.firstChild);
            el.replaceWith(replacement);
          }
        }
      };
      const obs = new MutationObserver(stripMain);
      obs.observe(document.documentElement, { childList: true, subtree: true });
      setInterval(stripMain, 100);
      return;
    }

    if (activeMutant === 'modal-missing-inert') {
      const keepRootInteractive = () => {
        const root = document.getElementById('root') as (HTMLElement & { inert?: boolean }) | null;
        if (root && root.inert) {
          root.inert = false;
        }
      };
      const obs = new MutationObserver(keepRootInteractive);
      obs.observe(document.documentElement, { attributes: true, subtree: true, attributeFilter: ['inert'] });
      setInterval(keepRootInteractive, 50);
      return;
    }

    if (activeMutant === 'gecko-hand-result-overflow') {
      const forceOverflow = () => {
        const scroll = document.querySelector('[data-testid="hand-result-scroll"]') as HTMLElement | null;
        if (!scroll) return;
        scroll.style.setProperty('overflow-y', 'auto', 'important');
        if (!document.getElementById('__e2e_mutant_gecko_spacer')) {
          const target = (scroll.firstElementChild as HTMLElement | null) ?? scroll;
          const spacer = document.createElement('div');
          spacer.id = '__e2e_mutant_gecko_spacer';
          spacer.style.height = '240px';
          spacer.style.width = '100%';
          spacer.style.flexShrink = '0';
          target.appendChild(spacer);
        }
      };
      const obs = new MutationObserver(forceOverflow);
      obs.observe(document.documentElement, { childList: true, subtree: true });
      setInterval(forceOverflow, 50);
      return;
    }

    if (activeMutant === 'gecko-dialog-missing-overscroll') {
      const clearContainment = () => {
        for (const dialog of Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]'))) {
          dialog.style.setProperty('overscroll-behavior', 'auto', 'important');
          dialog.style.setProperty('overflow', 'visible', 'important');
        }
      };
      const obs = new MutationObserver(clearContainment);
      obs.observe(document.documentElement, {
        attributes: true,
        childList: true,
        subtree: true,
        attributeFilter: ['style', 'role'],
      });
      setInterval(clearContainment, 50);
    }
  }, id);
}

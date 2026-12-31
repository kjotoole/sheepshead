import type { Page } from '@playwright/test';
import { LEGACY_SETTINGS_STORAGE_KEY } from '../src/engine/profiles';
import { RULE_REMINDER_IDS } from '../src/engine/ruleReminders';
import { expect, test } from './fixtures';
import { seedHandResultModal } from './handResultFixture';

const MODAL_VIEWPORTS = [
  { width: 412, height: 846 },
  { width: 384, height: 735 },
  { width: 384, height: 680 },
  { width: 360, height: 640 },
  { width: 360, height: 580 },
  { width: 320, height: 568 },
  { width: 1280, height: 700 },
  { width: 1280, height: 800 },
] as const;

async function assertHandResultMatrixAndContainment(page: Page, dprLabel: string) {
  for (const scenario of ['worst-case', 'leaster'] as const) {
    await seedHandResultModal(page, scenario);

    for (const vp of MODAL_VIEWPORTS) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(140);
      const label = `${dprLabel} ${scenario} ${vp.width}x${vp.height}`;

      const modal = page.getByTestId('hand-result-modal');
      const footer = page.getByTestId('hand-result-footer');
      const scroll = page.getByTestId('hand-result-scroll');

      await expect(modal, `${label}: modal visible`).toBeVisible();
      await expect(footer, `${label}: footer visible`).toBeVisible();

      const metrics = await page.evaluate(() => {
        const modalEl = document.querySelector('[data-testid="hand-result-modal"]');
        const footerEl = document.querySelector('[data-testid="hand-result-footer"]');
        const scrollEl = document.querySelector('[data-testid="hand-result-scroll"]');
        const dialogEl = document.querySelector('[role="dialog"]');
        if (!modalEl || !footerEl || !scrollEl) return null;

        const modalRect = modalEl.getBoundingClientRect();
        const footerRect = footerEl.getBoundingClientRect();
        const scrollCS = getComputedStyle(scrollEl);
        const dialogCS = dialogEl ? getComputedStyle(dialogEl) : null;

        const tinyTargets: string[] = [];
        for (const btn of Array.from(
          modalEl.querySelectorAll('button, [role="button"], [role="tab"]'),
        )) {
          const r = btn.getBoundingClientRect();
          if (r.width > 0 && r.height > 0 && (r.width < 23.5 || r.height < 23.5)) {
            tinyTargets.push(
              `${btn.getAttribute('aria-label') || btn.textContent?.trim().slice(0, 24)} (${Math.round(r.width)}x${Math.round(r.height)})`,
            );
          }
        }

        return {
          innerH: window.innerHeight,
          modalTop: modalRect.top,
          modalBottom: modalRect.bottom,
          footerBottom: footerRect.bottom,
          scrollH: scrollEl.scrollHeight,
          clientH: scrollEl.clientHeight,
          overflowY: scrollCS.overflowY,
          touchAction: scrollCS.touchAction,
          docScrollY: window.scrollY,
          docScrollH: document.documentElement.scrollHeight,
          dialogOverflow: dialogCS?.overflow ?? '',
          dialogOverscroll: dialogCS?.overscrollBehavior ?? '',
          tinyTargets,
        };
      });

      expect(metrics, `${label}: modal DOM elements should exist`).not.toBeNull();
      expect(metrics!.dialogOverflow, `${label}: [role="dialog"] overflow`).toBe('hidden');
      expect(
        metrics!.dialogOverscroll,
        `${label}: [role="dialog"] overscrollBehavior`,
      ).toBe('contain');
      expect(metrics!.modalTop, `${label}: modal top >= 0`).toBeGreaterThanOrEqual(-1);
      expect(
        metrics!.modalBottom,
        `${label}: modal bottom=${Math.round(metrics!.modalBottom)} > innerH=${metrics!.innerH}`,
      ).toBeLessThanOrEqual(metrics!.innerH + 1);
      expect(
        metrics!.footerBottom,
        `${label}: footer bottom=${Math.round(metrics!.footerBottom)} > innerH=${metrics!.innerH}`,
      ).toBeLessThanOrEqual(metrics!.innerH + 1);
      expect(
        metrics!.scrollH,
        `${label}: scrollHeight=${metrics!.scrollH} > clientHeight=${metrics!.clientH}`,
      ).toBeLessThanOrEqual(metrics!.clientH + 1);
      expect(metrics!.overflowY, `${label}: Summary overflowY`).toBe('hidden');
      expect(metrics!.touchAction, `${label}: Summary touchAction`).toBe('none');
      expect(metrics!.docScrollY, `${label}: window.scrollY`).toBe(0);
      expect(
        metrics!.docScrollH,
        `${label}: document scrollHeight=${metrics!.docScrollH} > innerH=${metrics!.innerH}`,
      ).toBeLessThanOrEqual(metrics!.innerH + 1);
      expect(metrics!.tinyTargets, `${label}: targets smaller than 24x24px`).toEqual([]);

      const scrollBox = await scroll.boundingBox();
      if (scrollBox && scrollBox.height > 40) {
        const cx = scrollBox.x + scrollBox.width / 2;
        const cy = scrollBox.y + scrollBox.height / 2;
        await page.mouse.move(cx, cy);
        await page.mouse.down();
        await page.mouse.move(cx, cy - 80, { steps: 5 });
        await page.mouse.move(cx, cy + 80, { steps: 5 });
        await page.mouse.up();
        await page.waitForTimeout(40);
        const afterDrag = await page.evaluate(() => ({
          scrollTop: document.querySelector('[data-testid="hand-result-scroll"]')?.scrollTop ?? 0,
          windowScrollY: window.scrollY,
        }));
        expect(afterDrag.scrollTop, `${label}: scrollTop after drag`).toBe(0);
        expect(afterDrag.windowScrollY, `${label}: window.scrollY after drag`).toBe(0);
      }
    }
  }
}

async function assertReviewAndAdaptiveFallbacks(page: Page, dprLabel: string) {
  await seedHandResultModal(page, 'worst-case');

  // Coach Review tab unlocks scrolling and keeps footer pinned inside viewport
  await page.setViewportSize({ width: 384, height: 680 });
  await page.waitForTimeout(120);
  await page.getByRole('tab', { name: /Coach Review/i }).click();
  await expect
    .poll(
      async () =>
        page.getByTestId('hand-result-scroll').evaluate((el) => {
          const footer = document.querySelector('[data-testid="hand-result-footer"]');
          return {
            overflowY: getComputedStyle(el).overflowY,
            canOverflow: el.scrollHeight > el.clientHeight,
            footerFits: Boolean(footer && footer.getBoundingClientRect().bottom <= window.innerHeight + 1),
          };
        }),
      { timeout: 3_000, message: `${dprLabel}: Coach Review should unlock scroll with pinned footer` },
    )
    .toEqual({ overflowY: 'auto', canOverflow: true, footerFits: true });

  // Switching back to Summary re-locks scrolling cleanly
  await page.getByRole('tab', { name: /^Summary$/i }).click();
  await expect
    .poll(
      async () =>
        page.getByTestId('hand-result-scroll').evaluate((el) => ({
          overflowY: getComputedStyle(el).overflowY,
          fits: el.scrollHeight <= el.clientHeight + 1,
        })),
      { timeout: 3_000, message: `${dprLabel}: returning to Summary should re-lock scroll` },
    )
    .toEqual({ overflowY: 'hidden', fits: true });

  // Accessibility fallback: tiny landscape unlocks scrolling instead of clipping
  await page.setViewportSize({ width: 640, height: 340 });
  await expect
    .poll(
      async () =>
        page.getByTestId('hand-result-scroll').evaluate((el) => getComputedStyle(el).overflowY),
      { timeout: 3_000, message: `${dprLabel}: tiny landscape should unlock scroll` },
    )
    .toBe('auto');

  // Firefox Android Automatic Font Sizing (~125% non-compounding) auto-steps density to stay scroll-free
  await page.setViewportSize({ width: 384, height: 735 });
  await page.waitForTimeout(150);
  await page.evaluate(() => {
    const modal = document.querySelector('[data-testid="hand-result-modal"]');
    if (!modal) return;
    for (const el of Array.from(modal.querySelectorAll<HTMLElement>('*'))) {
      if (
        el.children.length > 0 &&
        !Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent?.trim())
      ) {
        continue;
      }
      const cs = getComputedStyle(el);
      const fs = parseFloat(cs.fontSize);
      const lh = parseFloat(cs.lineHeight);
      if (Number.isFinite(fs) && fs > 0) el.style.fontSize = `${Math.round(fs * 1.25)}px`;
      if (Number.isFinite(lh) && lh > 0) el.style.lineHeight = `${Math.round(lh * 1.25)}px`;
    }
  });
  await expect
    .poll(
      async () =>
        page.evaluate(() => {
          const scroll = document.querySelector('[data-testid="hand-result-scroll"]');
          const footer = document.querySelector('[data-testid="hand-result-footer"]');
          if (!scroll || !footer) return null;
          return {
            overflowY: getComputedStyle(scroll).overflowY,
            fits: scroll.scrollHeight <= scroll.clientHeight + 1,
            footerFits: footer.getBoundingClientRect().bottom <= window.innerHeight + 1,
          };
        }),
      {
        timeout: 3_000,
        message: `${dprLabel}: 125% font inflation should auto-step density to stay scroll-free`,
      },
    )
    .toEqual({ overflowY: 'hidden', fits: true, footerFits: true });
}

test.describe('Gecko / Firefox mobile regression suite (DPR 1)', () => {
  test.use({ hasTouch: true, deviceScaleFactor: 1 });

  test('HandResultModal Summary fits with zero scroll and dialog containment across viewports', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await assertHandResultMatrixAndContainment(page, '[dpr=1]');
  });

  test('HandResultModal Coach Review, landscape fallback, and 125% font inflation behave cleanly', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await assertReviewAndAdaptiveFallbacks(page, '[dpr=1]');
  });
});

test.describe('Gecko / Firefox mobile regression suite (DPR 2.8125)', () => {
  test.use({ hasTouch: true, deviceScaleFactor: 2.8125 });

  test('HandResultModal Summary fits with zero scroll and dialog containment at fractional DPR', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await assertHandResultMatrixAndContainment(page, '[dpr=2.8125]');
  });

  test('HandResultModal Coach Review, landscape fallback, and 125% font inflation at fractional DPR', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await assertReviewAndAdaptiveFallbacks(page, '[dpr=2.8125]');
  });

  test('play-arena stays locked against drag and bottom clipping on Firefox mobile @smoke', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    // Suppress one-time rule reminder modals (e.g. Going Alone, Cracking, Leasters) so a
    // random bot decision never blocks the hand before reaching the viewer's turn.
    await page.addInitScript(
      ({ key, disabledRuleReminders }) => {
        try {
          const existing = JSON.parse(window.localStorage.getItem(key) || '{}');
          window.localStorage.setItem(
            key,
            JSON.stringify({
              ...existing,
              showLeasterRules: false,
              disabledRuleReminders,
            }),
          );
        } catch {
          window.localStorage.setItem(
            key,
            JSON.stringify({ showLeasterRules: false, disabledRuleReminders }),
          );
        }
      },
      {
        key: LEGACY_SETTINGS_STORAGE_KEY,
        disabledRuleReminders: [...RULE_REMINDER_IDS],
      },
    );
    for (const vp of [
      { width: 384, height: 735 },
      { width: 384, height: 680 },
      { width: 360, height: 640 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto(`/play?mode=solo-bots&fresh=1&nonce=gecko-${vp.width}x${vp.height}`);

      const arena = page.getByTestId('play-arena');
      const felt = page.getByTestId('play-felt-oval');
      const hand = page.getByTestId('play-hand-fan');
      await expect(arena).toBeVisible();
      await expect(felt).toBeVisible();
      await expect(hand).toBeVisible();

      const label = `play-arena ${vp.width}x${vp.height}`;
      const metrics = await arena.evaluate((el) => {
        const cs = getComputedStyle(el);
        return {
          overflowY: cs.overflowY,
          touchAction: cs.touchAction,
          overscrollY: cs.overscrollBehaviorY,
          scrollH: el.scrollHeight,
          clientH: el.clientHeight,
          docScrollW: Math.max(
            document.documentElement.scrollWidth,
            document.body?.scrollWidth ?? 0,
          ),
          innerW: window.innerWidth,
        };
      });
      expect(metrics.overflowY, `${label}: overflowY`).toBe('hidden');
      expect(metrics.touchAction, `${label}: touchAction`).toBe('none');
      expect(metrics.overscrollY, `${label}: overscrollBehaviorY`).toBe('none');
      expect(
        metrics.scrollH,
        `${label}: scrollHeight=${metrics.scrollH} > clientHeight=${metrics.clientH}`,
      ).toBeLessThanOrEqual(metrics.clientH + 1);
      expect(
        metrics.docScrollW,
        `${label}: scrollWidth=${metrics.docScrollW} > innerWidth=${metrics.innerW}`,
      ).toBeLessThanOrEqual(metrics.innerW + 1);

      // Wait for a human decision turn (YOUR TURN / BURY 2) so all bot timers are paused
      // before checking bottom hand clipping and vertical drag lock. During bot turns inside
      // Picking, TableActionDock and CoachPanel mount/expand when the turn reaches the viewer,
      // which legitimately re-centers feltOval even though play-top-bar still reads "Picking".
      await expect
        .poll(
          async () =>
            page.evaluate(() => {
              const human =
                document.querySelector('[data-testid="play-human-zone"]')?.textContent || '';
              return /YOUR TURN|BURY 2/i.test(human);
            }),
          {
            timeout: 20_000,
            intervals: [100],
            message: `${label}: expected human turn to pause bot timers`,
          },
        )
        .toBe(true);

      const handBox = await hand.boundingBox();
      expect(handBox, `${label}: hand boundingBox`).not.toBeNull();
      expect(
        handBox!.y + handBox!.height,
        `${label}: hand bottom clipped`,
      ).toBeLessThanOrEqual(vp.height + 2);

      // Verify vertical drag never scrolls or shifts felt within the same game/UI state.
      // Exclude mobile bot banter buttons (absolutely positioned, 0px layout impact) so an
      // auto-dismissing quote does not trigger unnecessary retries.
      const readUiStateKey = () =>
        page.evaluate(() => {
          const topBar = (
            document.querySelector('[data-testid="play-top-bar"]')?.textContent || ''
          ).trim();
          const coachEl = document.querySelector('[data-testid="play-coach-slot"]');
          const coachText = (coachEl?.textContent || '').trim();
          const coachHeight = coachEl ? Math.round(coachEl.getBoundingClientRect().height) : 0;
          const human = (
            document.querySelector('[data-testid="play-human-zone"]')?.textContent || ''
          ).trim();
          const buttons = Array.from(document.querySelectorAll('[data-testid="play-arena"] button'))
            .filter((btn) => !(btn.getAttribute('aria-label') || '').includes('says:'))
            .map((btn) => (btn.textContent || '').trim())
            .join('|');
          return `${topBar}::${buttons}::${coachHeight}::${coachText}::${human}`;
        });

      let verifiedDrag = false;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        let stateKeyBefore = await readUiStateKey();
        let feltBefore = await felt.boundingBox();
        for (let settle = 0; settle < 8; settle += 1) {
          await page.waitForTimeout(200);
          const nextStateKey = await readUiStateKey();
          const nextBox = await felt.boundingBox();
          if (
            feltBefore &&
            nextBox &&
            nextStateKey === stateKeyBefore &&
            Math.abs(nextBox.y - feltBefore.y) <= 0.5
          ) {
            feltBefore = nextBox;
            break;
          }
          stateKeyBefore = nextStateKey;
          feltBefore = nextBox;
        }
        expect(feltBefore, `${label}: felt boundingBox`).not.toBeNull();

        const cx = feltBefore!.x + feltBefore!.width / 2;
        const cy = feltBefore!.y + feltBefore!.height / 2;
        await page.mouse.move(cx, cy);
        await page.mouse.down();
        await page.mouse.move(cx, cy - 80, { steps: 6 });
        await page.mouse.move(cx, cy + 80, { steps: 8 });
        await page.mouse.up();
        await page.waitForTimeout(80);

        const feltAfter = await felt.boundingBox();
        const stateKeyAfter = await readUiStateKey();
        const scrollAfter = await page.evaluate(() => ({
          arenaScrollTop: document.querySelector('[data-testid="play-arena"]')?.scrollTop ?? 0,
          windowScrollY: window.scrollY,
        }));
        expect(scrollAfter.arenaScrollTop, `${label}: arena scrollTop after drag`).toBe(0);
        expect(scrollAfter.windowScrollY, `${label}: window.scrollY after drag`).toBe(0);

        if (stateKeyAfter !== stateKeyBefore) {
          continue;
        }
        expect(
          Math.abs(feltAfter!.y - feltBefore!.y),
          `${label}: felt shifted on vertical drag`,
        ).toBeLessThanOrEqual(0.5);
        verifiedDrag = true;
        break;
      }
      expect(verifiedDrag, `${label}: completed drag check within a stable UI state`).toBe(true);
    }
  });

  test('quickly pressing Back after tapping Play vs. Bots opens LeaveMatchModal on Firefox mobile', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 384, height: 735 });
    await page.goto('/new-game');
    await page.getByRole('button', { name: /Play vs\. Bots/i }).click();
    // Wait for the route URL change (before the lazy /play chunk finishes mounting)
    // and immediately press Back to simulate a fast user Back tap on mobile.
    await expect(page).toHaveURL(/\/play\?mode=solo-bots/);
    await page.waitForTimeout(25);
    await page.goBack();

    await expect(page).toHaveURL(/\/play\?mode=solo-bots/);
    await expect(page.getByTestId('play-top-bar')).toBeVisible();
    await expect(page.getByText('Leave the Table?')).toBeVisible();

    // Confirming Save & Go to Lobby unwinds the guard cleanly back to /.
    await page.getByRole('button', { name: /Save & Go to Lobby|Save/i }).first().click();
    await expect(page).toHaveURL(/\/$/);
  });

  test('pressing Back on trick inspector returns to Coach Review scroll position before LeaveMatchModal on Firefox mobile', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 384, height: 735 });
    await seedHandResultModal(page, 'worst-case');

    // Open Coach Review tab, scroll down, and open a specific trick.
    const reviewTab = page.getByRole('tab', { name: /Coach Review/i });
    await reviewTab.click();
    const scroll = page.getByTestId('hand-result-scroll');
    await expect
      .poll(() => scroll.evaluate((el) => el.scrollHeight > el.clientHeight))
      .toBe(true);
    await scroll.evaluate((el) => {
      el.scrollTop = 260;
      el.dispatchEvent(new Event('scroll'));
    });
    const trickBtn = page.getByRole('button', { name: /Inspect Trick/i }).last();
    await expect(trickBtn).toBeVisible();
    await trickBtn.scrollIntoViewIfNeeded();
    const savedScrollTop = await scroll.evaluate((el) => el.scrollTop);
    expect(savedScrollTop).toBeGreaterThan(60);
    await trickBtn.click();
    await expect(page.getByRole('button', { name: 'Back to move list' })).toBeVisible();

    // First Back from Trick Inspector returns to the exact spot in Coach Review (NOT Lobby, NOT Leave modal).
    await page.goBack();
    await expect(page).toHaveURL(/\/play\?mode=solo-bots/);
    await expect(page.getByRole('button', { name: 'Back to move list' })).toHaveCount(0);
    await expect(reviewTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByText('Leave the Table?')).toHaveCount(0);
    await expect
      .poll(() => scroll.evaluate((el) => el.scrollTop), { timeout: 3_000 })
      .toBeGreaterThan(Math.max(40, savedScrollTop - 60));

    // Immediate second Back (within old 600ms window) must open LeaveMatchModal, never drop to Lobby.
    await page.goBack();
    await expect(page).toHaveURL(/\/play\?mode=solo-bots/);
    await expect(page.getByText('Leave the Table?')).toBeVisible();

    // Dismissing LeaveMatchModal keeps Coach Review active.
    await page.getByRole('button', { name: /Back to Hand Summary/i }).click();
    await expect(page.getByText('Leave the Table?')).toHaveCount(0);
    await expect(reviewTab).toHaveAttribute('aria-selected', 'true');

    // Save to lobby, reload to prove real hand-over snapshot persists, then resume.
    await page.goBack();
    await expect(page.getByText('Leave the Table?')).toBeVisible();
    await page.getByRole('button', { name: /Save & Go to Lobby/i }).click();
    await expect(page).toHaveURL(/\/$/);
    await page.reload();
    await expect(page.getByText(/MATCH IN PROGRESS/i).last()).toBeVisible();

    await page.getByRole('button', { name: /Resume Match/i }).last().click();
    await expect(page.getByTestId('hand-result-modal')).toBeVisible();
    await reviewTab.click();
    await page.getByRole('button', { name: /Inspect Trick/i }).first().click();
    await expect(page.getByRole('button', { name: 'Back to move list' })).toBeVisible();

    // Simulate Firefox skipping past the guard entry straight to / while viewing a trick.
    await page.evaluate(() => {
      window.history.go(-2);
    });
    await expect(page).toHaveURL(/\/play\?mode=solo-bots/);
    await expect(page.getByRole('button', { name: 'Back to move list' })).toHaveCount(0);
    await expect(reviewTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByText('Leave the Table?')).toHaveCount(0);

    // Second skipped Back opens LeaveMatchModal instead of returning to Lobby.
    await page.evaluate(() => {
      window.history.go(-2);
    });
    await expect(page).toHaveURL(/\/play\?mode=solo-bots/);
    await expect(page.getByText('Leave the Table?')).toBeVisible();
  });

  test('switching primary bottom tabs on fresh load shows zero blank dark frames with delayed chunks', async ({
    page,
  }) => {
    const delayedChunks = new Set<string>();
    await page.route(/\/_expo\/static\/js\/web\/(training|history|settings)-.*\.js/, async (route) => {
      const url = route.request().url();
      const match = /\/(training|history|settings)-/.exec(url);
      if (match && !delayedChunks.has(match[1])) {
        delayedChunks.add(match[1]);
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      await route.continue();
    });

    await page.setViewportSize({ width: 384, height: 735 });
    await page.goto('/', { waitUntil: 'load' });
    await expect(page.getByTestId('home-play-cta')).toBeVisible();
    await expect(page.getByTestId('bottom-nav-tab-home')).toHaveAttribute('aria-current', 'page');

    await page.evaluate(() => {
      const blankFrames: {
        at: number;
        path: string;
        hasVisibleNav: boolean;
        hasVisibleMain: boolean;
      }[] = [];

      const isVisible = (el: Element): boolean => {
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return false;
        let node: Element | null = el;
        while (node) {
          const cs = getComputedStyle(node);
          if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) {
            return false;
          }
          node = node.parentElement;
        }
        return true;
      };

      const sample = () => {
        const navs = Array.from(document.querySelectorAll('[role="navigation"]'));
        const mains = Array.from(document.querySelectorAll('[role="main"]'));
        const hasVisibleNav = navs.some(isVisible);
        const hasVisibleMain = mains.some(isVisible);
        if (!hasVisibleNav || !hasVisibleMain) {
          blankFrames.push({
            at: Math.round(performance.now()),
            path: window.location.pathname,
            hasVisibleNav,
            hasVisibleMain,
          });
        }
      };

      let running = true;
      const observer = new MutationObserver(() => sample());
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['style', 'class'],
      });

      const tick = () => {
        if (!running) return;
        sample();
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);

      (window as unknown as {
        __stopBlankFrameMonitor?: () => typeof blankFrames;
      }).__stopBlankFrameMonitor = () => {
        running = false;
        observer.disconnect();
        sample();
        return blankFrames;
      };
    });

    const homeNav = page.getByTestId('home-bottom-nav');
    await expect(homeNav.getByTestId('bottom-nav-tab-home')).toHaveAttribute('aria-current', 'page');

    await homeNav.getByTestId('bottom-nav-tab-learn').click();
    await expect(page).toHaveURL(/\/training$/);
    const nav = page.getByTestId('primary-bottom-nav');
    await expect(nav.getByTestId('bottom-nav-tab-learn')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('learn-progress-card')).toBeVisible();

    await nav.getByTestId('bottom-nav-tab-history').click();
    await expect(page).toHaveURL(/\/history$/);
    await expect(nav.getByTestId('bottom-nav-tab-history')).toHaveAttribute('aria-current', 'page');

    await nav.getByTestId('bottom-nav-tab-settings').click();
    await expect(page).toHaveURL(/\/settings/);
    await expect(nav.getByTestId('bottom-nav-tab-settings')).toHaveAttribute('aria-current', 'page');

    await nav.getByTestId('bottom-nav-tab-home').click();
    await expect(page).toHaveURL(/\/$/);
    await expect(homeNav.getByTestId('bottom-nav-tab-home')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('home-play-cta')).toBeVisible();

    const blankFrames = await page.evaluate(() => {
      const stop = (
        window as unknown as {
          __stopBlankFrameMonitor?: () => {
            at: number;
            path: string;
            hasVisibleNav: boolean;
            hasVisibleMain: boolean;
          }[];
        }
      ).__stopBlankFrameMonitor;
      return stop ? stop() : [];
    });

    expect(Array.from(delayedChunks).sort()).toEqual(['history', 'settings', 'training']);
    expect(blankFrames).toEqual([]);
  });

  test('non-tab transitions to settings, lessons, and routes show zero blank dark frames with delayed chunks', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const delayPattern =
      /\/_expo\/static\/js\/web\/(training|history|settings|new-game|play|academyBundle|profile|multiplayer|room|join)-.*\.js/;

    const attachBlankMonitor = async () => {
      await page.evaluate(() => {
        const blankFrames: {
          at: number;
          path: string;
          visibleTextLen: number;
          visibleSvgs: number;
        }[] = [];

        const isVisible = (el: Element): boolean => {
          const rect = el.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) return false;
          let node: Element | null = el;
          while (node) {
            const cs = getComputedStyle(node);
            if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) {
              return false;
            }
            node = node.parentElement;
          }
          return true;
        };

        const sample = () => {
          const root = document.getElementById('root');
          const visibleTextLen = root ? (root.innerText || '').trim().length : 0;
          const visibleSvgs = Array.from(document.querySelectorAll('svg')).filter(isVisible).length;
          if (visibleTextLen === 0 && visibleSvgs === 0) {
            blankFrames.push({
              at: Math.round(performance.now()),
              path: `${window.location.pathname}${window.location.search}`,
              visibleTextLen,
              visibleSvgs,
            });
          }
        };

        let running = true;
        const observer = new MutationObserver(() => sample());
        observer.observe(document.body, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['style', 'class'],
        });

        const tick = () => {
          if (!running) return;
          sample();
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);

        (window as unknown as {
          __stopFullBlankMonitor?: () => typeof blankFrames;
        }).__stopFullBlankMonitor = () => {
          running = false;
          observer.disconnect();
          sample();
          return blankFrames;
        };
      });
    };

    const stopBlankMonitor = async (label: string) => {
      const blanks = await page.evaluate(() => {
        const stop = (
          window as unknown as {
            __stopFullBlankMonitor?: () => {
              at: number;
              path: string;
              visibleTextLen: number;
              visibleSvgs: number;
            }[];
          }
        ).__stopFullBlankMonitor;
        return stop ? stop() : [];
      });
      expect(blanks, `${label}: expected zero blank dark frames`).toEqual([]);
    };

    const installChunkDelay = async (seen: Set<string>) => {
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await page.route(delayPattern, async (route) => {
        const url = route.request().url();
        const match = /\/([a-zA-Z0-9_-]+)-[a-f0-9]+\.js/.exec(url);
        const name = match ? match[1] : url;
        if (!seen.has(name)) {
          seen.add(name);
          await new Promise((resolve) => setTimeout(resolve, 200));
        }
        await route.continue();
      });
    };

    await page.setViewportSize({ width: 384, height: 735 });

    // 1. Home -> VersionFooter -> Settings
    {
      const seen = new Set<string>();
      await installChunkDelay(seen);
      await page.goto('/', { waitUntil: 'load' });
      await expect(page.getByTestId('home-play-cta')).toBeVisible();
      await attachBlankMonitor();
      await page.getByTestId('lobby-version-footer').click();
      await expect(page.getByText('Coach Assist Mode')).toBeVisible();
      await stopBlankMonitor('Home -> VersionFooter -> Settings');
      expect(seen.has('settings')).toBe(true);
    }

    // 2. Home -> Learn -> Start Lesson (Continue CTA)
    {
      const seen = new Set<string>();
      await installChunkDelay(seen);
      await page.goto('/', { waitUntil: 'load' });
      await expect(page.getByTestId('home-play-cta')).toBeVisible();
      await page.getByTestId('home-bottom-nav').getByTestId('bottom-nav-tab-learn').click();
      await expect(page.getByTestId('learn-continue-cta')).toBeVisible();
      await attachBlankMonitor();
      await page.getByTestId('learn-continue-cta').click();
      await expect(page.getByTestId('play-top-bar')).toBeVisible();
      await expect(page.getByTestId('academy-lesson-selector')).toBeVisible();
      await stopBlankMonitor('Home -> Learn -> Start Lesson');
      expect(seen.has('play')).toBe(true);
      expect(seen.has('academyBundle')).toBe(true);
    }

    // 3. Home -> Coach Academy card
    {
      const seen = new Set<string>();
      await installChunkDelay(seen);
      await page.goto('/', { waitUntil: 'load' });
      await expect(page.getByTestId('home-play-cta')).toBeVisible();
      await attachBlankMonitor();
      await page.getByRole('button', { name: /Coach Academy/i }).click();
      await expect(page.getByTestId('academy-lesson-selector')).toBeVisible();
      await stopBlankMonitor('Home -> Coach Academy card');
      expect(seen.has('play')).toBe(true);
      expect(seen.has('academyBundle')).toBe(true);
    }

    // 4. Solo Play -> Mobile Menu -> Full Settings
    {
      const seen = new Set<string>();
      await installChunkDelay(seen);
      await page.goto('/play?mode=solo-bots&fresh=1', { waitUntil: 'load' });
      await expect(page.getByTestId('play-top-bar')).toBeVisible();
      await attachBlankMonitor();
      await page.getByRole('button', { name: /Open table menu/i }).click();
      await page.getByRole('button', { name: /Full Settings/i }).click();
      await expect(page.getByText('Your Player Profile')).toBeVisible();
      await stopBlankMonitor('Solo Play -> Mobile Menu -> Full Settings');
      expect(seen.has('settings')).toBe(true);
    }

    // 5. Academy -> Mobile Menu -> Full Settings
    {
      const seen = new Set<string>();
      await installChunkDelay(seen);
      await page.goto('/play?mode=academy&lesson=basics-tricks-and-points', { waitUntil: 'load' });
      await expect(page.getByTestId('play-top-bar')).toBeVisible();
      await expect(page.getByTestId('academy-lesson-selector')).toBeVisible();
      await attachBlankMonitor();
      await page.getByRole('button', { name: /Open table menu/i }).click();
      await page.getByRole('button', { name: /Full Settings/i }).click();
      await expect(page.getByText('Your Player Profile')).toBeVisible();
      await stopBlankMonitor('Academy -> Mobile Menu -> Full Settings');
      expect(seen.has('settings')).toBe(true);
    }

    // 6. Solo Play -> Mobile Menu -> Coach Academy (verifies academyBundle preloads before swap)
    {
      const seen = new Set<string>();
      await installChunkDelay(seen);
      await page.goto('/play?mode=solo-bots&fresh=1', { waitUntil: 'load' });
      await expect(page.getByTestId('play-top-bar')).toBeVisible();
      await attachBlankMonitor();
      await page.getByRole('button', { name: /Open table menu/i }).click();
      await page.getByRole('button', { name: /Coach Academy/i }).click();
      await expect(page.getByTestId('academy-lesson-selector')).toBeVisible();
      await stopBlankMonitor('Solo Play -> Mobile Menu -> Coach Academy');
      expect(seen.has('academyBundle')).toBe(true);
    }

    // 7. Home -> New Game -> Play vs. Bots (clear saved match from scenario 6 first)
    {
      await page.evaluate(() => window.localStorage.clear());
      const seen = new Set<string>();
      await installChunkDelay(seen);
      await page.goto('/', { waitUntil: 'load' });
      await expect(page.getByTestId('home-play-cta')).toBeVisible();
      await attachBlankMonitor();
      await page.getByTestId('home-play-cta').click();
      await expect(page.getByTestId('new-game-start-btn')).toBeVisible();
      await page.getByTestId('new-game-start-btn').click();
      await expect(page.getByTestId('play-arena')).toBeVisible();
      await stopBlankMonitor('Home -> New Game -> Play vs. Bots');
      expect(seen.has('new-game')).toBe(true);
      expect(seen.has('play')).toBe(true);
    }

    // 8. New Game -> House Rules & Setup (/settings)
    {
      const seen = new Set<string>();
      await installChunkDelay(seen);
      await page.goto('/new-game', { waitUntil: 'load' });
      await expect(page.getByTestId('new-game-rules-btn')).toBeVisible();
      await attachBlankMonitor();
      await page.getByTestId('new-game-rules-btn').click();
      await expect(page.getByText('Coach Assist Mode')).toBeVisible();
      await stopBlankMonitor('New Game -> House Rules & Setup');
      expect(seen.has('settings')).toBe(true);
    }

    // 9. New Game -> Play Online (/multiplayer)
    {
      const seen = new Set<string>();
      await installChunkDelay(seen);
      await page.goto('/new-game', { waitUntil: 'load' });
      await expect(page.getByTestId('new-game-online-btn')).toBeVisible();
      await attachBlankMonitor();
      await page.getByTestId('new-game-online-btn').click();
      await expect(page.getByText('Private Online Table')).toBeVisible();
      await stopBlankMonitor('New Game -> Play Online');
      expect(seen.has('multiplayer')).toBe(true);
    }

    // 10. Settings -> Manage Account (/profile)
    {
      const seen = new Set<string>();
      await installChunkDelay(seen);
      await page.goto('/settings', { waitUntil: 'load' });
      await expect(page.getByText('Your Player Profile')).toBeVisible();
      await attachBlankMonitor();
      await page.getByRole('button', { name: /Manage Google account/i }).click();
      await expect(page).toHaveURL(/\/profile$/);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await stopBlankMonitor('Settings -> Manage Account');
      expect(seen.has('profile')).toBe(true);
    }

    // 11. Home -> Game History card (/history)
    {
      const seen = new Set<string>();
      await installChunkDelay(seen);
      await page.goto('/', { waitUntil: 'load' });
      await expect(page.getByTestId('home-play-cta')).toBeVisible();
      await attachBlankMonitor();
      await page.getByRole('button', { name: /Game History and Review/i }).click();
      await expect(page.getByRole('heading', { name: /History/i })).toBeVisible();
      await stopBlankMonitor('Home -> Game History card');
      expect(seen.has('history')).toBe(true);
    }

    // 12. Direct /training?lesson=... deep-link redirect shows loading state instead of blank screen
    {
      const seen = new Set<string>();
      await installChunkDelay(seen);
      await page.goto('/training?lesson=basics-tricks-and-points', { waitUntil: 'commit' });
      await expect(page.getByTestId('academy-lesson-selector')).toBeVisible({ timeout: 15_000 });
      await expect(page).toHaveURL(/\/play\?mode=academy&lesson=basics-tricks-and-points/);
      expect(seen.has('play')).toBe(true);
      expect(seen.has('academyBundle')).toBe(true);
    }
  });
});

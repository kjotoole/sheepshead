import type { Page } from '@playwright/test';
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

      const handBox = await hand.boundingBox();
      expect(handBox, `${label}: hand boundingBox`).not.toBeNull();
      expect(
        handBox!.y + handBox!.height,
        `${label}: hand bottom clipped`,
      ).toBeLessThanOrEqual(vp.height + 2);

      // Verify vertical drag never scrolls or shifts felt within the same game phase.
      // Bots may legitimately advance Picking -> Bury mid-drag, so guard with phase equality
      // and retry up to 3 times if a live phase transition occurs during the gesture.
      const readPhaseText = () =>
        page.evaluate(() =>
          (document.querySelector('[data-testid="play-top-bar"]')?.textContent || '').trim(),
        );

      let verifiedDrag = false;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        let phaseBefore = await readPhaseText();
        let feltBefore = await felt.boundingBox();
        for (let settle = 0; settle < 8; settle += 1) {
          await page.waitForTimeout(200);
          const nextPhase = await readPhaseText();
          const nextBox = await felt.boundingBox();
          if (
            feltBefore &&
            nextBox &&
            nextPhase === phaseBefore &&
            Math.abs(nextBox.y - feltBefore.y) <= 0.5
          ) {
            feltBefore = nextBox;
            break;
          }
          phaseBefore = nextPhase;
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
        const phaseAfter = await readPhaseText();
        const scrollAfter = await page.evaluate(() => ({
          arenaScrollTop: document.querySelector('[data-testid="play-arena"]')?.scrollTop ?? 0,
          windowScrollY: window.scrollY,
        }));
        expect(scrollAfter.arenaScrollTop, `${label}: arena scrollTop after drag`).toBe(0);
        expect(scrollAfter.windowScrollY, `${label}: window.scrollY after drag`).toBe(0);

        if (phaseAfter !== phaseBefore) {
          continue;
        }
        expect(
          Math.abs(feltAfter!.y - feltBefore!.y),
          `${label}: felt shifted on vertical drag`,
        ).toBeLessThanOrEqual(0.5);
        verifiedDrag = true;
        break;
      }
      expect(verifiedDrag, `${label}: completed drag check within a stable phase`).toBe(true);
    }
  });
});

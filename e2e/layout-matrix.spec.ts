import type { Page } from '@playwright/test';
import { createDefaultPlayers } from '../src/engine/ai';
import { createPlayerFromBot, getBotById } from '../src/engine/bots';
import { createSeededRng, getCard } from '../src/engine/cards';
import {
  ACTIVE_MATCH_SCHEMA_VERSION,
  isValidActiveMatchSnapshot,
  type ActiveMatchSnapshot,
} from '../src/engine/matchSession';
import {
  applyBury,
  applyCallDecision,
  applyCrackDecision,
  applyPickDecision,
  applyPlayCard,
  DEFAULT_HOUSE_RULES,
  getCallableOptions,
  getLegalPlays,
  startNewHand,
} from '../src/engine/rules';
import type { CardId } from '../src/engine/types';
import { expect, test } from './fixtures';
import { seedHandResultModal, seedPartnerCallScreen } from './handResultFixture';

async function assertNoHorizontalOverflow(page: Page) {
  const { scrollWidth, maxRight, innerWidth } = await page.evaluate(() => {
    const root = document.getElementById('root');
    const bodyChildren = Array.from(document.body?.children ?? []);
    const childMaxRight = bodyChildren.reduce((max, el) => {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return max;
      return Math.max(max, Math.ceil(rect.right));
    }, 0);
    return {
      scrollWidth: Math.max(
        document.documentElement.scrollWidth,
        document.body?.scrollWidth ?? 0,
        root?.scrollWidth ?? 0,
      ),
      maxRight: childMaxRight,
      innerWidth: window.innerWidth,
    };
  });
  expect(
    scrollWidth,
    `Horizontal overflow detected: scrollWidth=${scrollWidth} > innerWidth=${innerWidth}`,
  ).toBeLessThanOrEqual(innerWidth + 1);
  expect(
    maxRight,
    `Horizontal overflow detected: body child right=${maxRight} > innerWidth=${innerWidth}`,
  ).toBeLessThanOrEqual(innerWidth + 1);
}

async function assertHandNotBottomClipped(page: Page) {
  const hand = page.getByTestId('play-hand-fan');
  await expect(hand).toBeVisible();
  const box = await hand.boundingBox();
  expect(box, 'play-hand-fan boundingBox should exist').not.toBeNull();
  const innerHeight = await page.evaluate(() => window.innerHeight);
  expect(
    box!.y + box!.height,
    `Bottom hand clipping detected: hand bottom=${Math.round(box!.y + box!.height)} > innerHeight=${innerHeight}`,
  ).toBeLessThanOrEqual(innerHeight + 2);
}

async function seedActiveTrickOneMatch(
  page: Page,
  options: {
    handNumber?: number;
    playerCount?: 3 | 5;
    coachMode?: 'coach' | 'hints' | 'challenge';
    pauseOnHumanTurn?: boolean;
  } = {},
) {
  const playerCount = options.playerCount ?? 5;
  const handNumber = options.handNumber ?? 6;
  const coachMode = options.coachMode ?? 'coach';
  const basePlayers = createDefaultPlayers(playerCount);
  const rules = {
    ...DEFAULT_HOUSE_RULES,
    playerCount,
    allowCracking: false,
    allowUnknown: false,
  };
  let state = startNewHand({
    handNumber,
    dealerSeat: playerCount - 1,
    players: basePlayers,
    rules,
    rng: createSeededRng(20261230 + handNumber),
  });
  // Let seat 1 pick (or pass around to Leaster if needed) cleanly into trick 1
  if (state.phase === 'picking') {
    state = applyPickDecision(state, state.turnSeat, false);
  }
  if (state.phase === 'picking') {
    state = applyPickDecision(state, state.turnSeat, true);
  }
  if (state.phase === 'burying' && state.pickerSeat !== null) {
    const hand = state.hands[state.pickerSeat];
    state = applyBury(state, state.pickerSeat, [hand[hand.length - 1].id, hand[hand.length - 2].id]);
  }
  if (state.phase === 'calling' && state.pickerSeat !== null) {
    const opts = getCallableOptions(state.hands[state.pickerSeat], state.rules, state.buried);
    state = applyCallDecision(state, state.pickerSeat, opts[0]);
  }
  if (state.phase === 'cracking') {
    while (state.phase === 'cracking') {
      state = applyCrackDecision(state, state.turnSeat, false);
    }
  }
  // If pauseOnHumanTurn is requested, advance bot plays in trick 1 until it is seat 0's turn so timers pause.
  if (options.pauseOnHumanTurn) {
    let guard = 0;
    while (state.phase === 'playing' && state.turnSeat !== 0 && guard < playerCount) {
      const legal = getLegalPlays(state, state.turnSeat);
      if (!legal[0]) break;
      state = applyPlayCard(state, state.turnSeat, legal[0].id);
      guard += 1;
    }
  } else if (state.phase === 'playing' && state.turnSeat === 0) {
    // Otherwise play seat 0's first legal card so bots play through trick-over automatically.
    const firstCard = state.hands[0][0];
    if (firstCard) {
      state = applyPlayCard(state, 0, firstCard.id);
    }
  }

  const snapshot: ActiveMatchSnapshot = {
    version: ACTIVE_MATCH_SCHEMA_VERSION,
    matchId: `e2e_trick1_${playerCount}p_h${handNumber}_${coachMode}`,
    mode: 'solo-bots',
    localSeats: [0],
    viewerSeat: 0,
    state,
    handReviewEntries: [],
    lastMoveReview: null,
    suspectsState: { handNumber, byViewer: {} },
    ratingChange: null,
    savedAt: Date.now(),
  };
  expect(isValidActiveMatchSnapshot(snapshot)).toBe(true);

  const settingsSeed = {
    settingsVersion: 2,
    rules,
    players: basePlayers,
    coachMode,
    showTips: coachMode === 'coach',
    autoAdvanceTricks: true,
    animationSpeed: 'fast',
    disabledRuleReminders: ['leaster', 'doubler', 'crack', 'recrack', 'going-alone', 'call-ten', 'unknown'],
    showLeasterRules: false,
    showBotBanter: false,
  };

  if (!page.url().startsWith('http')) {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
  }
  await page.evaluate(
    ({ matchKey, matchValue, settingsValue }) => {
      localStorage.setItem(matchKey, matchValue);
      localStorage.setItem('sheepshead_club_settings_v1', settingsValue);
    },
    {
      matchKey: 'sheepshead_club_active_match_v1',
      matchValue: JSON.stringify(snapshot),
      settingsValue: JSON.stringify(settingsSeed),
    },
  );
  await page.goto('/play?mode=solo-bots&resume=1');
  await expect(page.getByTestId('play-felt-oval')).toBeVisible();
}

async function assertFeltOvalZeroShiftDuringTrickPlay(page: Page) {
  const felt = page.getByTestId('play-felt-oval');
  await expect(felt).toBeVisible();

  // Wait until trick play starts (TRICK 1/Y appears inside the felt oval)
  await expect
    .poll(async () => ((await felt.textContent()) || '').toUpperCase(), {
      timeout: 20_000,
      intervals: [100],
      message: 'Expected active hand to enter trick play (TRICK 1/)',
    })
    .toMatch(/TRICK\s+1\//);

  // Measure baseline immediately once trick play is active
  const baseline = await felt.boundingBox();
  expect(baseline, 'feltOval baseline boundingBox should exist').not.toBeNull();

  // Poll across trick cards 1 -> N and into trick-over / trick 2
  const samples = 14;
  for (let i = 0; i < samples; i++) {
    await page.waitForTimeout(180);
    const current = await felt.boundingBox();
    if (!current) continue;
    const dy = Math.abs(current.y - baseline!.y);
    const dh = Math.abs(current.height - baseline!.height);
    expect(
      dy,
      `feltOval vertical shift detected during trick play (sample ${i}): dy=${dy.toFixed(1)}px (baseline y=${baseline!.y.toFixed(1)}, current y=${current.y.toFixed(1)})`,
    ).toBeLessThanOrEqual(1);
    expect(
      dh,
      `feltOval height delta detected during trick play (sample ${i}): dh=${dh.toFixed(1)}px (baseline h=${baseline!.height.toFixed(1)}, current h=${current.height.toFixed(1)})`,
    ).toBeLessThanOrEqual(1);
  }
}

async function setQuickModeBeforePlay(
  page: Page,
  options: { playerCount?: 3 | 5; coachMode?: 'coach' | 'hints' | 'challenge' },
) {
  await page.goto('/');
  // Let initial AsyncStorage/GameSettingsContext hydration settle so clicks aren't overwritten.
  await page.waitForTimeout(150);

  if (options.playerCount) {
    const seatsBtn = page.getByRole('button', { name: /Table size:/i });
    const wanted = `${options.playerCount}-Player`;
    await expect(async () => {
      const txt = (await seatsBtn.textContent()) || '';
      if (!txt.includes(wanted)) {
        await seatsBtn.click();
      }
      await expect(seatsBtn).toContainText(wanted, { timeout: 400 });
    }).toPass({ timeout: 8_000, intervals: [150, 250, 400] });
  }
  if (options.coachMode) {
    const targetLabel =
      options.coachMode === 'coach'
        ? 'Coach ON'
        : options.coachMode === 'hints'
          ? 'Hints Only'
          : 'Challenge';
    const assistBtn = page.getByRole('button', { name: /Coach assist mode:/i });
    await expect(async () => {
      const txt = (await assistBtn.textContent()) || '';
      if (!txt.includes(targetLabel)) {
        await assistBtn.click();
      }
      await expect(assistBtn).toContainText(targetLabel, { timeout: 400 });
    }).toPass({ timeout: 8_000, intervals: [150, 250, 400] });
  }
}

test.describe('Visual & layout verification matrix', () => {
  test('desktop 1280x800: in-felt status bar, no top bar, classic default, no overflow, zero feltOval shift @smoke', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await expect(page.getByRole('button', { name: /Card deck style:/i })).toContainText('Classic');

    await seedActiveTrickOneMatch(page, { handNumber: 6, playerCount: 5, coachMode: 'coach' });
    await expect(page.getByTestId('play-top-bar')).toHaveCount(0);
    await expect(page.getByTestId('play-table-info')).toBeVisible();
    await expect(page.getByTestId('play-contract-badge')).toBeVisible();
    await expect(page.getByTestId('play-hand-round')).toContainText('Hand #6');
    await expect(page.getByTestId('play-hand-round')).toContainText('1× Around');
    await expect(page.getByTestId('play-menu-btn')).toBeVisible();

    await page.getByTestId('play-menu-btn').click();
    await expect(page.getByText('TABLE OPTIONS')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Coach Assist:/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Card Sound Effects:/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Auto-Play:/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Quick Rules/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Coach Academy/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Full Settings/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Leave or pause match' })).toBeVisible();
    await page.getByRole('button', { name: 'Close menu' }).click();

    await assertNoHorizontalOverflow(page);
    await assertHandNotBottomClipped(page);
    await assertFeltOvalZeroShiftDuringTrickPlay(page);
  });

  test('phone 384x735 (Coach ON): mobile menu, no top bar, no overflow, no hand clip, zero feltOval shift', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 384, height: 735 });
    await seedActiveTrickOneMatch(page, { handNumber: 6, playerCount: 5, coachMode: 'coach' });
    await expect(page.getByTestId('play-top-bar')).toHaveCount(0);
    await expect(page.getByTestId('play-table-info')).toBeVisible();
    await expect(page.getByTestId('play-hand-round')).toContainText('1× Around');
    await assertNoHorizontalOverflow(page);
    await assertHandNotBottomClipped(page);

    await page.getByRole('button', { name: /Open table menu/i }).click();
    await expect(page.getByText('TABLE OPTIONS')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Coach Assist:/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Card Sound Effects:/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Auto-Play:/i })).toHaveCount(0);
    await page.getByRole('button', { name: 'Close menu' }).click();

    await assertFeltOvalZeroShiftDuringTrickPlay(page);
  });

  test('phone 384x735 (Coach OFF / Solo): no overflow, no hand clip, coach hidden', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 384, height: 735 });
    await setQuickModeBeforePlay(page, { coachMode: 'challenge' });

    await page.goto('/play?mode=solo-bots');
    await expect(page.getByTestId('play-felt-oval')).toBeVisible();
    await expect(page.getByTestId('play-coach-slot')).toHaveCount(0);
    await assertNoHorizontalOverflow(page);
    await assertHandNotBottomClipped(page);
  });

  test('standard/tall phones 384x780 & 412x846 (5P + 3P): jumbo default, no overflow, no hand clip', async ({
    page,
  }) => {
    for (const vp of [
      { width: 384, height: 780 },
      { width: 412, height: 846 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto('/');
      await expect(page.getByRole('button', { name: /Card deck style:/i })).toContainText('Jumbo');

      await setQuickModeBeforePlay(page, { playerCount: 5 });
      await page.goto('/play?mode=solo-bots&fresh=1&nonce=p5');
      await assertNoHorizontalOverflow(page);
      await assertHandNotBottomClipped(page);

      await setQuickModeBeforePlay(page, { playerCount: 3 });
      await page.goto('/play?mode=solo-bots&fresh=1&nonce=p3');
      await assertNoHorizontalOverflow(page);
      await assertHandNotBottomClipped(page);
    }
  });

  test('small phone 360x640: no overflow and no bottom hand clipping', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto('/play?mode=solo-bots');
    await assertNoHorizontalOverflow(page);
    await assertHandNotBottomClipped(page);
  });

  test('mobile 384x735 and 360x640: hand result modal fits on one screen without scrolling', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    for (const vp of [
      { width: 384, height: 735 },
      { width: 360, height: 640 },
    ]) {
      await page.setViewportSize(vp);
      await seedHandResultModal(page, 'worst-case');

      const modal = page.getByTestId('hand-result-modal');
      await expect(modal).toBeVisible({ timeout: 15_000 });

      const modalBox = await modal.boundingBox();
      expect(modalBox, 'hand-result-modal boundingBox should exist').not.toBeNull();
      const innerHeight = await page.evaluate(() => window.innerHeight);
      expect(modalBox!.y).toBeGreaterThanOrEqual(-1);
      expect(
        modalBox!.y + modalBox!.height,
        `Modal bottom exceeds viewport at ${vp.width}x${vp.height}: ${Math.round(modalBox!.y + modalBox!.height)} > ${innerHeight}`,
      ).toBeLessThanOrEqual(innerHeight + 2);

      const footer = page.getByTestId('hand-result-footer');
      await expect(footer).toBeVisible();
      const footerBox = await footer.boundingBox();
      expect(footerBox, 'hand-result-footer boundingBox should exist').not.toBeNull();
      expect(footerBox!.y + footerBox!.height).toBeLessThanOrEqual(innerHeight + 2);

      const nextHandBtn = footer.getByRole('button', { name: /Deal Next Hand|Deal Doubler Hand/i });
      await expect(nextHandBtn).toBeVisible();
      const nextHandBox = await nextHandBtn.boundingBox();
      expect(nextHandBox).not.toBeNull();
      expect(nextHandBox!.y + nextHandBox!.height).toBeLessThanOrEqual(innerHeight + 2);

      const leaveBtn = footer.getByRole('button', { name: /Leave Table/i });
      await expect(leaveBtn).toBeVisible();
      const leaveBox = await leaveBtn.boundingBox();
      expect(leaveBox).not.toBeNull();
      expect(leaveBox!.y + leaveBox!.height).toBeLessThanOrEqual(innerHeight + 2);

      const scrollMetrics = await page.getByTestId('hand-result-scroll').evaluate((el) => ({
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
      }));
      expect(
        scrollMetrics.scrollHeight,
        `hand-result-scroll required scrolling at ${vp.width}x${vp.height}: scrollHeight=${scrollMetrics.scrollHeight} > clientHeight=${scrollMetrics.clientHeight}`,
      ).toBeLessThanOrEqual(scrollMetrics.clientHeight + 2);

      await nextHandBtn.click();
      await expect(modal).toHaveCount(0);
    }
  });

  test('playing area is locked against vertical drag and overflow on S23 Ultra, small phones, and 1280x700 desktop', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const assertArenaLockedAndNoDragShift = async (label: string) => {
      const arena = page.getByTestId('play-arena');
      const felt = page.getByTestId('play-felt-oval');
      const hand = page.getByTestId('play-hand-fan');
      await expect(arena).toBeVisible();
      await expect(felt).toBeVisible();
      await expect(hand).toBeVisible();

      const metrics = await arena.evaluate((el) => {
        const cs = getComputedStyle(el);
        return {
          overflowY: cs.overflowY,
          touchAction: cs.touchAction,
          overscrollY: cs.overscrollBehaviorY,
          scrollHeight: el.scrollHeight,
          clientHeight: el.clientHeight,
          docScrollHeight: document.documentElement.scrollHeight,
          innerHeight: window.innerHeight,
        };
      });
      expect(metrics.overflowY, `${label}: arena overflowY`).toBe('hidden');
      expect(metrics.touchAction, `${label}: arena touchAction`).toBe('none');
      expect(metrics.overscrollY, `${label}: arena overscrollBehaviorY`).toBe('none');
      expect(
        metrics.scrollHeight,
        `${label}: arena scrollHeight=${metrics.scrollHeight} > clientHeight=${metrics.clientHeight}`,
      ).toBeLessThanOrEqual(metrics.clientHeight + 1);
      expect(
        metrics.docScrollHeight,
        `${label}: doc scrollHeight=${metrics.docScrollHeight} > innerHeight=${metrics.innerHeight}`,
      ).toBeLessThanOrEqual(metrics.innerHeight + 1);

      const readUiStateKey = () =>
        page.evaluate(() => {
          const contractText = (
            document.querySelector('[data-testid="play-contract-badge"]')?.textContent || ''
          ).trim();
          const coachEl = document.querySelector('[data-testid="play-coach-slot"]');
          const coachHeight = coachEl ? Math.round(coachEl.getBoundingClientRect().height) : 0;
          const buttons = Array.from(document.querySelectorAll('[data-testid="play-arena"] button'))
            .filter((btn) => {
              const label = btn.getAttribute('aria-label') || '';
              return !label.includes('says:') && !label.includes('partner suspect');
            })
            .map((btn) => (btn.textContent || '').trim())
            .join('|');
          return `${contractText}::${buttons}::${coachHeight}`;
        });

      await expect
        .poll(
          async () => {
            const reminderBtn = page.getByRole('button', { name: /Got It — Play Hand/i });
            if (await reminderBtn.isVisible().catch(() => false)) {
              await reminderBtn.click();
            }
            return page.evaluate(() => {
              const human =
                document.querySelector('[data-testid="play-human-zone"]')?.textContent || '';
              return /YOUR TURN|BURY 2/i.test(human);
            });
          },
          {
            timeout: 20_000,
            intervals: [100],
            message: `${label}: expected human turn to pause bot timers`,
          },
        )
        .toBe(true);

      let verifiedDrag = false;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const stateKeyBefore = await readUiStateKey();
        const feltBefore = await felt.boundingBox();
        const handBefore = await hand.boundingBox();
        expect(feltBefore && handBefore).toBeTruthy();

        const cx = feltBefore!.x + feltBefore!.width / 2;
        const cy = feltBefore!.y + feltBefore!.height / 2;
        await page.mouse.move(cx, cy);
        await page.mouse.down();
        await page.mouse.move(cx, cy - 80, { steps: 6 });
        await page.mouse.move(cx, cy + 80, { steps: 8 });
        await page.mouse.up();
        await page.waitForTimeout(80);

        const feltAfter = await felt.boundingBox();
        const handAfter = await hand.boundingBox();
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
        expect(Math.abs(feltAfter!.y - feltBefore!.y), `${label}: felt shifted on drag`).toBeLessThanOrEqual(0.5);
        expect(Math.abs(handAfter!.y - handBefore!.y), `${label}: hand shifted on drag`).toBeLessThanOrEqual(0.5);
        verifiedDrag = true;
        break;
      }
      expect(verifiedDrag, `${label}: completed drag check in a stable UI state`).toBe(true);

      await assertHandNotBottomClipped(page);
    };

    const matrix: { playerCount: 5 | 3; coachMode: 'coach' | 'challenge'; width: number; height: number }[] = [
      { playerCount: 5, coachMode: 'coach', width: 384, height: 720 },
      { playerCount: 5, coachMode: 'coach', width: 412, height: 720 },
      { playerCount: 5, coachMode: 'coach', width: 384, height: 735 },
      { playerCount: 5, coachMode: 'coach', width: 412, height: 735 },
      { playerCount: 5, coachMode: 'coach', width: 360, height: 640 },
      { playerCount: 5, coachMode: 'coach', width: 1280, height: 700 },
      { playerCount: 5, coachMode: 'challenge', width: 384, height: 720 },
      { playerCount: 3, coachMode: 'coach', width: 412, height: 735 },
      { playerCount: 3, coachMode: 'challenge', width: 360, height: 640 },
    ];

    for (const cfg of matrix) {
      await page.setViewportSize({ width: cfg.width, height: cfg.height });
      await setQuickModeBeforePlay(page, {
        playerCount: cfg.playerCount,
        coachMode: cfg.coachMode,
      });
      await page.goto(
        `/play?mode=solo-bots&fresh=1&nonce=lock-${cfg.playerCount}-${cfg.coachMode}-${cfg.width}x${cfg.height}`,
      );
      await expect(page.getByTestId('play-felt-oval')).toBeVisible();
      await assertArenaLockedAndNoDragShift(
        `${cfg.playerCount}P ${cfg.coachMode} ${cfg.width}x${cfg.height} (initial)`,
      );

      await seedActiveTrickOneMatch(page, {
        handNumber: 1,
        playerCount: cfg.playerCount,
        coachMode: cfg.coachMode,
        pauseOnHumanTurn: true,
      });
      await expect
        .poll(
          async () => ((await page.getByTestId('play-felt-oval').textContent()) || '').toUpperCase(),
          { timeout: 20_000, intervals: [100] },
        )
        .toMatch(/TRICK\s+1\//);
      await assertArenaLockedAndNoDragShift(
        `${cfg.playerCount}P ${cfg.coachMode} ${cfg.width}x${cfg.height} (trick)`,
      );
    }
  });

  test('worst-case hand result modal (review + rating + promotion + 4 reasons + bury) fits with zero scrolling', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const viewports = [
      { width: 412, height: 846 },
      { width: 384, height: 735 },
      { width: 384, height: 680 },
      { width: 360, height: 640 },
      { width: 360, height: 580 },
      { width: 320, height: 568 },
      { width: 1280, height: 700 },
      { width: 1280, height: 800 },
    ];

    for (const scenario of ['worst-case', 'leaster'] as const) {
      await seedHandResultModal(page, scenario);

      for (const vp of viewports) {
        await page.setViewportSize(vp);
        await page.waitForTimeout(120);

        const label = `${scenario} ${vp.width}x${vp.height}`;
        const modal = page.getByTestId('hand-result-modal');
        const footer = page.getByTestId('hand-result-footer');
        const scroll = page.getByTestId('hand-result-scroll');

        await expect(modal, `${label}: modal visible`).toBeVisible();
        await expect(footer, `${label}: footer visible`).toBeVisible();

        const modalBox = await modal.boundingBox();
        const footerBox = await footer.boundingBox();
        expect(modalBox && footerBox, `${label}: bounding boxes exist`).toBeTruthy();
        expect(modalBox!.y, `${label}: modal top >= 0`).toBeGreaterThanOrEqual(-1);
        expect(
          modalBox!.y + modalBox!.height,
          `${label}: modal bottom=${Math.round(modalBox!.y + modalBox!.height)} > innerHeight=${vp.height}`,
        ).toBeLessThanOrEqual(vp.height + 2);
        expect(
          footerBox!.y + footerBox!.height,
          `${label}: footer bottom=${Math.round(footerBox!.y + footerBox!.height)} > innerHeight=${vp.height}`,
        ).toBeLessThanOrEqual(vp.height + 2);

        const scrollMetrics = await scroll.evaluate((el) => ({
          scrollHeight: el.scrollHeight,
          clientHeight: el.clientHeight,
          overflowY: getComputedStyle(el).overflowY,
          scrollTop: el.scrollTop,
          windowScrollY: window.scrollY,
        }));
        expect(
          scrollMetrics.scrollHeight,
          `${label}: scrollHeight=${scrollMetrics.scrollHeight} > clientHeight=${scrollMetrics.clientHeight}`,
        ).toBeLessThanOrEqual(scrollMetrics.clientHeight + 1);
        expect(scrollMetrics.overflowY, `${label}: Summary overflowY`).toBe('hidden');
        expect(scrollMetrics.windowScrollY, `${label}: window.scrollY`).toBe(0);

        // Verify pointer drag inside scroll container does not scroll
        const scrollBox = await scroll.boundingBox();
        if (scrollBox && scrollBox.height > 40) {
          const cx = scrollBox.x + scrollBox.width / 2;
          const cy = scrollBox.y + scrollBox.height / 2;
          await page.mouse.move(cx, cy);
          await page.mouse.down();
          await page.mouse.move(cx, cy - 80, { steps: 5 });
          await page.mouse.move(cx, cy + 80, { steps: 5 });
          await page.mouse.up();
          await page.waitForTimeout(50);
          const afterDrag = await scroll.evaluate((el) => ({
            scrollTop: el.scrollTop,
            windowScrollY: window.scrollY,
          }));
          expect(afterDrag.scrollTop, `${label}: scrollTop after drag`).toBe(0);
          expect(afterDrag.windowScrollY, `${label}: window.scrollY after drag`).toBe(0);
        }

        // Verify all visible interactive controls inside the modal meet WCAG 2.5.8 >= 24x24px
        const tinyControls = await modal.evaluate((el) => {
          const bad: string[] = [];
          for (const btn of Array.from(
            el.querySelectorAll('button, [role="button"], [role="tab"]'),
          )) {
            const rect = btn.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0) continue;
            if (rect.width < 23.5 || rect.height < 23.5) {
              bad.push(
                `${btn.getAttribute('aria-label') || btn.textContent?.trim().slice(0, 24)} (${Math.round(rect.width)}x${Math.round(rect.height)})`,
              );
            }
          }
          return bad;
        });
        expect(tinyControls, `${label}: targets smaller than 24x24px`).toEqual([]);
      }
    }

    // Verify Coach Review tab unlocks scrolling and switching back to Summary re-locks it
    await page.setViewportSize({ width: 384, height: 680 });
    await page.waitForTimeout(100);
    const reviewTab = page.getByRole('tab', { name: /Coach Review/i });
    await reviewTab.click();
    await expect
      .poll(
        async () =>
          page.getByTestId('hand-result-scroll').evaluate((el) => getComputedStyle(el).overflowY),
        { timeout: 3_000 },
      )
      .toBe('auto');

    // Inspect a trick if available, then go back to Summary
    const inspectBtn = page.getByRole('button', { name: /Inspect Trick/i }).first();
    if (await inspectBtn.isVisible().catch(() => false)) {
      await inspectBtn.click();
      await page.waitForTimeout(100);
    }

    await page.getByRole('tab', { name: /^Summary$/i }).click();
    await expect
      .poll(
        async () =>
          page.getByTestId('hand-result-scroll').evaluate((el) => ({
            overflowY: getComputedStyle(el).overflowY,
            scrollHeight: el.scrollHeight,
            clientHeight: el.clientHeight,
          })),
        { timeout: 3_000 },
      )
      .toEqual(
        expect.objectContaining({
          overflowY: 'hidden',
        }),
      );

    // Verify accessibility overflow fallback: tiny landscape unlocks scrolling instead of clipping
    await page.setViewportSize({ width: 640, height: 340 });
    await expect
      .poll(
        async () =>
          page.getByTestId('hand-result-scroll').evaluate((el) => getComputedStyle(el).overflowY),
        { timeout: 3_000 },
      )
      .toBe('auto');

    // Verify Firefox Mobile font inflation (~125% non-compounding) automatically steps down density to stay scroll-free
    await page.setViewportSize({ width: 384, height: 735 });
    await page.evaluate(() => {
      const modal = document.querySelector('[data-testid="hand-result-modal"]');
      if (!modal) return;
      for (const el of Array.from(modal.querySelectorAll<HTMLElement>('*'))) {
        if (el.children.length > 0 && !Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent?.trim())) {
          continue;
        }
        const cs = getComputedStyle(el);
        const fs = parseFloat(cs.fontSize);
        const lh = parseFloat(cs.lineHeight);
        if (Number.isFinite(fs) && fs > 0) {
          el.style.fontSize = `${Math.round(fs * 1.25)}px`;
        }
        if (Number.isFinite(lh) && lh > 0) {
          el.style.lineHeight = `${Math.round(lh * 1.25)}px`;
        }
      }
    });
    await page.waitForTimeout(300);
    const inflated = await page.getByTestId('hand-result-scroll').evaluate((el) => ({
      overflowY: getComputedStyle(el).overflowY,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    }));
    expect(inflated.scrollHeight).toBeLessThanOrEqual(inflated.clientHeight + 1);
    expect(inflated.overflowY).toBe('hidden');
  });

  test('partner call displays all 4 options simultaneously with condensed felt area', async ({ page }) => {
    const viewports = [
      { width: 384, height: 735, maxFeltHeight: 190 },
      { width: 360, height: 640, maxFeltHeight: 205 },
      { width: 1280, height: 800, maxFeltHeight: 235 },
    ];

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await seedPartnerCallScreen(page);

      const grid = page.getByTestId('table-call-options-grid');
      await expect(grid).toBeVisible();

      const buttons = grid.getByRole('button');
      await expect(buttons).toHaveCount(4);

      const gridBox = await grid.boundingBox();
      expect(gridBox, `grid box missing at ${vp.width}x${vp.height}`).not.toBeNull();
      expect(gridBox!.x).toBeGreaterThanOrEqual(-1);
      expect(gridBox!.x + gridBox!.width).toBeLessThanOrEqual(vp.width + 1);

      for (let i = 0; i < 4; i++) {
        const btn = buttons.nth(i);
        await expect(btn).toBeVisible();
        const box = await btn.boundingBox();
        expect(box, `button ${i} box missing at ${vp.width}x${vp.height}`).not.toBeNull();
        expect(
          box!.x,
          `button ${i} clipped left at ${vp.width}x${vp.height}: x=${box!.x}`,
        ).toBeGreaterThanOrEqual(-1);
        expect(
          box!.x + box!.width,
          `button ${i} clipped right at ${vp.width}x${vp.height}: right=${box!.x + box!.width} > ${vp.width}`,
        ).toBeLessThanOrEqual(vp.width + 1);
      }

      const feltBox = await page.getByTestId('play-felt-oval').boundingBox();
      expect(feltBox, `felt box missing at ${vp.width}x${vp.height}`).not.toBeNull();
      expect(
        feltBox!.height,
        `felt area should be condensed at ${vp.width}x${vp.height}: height=${feltBox!.height} > ${vp.maxFeltHeight}`,
      ).toBeLessThanOrEqual(vp.maxFeltHeight);

      await assertNoHorizontalOverflow(page);
      await assertHandNotBottomClipped(page);
    }
  });

  test('intermediate tablet/window widths (600-819px): large proportional cards, no overflow, zero feltOval shift', async ({
    page,
  }) => {
    const viewports: {
      width: number;
      height: number;
      coachMode: 'coach' | 'challenge';
      minCardW?: number;
      checkZeroShift?: boolean;
    }[] = [
      { width: 600, height: 900, coachMode: 'challenge' },
      { width: 680, height: 900, coachMode: 'challenge', minCardW: 98, checkZeroShift: true },
      { width: 720, height: 750, coachMode: 'coach', checkZeroShift: true },
      { width: 800, height: 700, coachMode: 'coach' },
    ];

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await setQuickModeBeforePlay(page, { playerCount: 5, coachMode: vp.coachMode });
      await page.goto(
        `/play?mode=solo-bots&fresh=1&nonce=mid-${vp.width}x${vp.height}-${vp.coachMode}`,
      );
      await expect(page.getByTestId('play-felt-oval')).toBeVisible();
      await assertNoHorizontalOverflow(page);
      await assertHandNotBottomClipped(page);

      const arenaMetrics = await page.getByTestId('play-arena').evaluate((el) => ({
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
      }));
      expect(
        arenaMetrics.scrollHeight,
        `play-arena overflow at ${vp.width}x${vp.height} (${vp.coachMode})`,
      ).toBeLessThanOrEqual(arenaMetrics.clientHeight + 1);

      if (vp.minCardW) {
        const handSvgWidth = await page
          .getByTestId('play-hand-fan')
          .locator('svg')
          .first()
          .evaluate((el) => el.getBoundingClientRect().width);
        expect(
          handSvgWidth,
          `Hand card too small at ${vp.width}x${vp.height}: ${handSvgWidth}px < ${vp.minCardW}px`,
        ).toBeGreaterThanOrEqual(vp.minCardW);
      }

      if (vp.checkZeroShift) {
        await seedActiveTrickOneMatch(page, {
          handNumber: 1,
          playerCount: 5,
          coachMode: vp.coachMode,
        });

        if (vp.minCardW) {
          await expect
            .poll(
              () =>
                page.getByTestId('play-felt-oval').evaluate((felt) => {
                  const svgs = Array.from(felt.querySelectorAll('svg')).filter(
                    (el) => !el.closest('[data-testid="play-table-info"]'),
                  );
                  return svgs.reduce((max, el) => Math.max(max, el.getBoundingClientRect().width), 0);
                }),
              {
                timeout: 10_000,
                intervals: [100],
                message: `Trick card too small at ${vp.width}x${vp.height} (expected >= ${vp.minCardW}px)`,
              },
            )
            .toBeGreaterThanOrEqual(vp.minCardW);
        }

        await assertFeltOvalZeroShiftDuringTrickPlay(page);
      }
    }
  });

  test('mobile Leaster: no opponent name or action ticker truncation', async ({ page }) => {
    const basePlayers = createDefaultPlayers(5);
    const botSeats: [number, string][] = [
      [1, 'otto'],
      [2, 'karl'],
      [3, 'heidi'],
      [4, 'loren'],
    ];
    const players = basePlayers.map((p, idx) => {
      const entry = botSeats.find(([seat]) => seat === idx);
      if (entry) {
        const bot = getBotById(entry[1]);
        if (!bot) throw new Error(`Missing bot ${entry[1]}`);
        return createPlayerFromBot(idx, bot);
      }
      return { ...p, name: 'You', isHuman: true };
    });
    const rules = {
      ...DEFAULT_HOUSE_RULES,
      playerCount: 5 as const,
      allPassRule: 'leasters' as const,
    };
    let state = startNewHand({
      handNumber: 10,
      dealerSeat: 4,
      players,
      rules,
      scores: [7, -3, 14, -6, -12],
      rng: createSeededRng(20261228),
    });
    // Pass around the table to trigger the Leaster rule and long action log message
    for (let i = 0; i < 5; i++) {
      state = applyPickDecision(state, state.turnSeat, false);
    }
    expect(state.isLeaster).toBe(true);
    expect(state.turnSeat).toBe(0);

    const snapshot: ActiveMatchSnapshot = {
      version: ACTIVE_MATCH_SCHEMA_VERSION,
      matchId: 'e2e_mobile_leaster_truncation_1',
      mode: 'solo-bots',
      localSeats: [0],
      viewerSeat: 0,
      state,
      handReviewEntries: [],
      lastMoveReview: null,
      suspectsState: { handNumber: 10, byViewer: {} },
      ratingChange: null,
      savedAt: Date.now(),
    };
    expect(isValidActiveMatchSnapshot(snapshot)).toBe(true);

    const settingsSeed = {
      settingsVersion: 2,
      rules,
      players,
      themeMode: 'dark',
      showTips: false,
      disabledRuleReminders: ['leaster'],
      showLeasterRules: false,
      showBotBanter: false,
    };

    await page.addInitScript(
      ({ matchKey, matchValue, settingsValue }) => {
        localStorage.setItem(matchKey, matchValue);
        localStorage.setItem('sheepshead_club_settings_v1', settingsValue);
      },
      {
        matchKey: 'sheepshead_club_active_match_v1',
        matchValue: JSON.stringify(snapshot),
        settingsValue: JSON.stringify(settingsSeed),
      },
    );

    for (const vp of [
      { width: 360, height: 640 },
      { width: 384, height: 735 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto('/play?mode=solo-bots&resume=1');

      await expect(page.getByTestId('play-felt-oval')).toBeVisible();
      await assertNoHorizontalOverflow(page);
      await assertHandNotBottomClipped(page);

      // Every opponent name must render completely untruncated
      const expectedNames: [number, string][] = [
        [1, 'Otto'],
        [2, 'Karl'],
        [3, 'Heidi'],
        [4, 'Loren'],
      ];
      for (const [seat, name] of expectedNames) {
        const nameEl = page.getByTestId(`opponent-name-${seat}`);
        await expect(nameEl).toBeVisible();
        await expect(nameEl).toHaveText(name);
        const metrics = await nameEl.evaluate((el) => ({
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
        }));
        expect(
          metrics.scrollWidth,
          `Opponent name "${name}" truncated at ${vp.width}x${vp.height}: scrollWidth=${metrics.scrollWidth} > clientWidth=${metrics.clientWidth}`,
        ).toBeLessThanOrEqual(metrics.clientWidth + 1);
      }

      // The full Leaster action ticker must wrap cleanly with no horizontal or vertical clipping
      const ticker = page.getByTestId('play-action-ticker');
      await expect(ticker).toBeVisible();
      await expect(ticker).toContainText('last trick winner.');
      const tickerBox = await ticker.boundingBox();
      expect(tickerBox).not.toBeNull();
      expect(tickerBox!.x).toBeGreaterThanOrEqual(0);
      expect(tickerBox!.x + tickerBox!.width).toBeLessThanOrEqual(vp.width + 1);

      const tickerText = ticker.locator('div, span').first();
      const tickerMetrics = await ticker.evaluate((el) => {
        const textNode = el.firstElementChild as HTMLElement | null;
        return {
          containerScrollW: el.scrollWidth,
          containerClientW: el.clientWidth,
          containerScrollH: el.scrollHeight,
          containerClientH: el.clientHeight,
          textScrollW: textNode?.scrollWidth ?? 0,
          textClientW: textNode?.clientWidth ?? 0,
          textScrollH: textNode?.scrollHeight ?? 0,
          textClientH: textNode?.clientHeight ?? 0,
        };
      });
      expect(tickerText).toBeTruthy();
      expect(tickerMetrics.containerScrollW).toBeLessThanOrEqual(
        tickerMetrics.containerClientW + 1,
      );
      expect(tickerMetrics.containerScrollH).toBeLessThanOrEqual(
        tickerMetrics.containerClientH + 1,
      );
      expect(tickerMetrics.textScrollW).toBeLessThanOrEqual(
        tickerMetrics.textClientW + 1,
      );
      expect(tickerMetrics.textScrollH).toBeLessThanOrEqual(
        tickerMetrics.textClientH + 1,
      );
    }
  });

  test('renders untruncated trick points when dealer cracks and shows acting order indicators', async ({
    page,
  }) => {
    const players = [
      createDefaultPlayers(5, 'medium')[0],
      createPlayerFromBot(1, getBotById('otto')!),
      createPlayerFromBot(2, getBotById('karl')!),
      createPlayerFromBot(3, getBotById('heidi')!),
      createPlayerFromBot(4, getBotById('loren')!),
    ];
    const rules = {
      ...DEFAULT_HOUSE_RULES,
      playerCount: 5 as const,
      allowCracking: true,
      partnerRule: 'jack-of-diamonds' as const,
    };
    const hands = [
      ['J-hearts', '7-clubs', '8-spades', '7-spades', 'A-hearts', '10-hearts'],
      ['Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds', '10-diamonds', 'K-diamonds'],
      ['Q-hearts', 'Q-diamonds', 'J-spades', '9-diamonds', '8-diamonds', '7-diamonds'],
      ['A-spades', '9-spades', '9-hearts', '8-hearts', '7-hearts', 'A-clubs'],
      ['K-spades', '10-spades', '10-clubs', 'K-clubs', '9-clubs', '8-clubs'],
    ] as const;
    let state = startNewHand({
      handNumber: 2,
      dealerSeat: 2,
      players,
      rules,
      scores: [-3, -3, 3, -3, 6],
      customDeal: {
        hands: hands.map((h) => h.map(getCard)),
        blind: [getCard('J-diamonds'), getCard('K-hearts')],
      },
    });
    // Seat 3 leads picking (dealer=2) -> 3,4,0 pass, 1 picks
    state = applyPickDecision(state, 3, false);
    state = applyPickDecision(state, 4, false);
    state = applyPickDecision(state, 0, false);
    state = applyPickDecision(state, 1, true);
    state = applyBury(state, 1, ['J-diamonds', 'K-hearts']);
    if (state.phase === 'calling') {
      const opt = getCallableOptions(state.hands[1], state.rules, state.buried).find(
        (o) => o.type === 'call',
      )!;
      state = applyCallDecision(state, 1, opt);
    }
    expect(state.phase).toBe('cracking');
    // Seat 2 (dealer Karl) cracks
    state = applyCrackDecision(state, 2, true);
    // Picker accepts (does not recrack)
    state = applyCrackDecision(state, 1, false);
    expect(state.phase).toBe('playing');

    // Play real cards so hands and currentTrick.plays stay strictly unique, then set mid-hand trick totals
    state = applyPlayCard(state, 3, 'A-spades');
    state = applyPlayCard(state, 4, 'K-spades');
    state = {
      ...state,
      trickCounts: [0, 0, 2, 1, 0],
      trickPoints: [0, 0, 45, 15, 0],
    };

    const snapshot: ActiveMatchSnapshot = {
      version: ACTIVE_MATCH_SCHEMA_VERSION,
      matchId: 'e2e_dealer_crack_act_order_1',
      mode: 'solo-bots',
      localSeats: [0],
      viewerSeat: 0,
      state,
      handReviewEntries: [],
      lastMoveReview: null,
      suspectsState: { handNumber: 2, byViewer: {} },
      ratingChange: null,
      savedAt: Date.now(),
    };
    expect(isValidActiveMatchSnapshot(snapshot)).toBe(true);

    const settingsSeed = {
      settingsVersion: 2,
      rules,
      players,
      themeMode: 'dark',
      showTips: false,
      showBotBanter: false,
    };

    await page.addInitScript(
      ({ matchKey, matchValue, settingsValue }) => {
        localStorage.setItem(matchKey, matchValue);
        localStorage.setItem('sheepshead_club_settings_v1', settingsValue);
      },
      {
        matchKey: 'sheepshead_club_active_match_v1',
        matchValue: JSON.stringify(snapshot),
        settingsValue: JSON.stringify(settingsSeed),
      },
    );

    for (const vp of [
      { width: 360, height: 640 },
      { width: 384, height: 735 },
      { width: 1280, height: 800 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto('/play?mode=solo-bots&resume=1');
      await expect(page.getByTestId('play-felt-oval')).toBeVisible();
      await assertNoHorizontalOverflow(page);
      await assertHandNotBottomClipped(page);

      // Corner dealer button puck is visible and within viewport bounds
      const dealerBtn = page.getByTestId('dealer-button-2');
      await expect(dealerBtn).toBeVisible();
      const dealerBox = await dealerBtn.boundingBox();
      expect(dealerBox).not.toBeNull();
      expect(dealerBox!.x).toBeGreaterThanOrEqual(0);
      expect(dealerBox!.y).toBeGreaterThanOrEqual(0);
      expect(dealerBox!.x + dealerBox!.width).toBeLessThanOrEqual(vp.width + 1);

      // Subtle acting-order badges: leadSeat=3 -> 3=1, 4=2, 0=3, 1=4, 2=5
      const expectedOrders: [number, string][] = [
        [3, '1'],
        [4, '2'],
        [0, '3'],
        [1, '4'],
        [2, '5'],
      ];
      for (const [seat, text] of expectedOrders) {
        const orderEl = page.getByTestId(`act-order-${seat}`);
        await expect(orderEl).toBeVisible();
        await expect(orderEl).toHaveText(text);
      }

      if (vp.width < 600) {
        // Mobile crack banner occupies the full-width role banner slot
        const crackBanner = page.getByTestId('opponent-crack-banner-2');
        await expect(crackBanner).toBeVisible();
        await expect(crackBanner).toContainText('CRACK 2x');

        // Dealer+cracker trick points render completely untruncated
        const statsEl = page.getByTestId('opponent-stats-2');
        await expect(statsEl).toBeVisible();
        await expect(statsEl).toHaveText('2T·45p');
        const statsMetrics = await statsEl.evaluate((el) => ({
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
        }));
        expect(
          statsMetrics.scrollWidth,
          `Dealer+cracker stats truncated at ${vp.width}x${vp.height}: scrollWidth=${statsMetrics.scrollWidth} > clientWidth=${statsMetrics.clientWidth}`,
        ).toBeLessThanOrEqual(statsMetrics.clientWidth + 1);

        // Opponent names remain untruncated
        for (const [seat, name] of [
          [1, 'Otto'],
          [2, 'Karl'],
          [3, 'Heidi'],
          [4, 'Loren'],
        ] as [number, string][]) {
          const nameEl = page.getByTestId(`opponent-name-${seat}`);
          await expect(nameEl).toHaveText(name);
          const metrics = await nameEl.evaluate((el) => ({
            scrollWidth: el.scrollWidth,
            clientWidth: el.clientWidth,
          }));
          expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);
        }
      }
    }
  });

  test('cracking phase preserves dealer-relative picking order badges and shows prominent accessible callout', async ({
    page,
  }) => {
    const players = createDefaultPlayers(5, 'medium').map((p, seat) => ({
      ...p,
      name: ['You', 'Otto', 'Karl', 'Heidi', 'Loren'][seat],
      isHuman: seat === 0,
    }));
    const rules = {
      ...DEFAULT_HOUSE_RULES,
      playerCount: 5 as const,
      partnerRule: 'called-ace' as const,
      allowCracking: true,
    };
    const hands: CardId[][] = [
      ['Q-clubs', 'A-diamonds', '8-diamonds', '10-clubs', '7-clubs', 'A-hearts'],
      ['Q-hearts', 'J-spades', 'K-clubs', '9-clubs', '8-clubs', 'A-clubs'],
      ['Q-diamonds', 'J-diamonds', '10-hearts', 'K-hearts', '9-hearts', '8-hearts'],
      ['J-hearts', '10-diamonds', 'K-diamonds', 'A-spades', '10-spades', 'K-spades'],
      ['Q-spades', 'J-clubs', '9-diamonds', '7-diamonds', '9-spades', '8-spades'],
    ];
    let state = startNewHand({
      players,
      rules,
      dealerSeat: 2, // forehand=3 -> 3=1, 4=2, 0=3, 1=4, 2=5
      handNumber: 2,
      customDeal: {
        hands: hands.map((h) => h.map(getCard)),
        blind: (['7-hearts', '7-spades'] as CardId[]).map(getCard),
      },
    });
    // Seat 3 passes, seat 4 picks & buries & calls -> turn reaches viewer seat 0 during cracking
    state = applyPickDecision(state, 3, false);
    state = applyPickDecision(state, 4, true);
    state = applyBury(state, 4, ['7-hearts', '7-spades']);
    if (state.phase === 'calling') {
      const callOpt = getCallableOptions(state.hands[4], state.rules, state.buried).find(
        (o) => o.type === 'call',
      )!;
      state = applyCallDecision(state, 4, callOpt);
    }
    expect(state.phase).toBe('cracking');
    expect(state.turnSeat).toBe(0);

    const snapshot: ActiveMatchSnapshot = {
      version: ACTIVE_MATCH_SCHEMA_VERSION,
      matchId: 'e2e_cracking_picking_order_1',
      mode: 'solo-bots',
      localSeats: [0],
      viewerSeat: 0,
      state,
      handReviewEntries: [],
      lastMoveReview: null,
      suspectsState: { handNumber: 2, byViewer: {} },
      ratingChange: null,
      savedAt: Date.now(),
    };
    expect(isValidActiveMatchSnapshot(snapshot)).toBe(true);

    const settingsSeed = {
      settingsVersion: 2,
      rules,
      players,
      themeMode: 'dark',
      showTips: false,
      showBotBanter: false,
    };

    await page.addInitScript(
      ({ matchKey, matchValue, settingsValue }) => {
        localStorage.setItem(matchKey, matchValue);
        localStorage.setItem('sheepshead_club_settings_v1', settingsValue);
      },
      {
        matchKey: 'sheepshead_club_active_match_v1',
        matchValue: JSON.stringify(snapshot),
        settingsValue: JSON.stringify(settingsSeed),
      },
    );

    for (const vp of [
      { width: 360, height: 640 },
      { width: 384, height: 735 },
      { width: 1280, height: 800 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto('/play?mode=solo-bots&resume=1');
      await expect(page.getByTestId('play-felt-oval')).toBeVisible();
      await assertNoHorizontalOverflow(page);
      await assertHandNotBottomClipped(page);

      // Dealer-relative picking order badges: dealer=2 -> 3=1, 4=2, 0=3, 1=4, 2=5
      const expectedOrders: [number, string][] = [
        [3, '1'],
        [4, '2'],
        [0, '3'],
        [1, '4'],
        [2, '5'],
      ];
      for (const [seat, text] of expectedOrders) {
        const orderEl = page.getByTestId(`act-order-${seat}`);
        await expect(orderEl).toBeVisible();
        await expect(orderEl).toHaveText(text);
      }

      // Prominent accessible callout in center felt prompt
      const callout = page.getByTestId('cracking-order-callout');
      await expect(callout).toBeVisible();
      await expect(callout).toHaveAttribute('role', 'status');
      await expect(callout).toContainText('Your picking order: 3rd of 5');
      const ariaLabel = await callout.getAttribute('aria-label');
      expect(ariaLabel).toContain('Your picking order: 3rd of 5');
    }
  });

  test('picking phase displays dealer-relative turn order badges and prominent accessible callout', async ({
    page,
  }) => {
    const players = createDefaultPlayers(5, 'medium');
    const rules = {
      ...DEFAULT_HOUSE_RULES,
      playerCount: 5 as const,
      partnerRule: 'called-ace' as const,
      allowCracking: true,
    };
    const hands: CardId[][] = [
      ['Q-clubs', 'A-diamonds', '8-diamonds', '10-clubs', '7-clubs', 'A-hearts'],
      ['Q-hearts', 'J-spades', 'K-clubs', '9-clubs', '8-clubs', 'A-clubs'],
      ['Q-diamonds', 'J-diamonds', '10-hearts', 'K-hearts', '9-hearts', '8-hearts'],
      ['J-hearts', '10-diamonds', 'K-diamonds', 'A-spades', '10-spades', 'K-spades'],
      ['Q-spades', 'J-clubs', '9-diamonds', '7-diamonds', '9-spades', '8-spades'],
    ];
    let state = startNewHand({
      players,
      rules,
      dealerSeat: 2, // forehand=3 -> 3=1, 4=2, 0=3, 1=4, 2=5
      handNumber: 2,
      customDeal: {
        hands: hands.map((h) => h.map(getCard)),
        blind: (['7-hearts', '7-spades'] as CardId[]).map(getCard),
      },
    });
    // Seats 3 and 4 pass -> turn reaches viewer seat 0 during picking (3rd of 5)
    state = applyPickDecision(state, 3, false);
    state = applyPickDecision(state, 4, false);
    expect(state.phase).toBe('picking');
    expect(state.turnSeat).toBe(0);

    const snapshot: ActiveMatchSnapshot = {
      version: ACTIVE_MATCH_SCHEMA_VERSION,
      matchId: 'e2e_picking_order_1',
      mode: 'solo-bots',
      localSeats: [0],
      viewerSeat: 0,
      state,
      handReviewEntries: [],
      lastMoveReview: null,
      suspectsState: { handNumber: 2, byViewer: {} },
      ratingChange: null,
      savedAt: Date.now(),
    };
    expect(isValidActiveMatchSnapshot(snapshot)).toBe(true);

    const settingsSeed = {
      settingsVersion: 2,
      rules,
      players,
      themeMode: 'dark',
      showTips: false,
      showBotBanter: false,
    };

    await page.addInitScript(
      ({ matchKey, matchValue, settingsValue }) => {
        localStorage.setItem(matchKey, matchValue);
        localStorage.setItem('sheepshead_club_settings_v1', settingsValue);
      },
      {
        matchKey: 'sheepshead_club_active_match_v1',
        matchValue: JSON.stringify(snapshot),
        settingsValue: JSON.stringify(settingsSeed),
      },
    );

    for (const vp of [
      { width: 360, height: 640 },
      { width: 384, height: 735 },
      { width: 1280, height: 800 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto('/play?mode=solo-bots&resume=1');
      await expect(page.getByTestId('play-felt-oval')).toBeVisible();
      await assertNoHorizontalOverflow(page);
      await assertHandNotBottomClipped(page);

      // Dealer-relative picking order badges: dealer=2 -> 3=1, 4=2, 0=3, 1=4, 2=5
      const expectedOrders: [number, string][] = [
        [3, '1'],
        [4, '2'],
        [0, '3'],
        [1, '4'],
        [2, '5'],
      ];
      for (const [seat, text] of expectedOrders) {
        const orderEl = page.getByTestId(`act-order-${seat}`);
        await expect(orderEl).toBeVisible();
        await expect(orderEl).toHaveText(text);
      }

      // Prominent accessible callout in center felt prompt
      const callout = page.getByTestId('picking-order-callout');
      await expect(callout).toBeVisible();
      await expect(callout).toHaveAttribute('role', 'status');
      await expect(callout).toContainText('Your picking order: 3rd of 5');
      const ariaLabel = await callout.getAttribute('aria-label');
      expect(ariaLabel).toContain('Your picking order: 3rd of 5');
    }
  });

  test('Game Review and Trick Inspector never truncate suspicion pills or context lines', async ({
    page,
  }) => {
    const collectTruncationIssues = async (selector: string) => {
      return page.evaluate((rootSelector) => {
        const root = document.querySelector(rootSelector) as HTMLElement | null;
        if (!root) return [`Missing container: ${rootSelector}`];
        const problems: string[] = [];
        const modal = document.querySelector('[data-testid="hand-result-modal"]') as HTMLElement | null;
        if (modal) {
          const modalRect = modal.getBoundingClientRect();
          const rootRect = root.getBoundingClientRect();
          if (rootRect.right > modalRect.right + 1.5) {
            problems.push(`Root extends past modal right (${Math.round(rootRect.right)}>${Math.round(modalRect.right)})`);
          }
        }
        const elements = [root, ...Array.from(root.querySelectorAll('*'))] as HTMLElement[];
        for (const el of elements) {
          const style = window.getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden') continue;
          if (el.getAttribute('aria-hidden') === 'true') continue;
          // Skip horizontal ScrollView tracks (they intentionally scroll horizontally)
          if (style.overflowX === 'auto' || style.overflowX === 'scroll') continue;
          const text = (el.innerText || '').trim();
          if (!text) continue;
          if (style.webkitLineClamp && style.webkitLineClamp !== 'none') {
            problems.push(`Line clamp (${style.webkitLineClamp}) on: "${text.slice(0, 80)}"`);
          }
          const clipsX = style.overflowX === 'hidden' || style.overflowX === 'clip';
          const clipsY = style.overflowY === 'hidden' || style.overflowY === 'clip';
          if (clipsX && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1) {
            problems.push(`Clipped X (${el.scrollWidth}>${el.clientWidth}): "${text.slice(0, 80)}"`);
          }
          if (clipsY && el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 1) {
            problems.push(`Clipped Y (${el.scrollHeight}>${el.clientHeight}): "${text.slice(0, 80)}"`);
          }
          if (
            style.textOverflow === 'ellipsis' &&
            el.clientWidth > 0 &&
            el.scrollWidth > el.clientWidth + 1
          ) {
            problems.push(`Ellipsis overflow: "${text.slice(0, 80)}"`);
          }
        }
        return problems;
      }, selector);
    };

    await seedHandResultModal(page, 'review-suspicion');
    await page.getByRole('tab', { name: /Coach Review/i }).click();
    await expect(page.getByTestId('coach-review-panel')).toBeVisible();

    const reviewText = await page.getByTestId('coach-review-panel').innerText();
    expect(
      reviewText,
      'Fixture must render a real suspicion pill on Coach Review',
    ).toMatch(/High suspicion|Likely partner|Suspicious|Unlikely partner|Defender tell/);
    expect(
      reviewText,
      'Fixture must render a multi-player Before you context line on Coach Review',
    ).toMatch(/Before you:\s.*,/);

    const viewports = [
      { width: 320, height: 568 },
      { width: 360, height: 640 },
      { width: 384, height: 735 },
      { width: 1280, height: 800 },
    ];

    for (const vp of viewports) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(100);
      await assertNoHorizontalOverflow(page);
      const issues = await collectTruncationIssues('[data-testid="coach-review-panel"]');
      expect(
        issues,
        `Truncated text in Coach Review at ${vp.width}x${vp.height}: ${issues.join(' | ')}`,
      ).toEqual([]);
    }

    // Inspect Trick 1 (High suspicion tell), Trick 2, and Trick 3 (4-player prior context)
    const collectCardOcclusionIssues = async () => {
      return page.evaluate(() => {
        const problems: string[] = [];
        let orderTagCount = 0;
        let handTagCount = 0;
        const distinctHandTagLabels = new Set<string>();

        const horizOverlaps = (a: DOMRect, b: DOMRect) =>
          a.left < b.right - 0.5 && a.right > b.left + 0.5;

        const checkColumn = (col: HTMLElement, colLabel: string) => {
          const card = col.querySelector('[role="img"]') as HTMLElement | null;
          if (!card) {
            problems.push(`Missing [role="img"] card inside ${colLabel}`);
            return;
          }
          const cardRect = card.getBoundingClientRect();
          const children = Array.from(col.children) as HTMLElement[];
          const cardIdx = children.findIndex((child) => child === card || child.contains(card));
          if (cardIdx === -1) {
            problems.push(`Could not locate card index inside ${colLabel}`);
            return;
          }

          for (let i = 0; i < children.length; i += 1) {
            if (i === cardIdx) continue;
            const sibling = children[i];
            const isAbove = i < cardIdx;
            const targets = [
              sibling,
              ...Array.from(sibling.querySelectorAll('[data-testid], div, span')),
            ] as HTMLElement[];
            const seen = new Set<HTMLElement>();
            for (const target of targets) {
              if (seen.has(target)) continue;
              seen.add(target);
              const style = window.getComputedStyle(target);
              if (style.display === 'none' || style.visibility === 'hidden') continue;
              const testId = target.getAttribute('data-testid');
              const isTrackedTag =
                testId === 'review-trick-order-tag' ||
                testId === 'review-trick-timing-badge' ||
                testId === 'review-hand-tag';
              // Only measure leaf text/badge nodes (or tracked testID elements)
              const hasDirectText = Array.from(target.childNodes).some(
                (n) => n.nodeType === Node.TEXT_NODE && (n.textContent || '').trim().length > 0,
              );
              if (!isTrackedTag && !hasDirectText) continue;
              const text = (target.innerText || '').trim();
              if (!text) continue;
              const rect = target.getBoundingClientRect();
              if (rect.width <= 0 || rect.height <= 0) continue;

              if (testId === 'review-trick-order-tag') orderTagCount += 1;
              if (testId === 'review-hand-tag') {
                handTagCount += 1;
                distinctHandTagLabels.add(text);
              }

              if (!horizOverlaps(rect, cardRect)) continue;
              if (isAbove && rect.bottom > cardRect.top + 0.5) {
                problems.push(
                  `${colLabel} label "${text}" overlaps card top (${rect.bottom.toFixed(1)}>${cardRect.top.toFixed(1)})`,
                );
              }
              if (!isAbove && rect.top < cardRect.bottom - 0.5) {
                problems.push(
                  `${colLabel} label "${text}" overlaps card bottom (${rect.top.toFixed(1)}<${cardRect.bottom.toFixed(1)})`,
                );
              }
            }
          }
        };

        const trickCols = Array.from(
          document.querySelectorAll('[data-testid="review-trick-col"]'),
        ) as HTMLElement[];
        trickCols.forEach((col, idx) => checkColumn(col, `trick-col[${idx}]`));

        const handCols = Array.from(
          document.querySelectorAll('[data-testid="review-hand-col"]'),
        ) as HTMLElement[];
        handCols.forEach((col, idx) => checkColumn(col, `hand-col[${idx}]`));

        return {
          problems,
          orderTagCount,
          handTagCount,
          distinctHandTagLabels: Array.from(distinctHandTagLabels),
        };
      });
    };

    const seenHandTags = new Set<string>();
    for (const trickNum of [1, 2, 3]) {
      if (trickNum === 1) {
        await page.getByRole('button', { name: 'Inspect Trick 1' }).click();
      } else {
        await page.getByRole('button', { name: `Inspect Trick ${trickNum}` }).click();
      }
      await expect(page.getByTestId('review-trick-inspector')).toBeVisible();

      for (const vp of viewports) {
        await page.setViewportSize(vp);
        await page.waitForTimeout(100);
        await assertNoHorizontalOverflow(page);
        const issues = await collectTruncationIssues('[data-testid="review-trick-inspector"]');
        expect(
          issues,
          `Truncated text in Trick ${trickNum} Inspector at ${vp.width}x${vp.height}: ${issues.join(' | ')}`,
        ).toEqual([]);
        const occlusion = await collectCardOcclusionIssues();
        occlusion.distinctHandTagLabels.forEach((lbl) => seenHandTags.add(lbl));
        expect(
          occlusion.orderTagCount,
          `Expected at least one review-trick-order-tag in Trick ${trickNum} at ${vp.width}x${vp.height}`,
        ).toBeGreaterThanOrEqual(1);
        expect(
          occlusion.handTagCount,
          `Expected at least one review-hand-tag in Trick ${trickNum} at ${vp.width}x${vp.height}`,
        ).toBeGreaterThanOrEqual(1);
        expect(
          occlusion.problems,
          `Card label overlap in Trick ${trickNum} Inspector at ${vp.width}x${vp.height}: ${occlusion.problems.join(' | ')}`,
        ).toEqual([]);
      }
    }
    expect(
      seenHandTags.size,
      'Expected hand tag labels to be measured across inspected tricks',
    ).toBeGreaterThanOrEqual(1);
  });

  test('AbandonMatchModal stacks action buttons cleanly on 360x740 and sits side-by-side on 1280x800', async ({ page }) => {
    await seedActiveTrickOneMatch(page, { handNumber: 9, pauseOnHumanTurn: true });
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto('/new-game', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('new-game-resume-card')).toBeVisible();
    await page.getByTestId('new-game-start-btn').click();

    const sheet = page.getByTestId('abandon-match-modal');
    const resumeBtn = page.getByTestId('abandon-match-resume-btn');
    const cancelBtn = page.getByTestId('abandon-match-cancel-btn');
    const confirmBtn = page.getByTestId('abandon-match-confirm-btn');

    await expect(sheet).toBeVisible();
    await expect(resumeBtn).toBeVisible();
    await expect(cancelBtn).toBeVisible();
    await expect(confirmBtn).toBeVisible();

    const assertButtonsInsideSheet = async (label: string) => {
      const sheetBox = await sheet.boundingBox();
      const resumeBox = await resumeBtn.boundingBox();
      const cancelBox = await cancelBtn.boundingBox();
      const confirmBox = await confirmBtn.boundingBox();
      expect(sheetBox, `${label}: sheet boundingBox`).not.toBeNull();
      expect(resumeBox, `${label}: resumeBtn boundingBox`).not.toBeNull();
      expect(cancelBox, `${label}: cancelBtn boundingBox`).not.toBeNull();
      expect(confirmBox, `${label}: confirmBtn boundingBox`).not.toBeNull();

      for (const [name, box] of [
        ['resume', resumeBox!],
        ['cancel', cancelBox!],
        ['confirm', confirmBox!],
      ] as const) {
        expect(
          box.y,
          `${label}: ${name} top (${box.y}) should be inside sheet (${sheetBox!.y})`,
        ).toBeGreaterThanOrEqual(sheetBox!.y);
        expect(
          box.y + box.height,
          `${label}: ${name} bottom (${box.y + box.height}) should be inside sheet (${sheetBox!.y + sheetBox!.height})`,
        ).toBeLessThanOrEqual(sheetBox!.y + sheetBox!.height + 1);
      }

      expect(
        cancelBox!.height,
        `${label}: cancel height (${cancelBox!.height}) should stay compact`,
      ).toBeLessThanOrEqual(64);
      expect(
        confirmBox!.height,
        `${label}: confirm height (${confirmBox!.height}) should stay compact`,
      ).toBeLessThanOrEqual(64);
      expect(
        Math.abs(cancelBox!.height - confirmBox!.height),
        `${label}: cancel (${cancelBox!.height}) and confirm (${confirmBox!.height}) heights should match closely`,
      ).toBeLessThanOrEqual(14);

      return { sheetBox: sheetBox!, resumeBox: resumeBox!, cancelBox: cancelBox!, confirmBox: confirmBox! };
    };

    // Android portrait width (360x740): stacked full-width buttons, unclipped
    const mobile = await assertButtonsInsideSheet('360x740');
    expect(
      mobile.cancelBox.y + mobile.cancelBox.height,
      '360x740: Cancel button should sit strictly above Abandon button',
    ).toBeLessThanOrEqual(mobile.confirmBox.y + 1);
    expect(
      Math.abs(mobile.cancelBox.width - mobile.resumeBox.width),
      '360x740: Cancel button should match Resume button full width',
    ).toBeLessThanOrEqual(2);
    expect(
      Math.abs(mobile.confirmBox.width - mobile.resumeBox.width),
      '360x740: Abandon button should match Resume button full width',
    ).toBeLessThanOrEqual(2);

    // Desktop width (1280x800): side-by-side single-row buttons, unclipped
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(100);
    const desktop = await assertButtonsInsideSheet('1280x800');
    expect(
      Math.abs(desktop.cancelBox.y - desktop.confirmBox.y),
      '1280x800: Cancel and Abandon buttons should share a single row',
    ).toBeLessThanOrEqual(4);
    expect(
      desktop.cancelBox.x + desktop.cancelBox.width,
      '1280x800: Cancel button should sit left of Abandon button',
    ).toBeLessThanOrEqual(desktop.confirmBox.x + 1);
  });
});

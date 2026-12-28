import assert from 'node:assert/strict';
import test from 'node:test';
import { getCard } from '../cards';
import { DEFAULT_HOUSE_RULES } from '../rules';
import {
  computeTableLayout,
  formatCompactContractStatus,
  formatContractStatus,
  shouldYieldTrailingReplayFrame,
} from '../tableLayout';
import type { GameState, PlayerConfig } from '../types';

function makePlayers(count: number): PlayerConfig[] {
  return Array.from({ length: count }, (_, seat) => ({
    seat,
    name: seat === 0 ? 'You' : `Bot ${seat}`,
    isHuman: seat === 0,
    avatar: '',
    personality: {
      preset: 'balanced',
      difficulty: 'medium',
      riskAppetite: 50,
      goAloneTendency: 50,
      schmearAggression: 50,
      trumpAggression: 50,
    },
  }));
}

function makeContractState(overrides: Partial<GameState> = {}): GameState {
  return {
    handNumber: 1,
    dealerSeat: 0,
    doublerMultiplier: 1,
    rules: {
      playerCount: 5,
      partnerRule: 'called-ace',
      allPassRule: 'leasters',
      allowCracking: false,
      allowCallTen: true,
      allowUnknown: false,
      schneiderBonus: true,
      noTrickerBonus: true,
      doubleOnTheBump: false,
    },
    players: makePlayers(5),
    hands: [[], [], [], [], []],
    blind: [],
    buried: [],
    phase: 'picking',
    turnSeat: 0,
    passedSeats: [],
    pickerSeat: null,
    partnerSeat: null,
    partnerRevealed: false,
    goingAlone: false,
    isLeaster: false,
    calledCard: null,
    calledPartnerCardId: null,
    calledSuitLed: false,
    crackingQueue: [],
    crackedBySeat: null,
    recracked: false,
    currentTrick: {
      number: 1,
      leadSeat: 0,
      leadEffectiveSuit: null,
      plays: [],
      winnerSeat: null,
      points: 0,
    },
    completedTricks: [],
    trickPoints: [0, 0, 0, 0, 0],
    trickCounts: [0, 0, 0, 0, 0],
    scores: [0, 0, 0, 0, 0],
    lastHandResult: null,
    actionLog: [],
    ...overrides,
  };
}

test('computeTableLayout matches desktop, phone, 3P, and landscape breakpoints', () => {
  const desktop = computeTableLayout({
    width: 1280,
    height: 800,
    insetTop: 0,
    insetBottom: 0,
    playerCount: 5,
    handSlotCount: 6,
    opponentCount: 4,
    showCoachSlot: true,
  });
  assert.equal(desktop.isWide, true);
  assert.equal(desktop.isMobile, false);
  assert.equal(desktop.useTwoRowHand, false);
  assert.equal(desktop.useTwoRowTrick, false);
  assert.equal(desktop.opponentBadgeWidth, 184);
  assert.equal(desktop.trickRowGap, 4);

  const phoneCoachOff = computeTableLayout({
    width: 384,
    height: 735,
    insetTop: 0,
    insetBottom: 0,
    playerCount: 5,
    handSlotCount: 6,
    opponentCount: 4,
    showCoachSlot: false,
  });
  assert.equal(phoneCoachOff.isMobile, true);
  assert.equal(phoneCoachOff.useTwoRowTrick, true);
  assert.equal(
    phoneCoachOff.trickCardsAreaHeight,
    phoneCoachOff.trickRowHeight * 2 + phoneCoachOff.trickRowGap,
  );

  const phoneCoachOn = computeTableLayout({
    width: 384,
    height: 735,
    insetTop: 0,
    insetBottom: 0,
    playerCount: 5,
    handSlotCount: 6,
    opponentCount: 4,
    showCoachSlot: true,
  });
  assert.ok(phoneCoachOff.mobileAvailableForFelt > phoneCoachOn.mobileAvailableForFelt);

  const phone3P = computeTableLayout({
    width: 412,
    height: 846,
    insetTop: 0,
    insetBottom: 0,
    playerCount: 3,
    handSlotCount: 10,
    opponentCount: 2,
    showCoachSlot: false,
  });
  assert.equal(phone3P.useTwoRowHand, true);
  assert.equal(phone3P.handOverlap, 4);
  assert.equal(phone3P.useTwoRowTrick, false);

  const landscape = computeTableLayout({
    width: 800,
    height: 460,
    insetTop: 0,
    insetBottom: 0,
    playerCount: 5,
    handSlotCount: 6,
    opponentCount: 4,
    showCoachSlot: false,
  });
  assert.equal(landscape.isLandscapeShort, true);
  assert.equal(landscape.trickCardWidth, 44);
  assert.equal(landscape.useTwoRowTrick, false);
});

test('formatContractStatus and formatCompactContractStatus honor maskPicking and match bot play', () => {
  const picking = makeContractState();
  assert.equal(formatContractStatus(picking), 'Picking Phase');
  assert.equal(formatCompactContractStatus(picking), 'Picking');

  const called = makeContractState({
    phase: 'playing',
    pickerSeat: 1,
    calledCard: { suit: 'clubs', rank: 'A', cardId: 'A-clubs', isUnknown: true },
    crackedBySeat: 2,
  });
  assert.equal(formatContractStatus(called), 'Partner: A♣ (Unknown) · Cracked 2x');
  assert.equal(formatCompactContractStatus(called), 'A♣ (U) · 2x');
  assert.equal(formatContractStatus(called, { maskPicking: true }), 'Picking Phase');
  assert.equal(formatCompactContractStatus(called, { maskPicking: true }), 'Picking');

  const leaster = makeContractState({ phase: 'playing', isLeaster: true });
  assert.equal(formatContractStatus(leaster), 'LEASTER (Lowest Total Wins)');
  assert.equal(formatCompactContractStatus(leaster), 'Leaster');
});

test('shouldYieldTrailingReplayFrame yields immediately only on final frame at viewer turn', () => {
  const qc = getCard('Q-clubs');
  const baseFrame = {
    trickNumber: 1,
    plays: [{ seat: 1, card: qc }],
    phase: 'playing' as const,
  };
  const gs = {
    phase: 'playing' as const,
    turnSeat: 0,
    currentTrick: {
      number: 1,
      leadSeat: 1,
      leadEffectiveSuit: 'trump' as const,
      plays: [{ seat: 1, card: qc }],
      winnerSeat: null,
      points: 3,
    },
  };

  assert.equal(shouldYieldTrailingReplayFrame(baseFrame, 0, gs, 0), true);
  assert.equal(shouldYieldTrailingReplayFrame(baseFrame, 1, gs, 0), false);
  assert.equal(
    shouldYieldTrailingReplayFrame({ ...baseFrame, phase: 'trick-over' }, 0, { ...gs, phase: 'trick-over' }, 0),
    false,
  );
  assert.equal(shouldYieldTrailingReplayFrame(baseFrame, 0, { ...gs, turnSeat: 2 }, 0), false);
  assert.equal(
    shouldYieldTrailingReplayFrame(
      baseFrame,
      0,
      { ...gs, currentTrick: { ...gs.currentTrick, number: 2 } },
      0,
    ),
    false,
  );
  assert.equal(
    shouldYieldTrailingReplayFrame(
      baseFrame,
      0,
      { ...gs, currentTrick: { ...gs.currentTrick, plays: [] } },
      0,
    ),
    false,
  );
  assert.equal(
    shouldYieldTrailingReplayFrame(
      { trickNumber: 1, plays: [], phase: 'picking' },
      0,
      { ...gs, phase: 'picking', turnSeat: 0 },
      0,
    ),
    true,
  );
});

test('computeTableLayout keeps feltOvalFixedHeight and nonTrickFeltMinHeight within mobileAvailableForFelt across phone sizes', () => {
  const widths = [360, 384, 412];
  const heights = [640, 670, 680, 700, 720, 735, 760, 780, 810, 846, 915];
  const playerCounts: (3 | 5)[] = [5, 3];
  const coachStates = [true, false];

  for (const width of widths) {
    for (const height of heights) {
      for (const playerCount of playerCounts) {
        for (const showCoachSlot of coachStates) {
          const layout = computeTableLayout({
            width,
            height,
            insetTop: 0,
            insetBottom: 0,
            playerCount,
            handSlotCount: playerCount === 5 ? 6 : 10,
            opponentCount: playerCount - 1,
            showCoachSlot,
          });
          assert.ok(
            layout.feltOvalFixedHeight <= layout.mobileAvailableForFelt,
            `Overflow at ${width}x${height} ${playerCount}P coach=${showCoachSlot}: feltOvalFixedHeight=${layout.feltOvalFixedHeight} > mobileAvailableForFelt=${layout.mobileAvailableForFelt}`,
          );
          assert.ok(
            layout.nonTrickFeltMinHeight <= layout.mobileAvailableForFelt,
            `Non-trick overflow at ${width}x${height} ${playerCount}P coach=${showCoachSlot}: nonTrickFeltMinHeight=${layout.nonTrickFeltMinHeight} > mobileAvailableForFelt=${layout.mobileAvailableForFelt}`,
          );
          assert.ok(
            layout.compactNonTrickFeltMinHeight <= layout.mobileAvailableForFelt,
            `Compact non-trick overflow at ${width}x${height} ${playerCount}P coach=${showCoachSlot}: compactNonTrickFeltMinHeight=${layout.compactNonTrickFeltMinHeight} > mobileAvailableForFelt=${layout.mobileAvailableForFelt}`,
          );
          assert.ok(
            layout.compactNonTrickFeltMinHeight < layout.nonTrickFeltMinHeight,
            `Expected compactNonTrickFeltMinHeight (${layout.compactNonTrickFeltMinHeight}) < nonTrickFeltMinHeight (${layout.nonTrickFeltMinHeight}) at ${width}x${height} ${playerCount}P coach=${showCoachSlot}`,
          );
        }
      }
    }
  }

  const base = computeTableLayout({
    width: 384,
    height: 735,
    insetTop: 0,
    insetBottom: 0,
    playerCount: 5,
    handSlotCount: 6,
    opponentCount: 4,
    showCoachSlot: false,
  });
  const withBanners = computeTableLayout({
    width: 384,
    height: 735,
    insetTop: 0,
    insetBottom: 0,
    playerCount: 5,
    handSlotCount: 6,
    opponentCount: 4,
    showCoachSlot: false,
    extraChromeHeight: 74,
  });
  assert.equal(withBanners.mobileAvailableForFelt, base.mobileAvailableForFelt - 74);
  assert.ok(withBanners.feltOvalFixedHeight <= withBanners.mobileAvailableForFelt);
});

test('formatContractStatus and formatCompactContractStatus hide silent J♦ solo from defenders', () => {
  const silentJDSolo = {
    isLeaster: false,
    pickerSeat: 0,
    doublerMultiplier: 1,
    rules: { ...DEFAULT_HOUSE_RULES, partnerRule: 'jack-of-diamonds' as const },
    players: makePlayers(5),
    goingAlone: true,
    partnerRevealed: false,
    calledCard: null,
    calledPartnerCardId: 'J-diamonds' as const,
    phase: 'playing' as const,
    crackedBySeat: null,
    recracked: false,
  };

  // Defenders see J♦ partner status before reveal
  assert.equal(formatContractStatus(silentJDSolo, { viewerSeat: 1 }), 'Partner: J♦');
  assert.equal(formatCompactContractStatus(silentJDSolo, { viewerSeat: 1 }), 'J♦');
  assert.equal(formatContractStatus(silentJDSolo), 'Partner: J♦');
  assert.equal(formatCompactContractStatus(silentJDSolo), 'J♦');

  // Picker sees solo status immediately
  assert.ok(/alone/i.test(formatContractStatus(silentJDSolo, { viewerSeat: 0 })));
  assert.equal(formatCompactContractStatus(silentJDSolo, { viewerSeat: 0 }), 'Solo');

  // Once revealed or at hand-over, everyone sees solo status
  const revealed = { ...silentJDSolo, partnerRevealed: true };
  assert.ok(/alone/i.test(formatContractStatus(revealed, { viewerSeat: 1 })));
  assert.equal(formatCompactContractStatus(revealed, { viewerSeat: 1 }), 'Solo');
  const handOver = { ...silentJDSolo, phase: 'hand-over' as const };
  assert.ok(/alone/i.test(formatContractStatus(handOver, { viewerSeat: 1 })));
  assert.equal(formatCompactContractStatus(handOver, { viewerSeat: 1 }), 'Solo');
});

test('computeTableLayout keeps intermediate tablet/window widths (600-819px) proportional with no overflow or cliffs', () => {
  const widths = [600, 640, 680, 720, 768, 800, 819];
  const heights = [640, 700, 750, 800, 900];
  const playerCounts: (3 | 5)[] = [5, 3];
  const coachStates = [true, false];

  for (const width of widths) {
    for (const height of heights) {
      for (const playerCount of playerCounts) {
        for (const showCoachSlot of coachStates) {
          const layout = computeTableLayout({
            width,
            height,
            insetTop: 0,
            insetBottom: 0,
            playerCount,
            handSlotCount: playerCount === 5 ? 6 : 10,
            opponentCount: playerCount - 1,
            showCoachSlot,
          });
          assert.equal(layout.isMobile, false);
          assert.equal(layout.isWide, false);
          assert.equal(layout.isLandscapeShort, false);
          assert.ok(
            layout.handCardWidth >= 48 && layout.trickCardWidth >= 48,
            `Too small at ${width}x${height} ${playerCount}P coach=${showCoachSlot}`,
          );

          const topBarH = 52;
          const contractStripH = 30;
          const arenaPadV = layout.isShort ? 10 : 16;
          const opponentsRowH = 68;
          const feltCenterPadV = layout.isShort ? 6 : 8;
          const tickerSlotH = 28;
          const coachH = showCoachSlot ? layout.coachSlotHeight : 0;
          const humanZonePadTop = layout.isShort ? 0 : 2;
          const humanHeaderH = layout.isVeryShort ? 48 : 70;
          const handFanChromeH = layout.isShort ? 10 : 16;
          const usedWithFelt =
            topBarH +
            contractStripH +
            arenaPadV +
            opponentsRowH +
            feltCenterPadV +
            tickerSlotH +
            coachH +
            humanZonePadTop +
            humanHeaderH +
            handFanChromeH +
            layout.handCardHeight +
            layout.feltOvalFixedHeight;
          assert.ok(
            usedWithFelt <= height,
            `Overflow at ${width}x${height} ${playerCount}P coach=${showCoachSlot}: used=${usedWithFelt} > height=${height}`,
          );
        }
      }
    }
  }

  // Verify large proportional cards at representative intermediate sizes
  const tabletTallCoachOff = computeTableLayout({
    width: 680,
    height: 900,
    insetTop: 0,
    insetBottom: 0,
    playerCount: 5,
    handSlotCount: 6,
    opponentCount: 4,
    showCoachSlot: false,
  });
  assert.ok(
    tabletTallCoachOff.handCardWidth >= 100,
    `Expected handCardWidth >= 100 at 680x900 Coach OFF, got ${tabletTallCoachOff.handCardWidth}`,
  );
  assert.ok(
    tabletTallCoachOff.trickCardWidth >= 100,
    `Expected trickCardWidth >= 100 at 680x900 Coach OFF, got ${tabletTallCoachOff.trickCardWidth}`,
  );

  const tabletMidCoachOn = computeTableLayout({
    width: 700,
    height: 750,
    insetTop: 0,
    insetBottom: 0,
    playerCount: 5,
    handSlotCount: 6,
    opponentCount: 4,
    showCoachSlot: true,
  });
  assert.ok(
    tabletMidCoachOn.handCardWidth >= 88,
    `Expected handCardWidth >= 88 at 700x750 Coach ON, got ${tabletMidCoachOn.handCardWidth}`,
  );
  assert.ok(
    tabletMidCoachOn.trickCardWidth >= 82,
    `Expected trickCardWidth >= 82 at 700x750 Coach ON, got ${tabletMidCoachOn.trickCardWidth}`,
  );

  // Verify extraChromeHeight shrinks cleanly without overflowing
  const tabletWithBanners = computeTableLayout({
    width: 680,
    height: 750,
    insetTop: 0,
    insetBottom: 0,
    playerCount: 5,
    handSlotCount: 6,
    opponentCount: 4,
    showCoachSlot: false,
    extraChromeHeight: 74,
  });
  assert.ok(tabletWithBanners.feltOvalFixedHeight <= 750);

  // Verify smooth transitions across 599 -> 600 and 819 -> 820 (no reverse cliff)
  for (const height of [750, 800, 900]) {
    for (const showCoachSlot of [true, false]) {
      const w599 = computeTableLayout({
        width: 599,
        height,
        insetTop: 0,
        insetBottom: 0,
        playerCount: 5,
        handSlotCount: 6,
        opponentCount: 4,
        showCoachSlot,
      });
      const w600 = computeTableLayout({
        width: 600,
        height,
        insetTop: 0,
        insetBottom: 0,
        playerCount: 5,
        handSlotCount: 6,
        opponentCount: 4,
        showCoachSlot,
      });
      assert.ok(
        w600.handCardWidth >= w599.handCardWidth - 18,
        `Hand shrink cliff at 599->600 (${height}, coach=${showCoachSlot}): ${w599.handCardWidth} -> ${w600.handCardWidth}`,
      );
      assert.ok(
        w600.trickCardWidth >= w599.trickCardWidth - 18,
        `Trick shrink cliff at 599->600 (${height}, coach=${showCoachSlot}): ${w599.trickCardWidth} -> ${w600.trickCardWidth}`,
      );

      const w819 = computeTableLayout({
        width: 819,
        height,
        insetTop: 0,
        insetBottom: 0,
        playerCount: 5,
        handSlotCount: 6,
        opponentCount: 4,
        showCoachSlot,
      });
      const w820 = computeTableLayout({
        width: 820,
        height,
        insetTop: 0,
        insetBottom: 0,
        playerCount: 5,
        handSlotCount: 6,
        opponentCount: 4,
        showCoachSlot,
      });
      assert.ok(
        w820.handCardWidth >= w819.handCardWidth - 4,
        `Reverse hand cliff at 819->820 (${height}, coach=${showCoachSlot}): ${w819.handCardWidth} -> ${w820.handCardWidth}`,
      );
      assert.ok(
        w820.trickCardWidth >= w819.trickCardWidth - 4,
        `Reverse trick cliff at 819->820 (${height}, coach=${showCoachSlot}): ${w819.trickCardWidth} -> ${w820.trickCardWidth}`,
      );
    }
  }
});

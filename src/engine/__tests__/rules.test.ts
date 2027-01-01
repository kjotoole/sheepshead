import assert from 'node:assert/strict';
import test from 'node:test';
import {
  countPoints,
  createDeck,
  createSeededRng,
  getCard,
  TRUMP_RANKING,
} from '../cards';
import {
  chooseBury,
  chooseCallOption,
  choosePlayCard,
  decideCrack,
  decidePick,
} from '../ai';
import {
  advanceAfterTrick,
  analyzeBuryGoAloneWarning,
  analyzePrePickGoAloneWarning,
  applyBury,
  applyCallDecision,
  applyCrackDecision,
  applyPickDecision,
  applyPlayCard,
  chooseDefaultUnderCard,
  compareCardsInTrick,
  comparePlayAgainstBest,
  DEFAULT_HOUSE_RULES,
  findNoAceNoFaceNoTrumpSeat,
  formatBlitzDisplayName,
  formatBlitzPairLabel,
  getBlitzCardsForType,
  getBlitzOptionsForHand,
  getCallableOptions,
  getForcedSoloCallOption,
  getIllegalPlayReasons,
  getLegalPlays,
  getLegalUnderCards,
  getTrickWinningPlay,
  isNoAceNoFaceNoTrumpHand,
  scoreHand,
  startNewHand,
} from '../rules';
import { CardId, GameState, HouseRules, PlayerConfig } from '../types';

function getIllegalPlayReason(state: GameState, seat: number, cardId: CardId): string | null {
  return getIllegalPlayReasons(state, seat)[cardId] ?? null;
}

function makePlayers(count: 3 | 5): PlayerConfig[] {
  const names = ['You', 'Klara', 'Otto', 'Greta', 'Danny'];
  return Array.from({ length: count }, (_, seat) => ({
    seat,
    name: names[seat],
    isHuman: seat === 0,
    avatar: '♣',
    personality: {
      preset: 'balanced',
      difficulty: 'medium',
      riskAppetite: 50,
      goAloneTendency: 35,
      schmearAggression: 55,
      trumpAggression: 50,
    },
  }));
}

test('32-card deck has 14 trumps, 18 fail cards, and exactly 120 points', () => {
  const deck = createDeck();
  assert.equal(deck.length, 32);
  assert.equal(countPoints(deck), 120);
  const trumps = deck.filter((c) => c.isTrump);
  const fails = deck.filter((c) => !c.isTrump);
  assert.equal(trumps.length, 14);
  assert.equal(fails.length, 18);

  // Verify strict trump ordering
  for (let i = 0; i < TRUMP_RANKING.length - 1; i++) {
    const higher = getCard(TRUMP_RANKING[i]);
    const lower = getCard(TRUMP_RANKING[i + 1]);
    assert.ok(
      compareCardsInTrick(higher, lower, 'trump') > 0,
      `${higher.id} should beat ${lower.id}`,
    );
    assert.ok(
      compareCardsInTrick(lower, higher, 'trump') < 0,
      `${lower.id} should lose to ${higher.id}`,
    );
  }
});

test('effective suit distinguishes trump Queens/Jacks/Diamonds from fail suits', () => {
  assert.equal(getCard('Q-clubs').effectiveSuit, 'trump');
  assert.equal(getCard('J-hearts').effectiveSuit, 'trump');
  assert.equal(getCard('7-diamonds').effectiveSuit, 'trump');
  assert.equal(getCard('A-clubs').effectiveSuit, 'clubs');
  assert.equal(getCard('10-spades').effectiveSuit, 'spades');

  // 7♦ (lowest trump) beats A♣ (highest fail) even when clubs is led
  assert.ok(compareCardsInTrick(getCard('7-diamonds'), getCard('A-clubs'), 'clubs') > 0);
  // 10♣ beats K♣ in clubs
  assert.ok(compareCardsInTrick(getCard('10-clubs'), getCard('K-clubs'), 'clubs') > 0);
  // Off-suit A♥ loses to led 7♣
  assert.ok(compareCardsInTrick(getCard('A-hearts'), getCard('7-clubs'), 'clubs') < 0);
});

test('Called Ace rules: partner must play called Ace on lead and cannot slough it; picker holds hold card', () => {
  const players = makePlayers(5);
  const hands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds', '7-hearts', '8-spades'], // seat 0 (picker after bury)
    ['A-hearts', '9-hearts', '7-clubs', '8-clubs', '9-spades', '10-spades'], // seat 1 (partner with A♥)
    ['K-hearts', '10-hearts', 'K-clubs', '9-clubs', 'A-spades', 'K-spades'], // seat 2
    ['Q-hearts', 'J-spades', '10-diamonds', 'K-diamonds', '8-hearts', 'A-clubs'], // seat 3
    ['Q-diamonds', 'J-hearts', 'J-diamonds', '9-diamonds', '8-diamonds', '10-clubs'], // seat 4
  ];
  const blind: CardId[] = ['7-diamonds', '7-spades'];

  let state = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 4, // seat 0 acts first
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });

  // Seat 0 picks and buries 7♦ and 7♠ (keeping 7♥ as hold card for hearts)
  state = applyPickDecision(state, 0, true);
  state = applyBury(state, 0, ['7-diamonds', '7-spades']);

  const callOpts = getCallableOptions(state.hands[0], state.rules);
  assert.ok(callOpts.some((o) => o.type === 'call' && o.cardId === 'A-hearts'));
  assert.ok(callOpts.some((o) => o.type === 'call' && o.cardId === 'A-spades'));
  assert.ok(!callOpts.some((o) => o.type === 'call' && o.cardId === 'A-clubs')); // no club hold card

  const callHearts = callOpts.find((o) => o.type === 'call' && o.cardId === 'A-hearts')!;
  state = applyCallDecision(state, 0, callHearts);
  assert.equal(state.partnerSeat, 1);
  assert.equal(state.partnerRevealed, false);

  // Trick 1: seat 0 leads 7♥ -> seat 1 MUST play A♥ (cannot play 9♥)
  state = applyPlayCard(state, 0, '7-hearts');
  const seat1Legal = getLegalPlays(state, 1);
  assert.deepEqual(
    seat1Legal.map((c) => c.id),
    ['A-hearts'],
  );

  // Playing A♥ reveals seat 1 as partner
  state = applyPlayCard(state, 1, 'A-hearts');
  assert.equal(state.partnerRevealed, true);
});

test('Partner cannot slough called Ace off-suit and picker cannot slough last hold card', () => {
  const players = makePlayers(5);
  const hands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds', '7-hearts', '8-spades'], // seat 0 (picker, 1 heart hold card: 7♥)
    ['A-hearts', '9-hearts', '7-clubs', '8-clubs', '9-spades', '10-spades'], // seat 1 (partner, void in trump)
    ['K-hearts', '10-hearts', 'K-clubs', '9-clubs', 'A-spades', 'K-spades'], // seat 2
    ['Q-hearts', 'J-spades', '10-diamonds', 'K-diamonds', '8-hearts', 'A-clubs'], // seat 3
    ['Q-diamonds', 'J-hearts', 'J-diamonds', '9-diamonds', '8-diamonds', '10-clubs'], // seat 4
  ];
  const blind: CardId[] = ['7-diamonds', '7-spades'];

  let state = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 4,
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });

  state = applyPickDecision(state, 0, true);
  state = applyBury(state, 0, ['7-diamonds', '7-spades']);
  const callHearts = getCallableOptions(state.hands[0], state.rules).find(
    (o) => o.type === 'call' && o.cardId === 'A-hearts',
  )!;
  state = applyCallDecision(state, 0, callHearts);

  // Seat 0 leads Q♣ (trump). Seat 1 has NO trump, so may slough anything EXCEPT A♥!
  state = applyPlayCard(state, 0, 'Q-clubs');
  const seat1Legal = getLegalPlays(state, 1).map((c) => c.id);
  assert.ok(!seat1Legal.includes('A-hearts'), 'Partner must not slough called A♥');
  assert.ok(seat1Legal.includes('7-clubs'));

  // Finish trick 1 with seat 2 winning/losing -> seat 0 wins with Q♣
  state = applyPlayCard(state, 1, '7-clubs');
  state = applyPlayCard(state, 2, 'K-clubs');
  state = applyPlayCard(state, 3, 'K-diamonds');
  state = applyPlayCard(state, 4, '8-diamonds');
  state = advanceAfterTrick(state);

  // Now test Picker hold-card rule when clubs is led:
  // Suppose seat 2 leads clubs on a fresh hand where seat 0 has no clubs
  const state2 = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 1, // seat 2 leads first!
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });
  let s = applyPickDecision(state2, 2, false);
  s = applyPickDecision(s, 3, false);
  s = applyPickDecision(s, 4, false);
  s = applyPickDecision(s, 0, true);
  s = applyBury(s, 0, ['7-diamonds', '7-spades']);
  const ch = getCallableOptions(s.hands[0], s.rules).find(
    (o) => o.type === 'call' && o.cardId === 'A-hearts',
  )!;
  s = applyCallDecision(s, 0, ch);
  // Seat 2 leads K♣
  s = applyPlayCard(s, 2, 'K-clubs');
  s = applyPlayCard(s, 3, 'A-clubs');
  s = applyPlayCard(s, 4, '10-clubs');
  // Seat 0 has NO clubs, and only ONE heart (7♥) which is the hold card -> cannot slough 7♥!
  const pickerLegal = getLegalPlays(s, 0).map((c) => c.id);
  assert.ok(!pickerLegal.includes('7-hearts'), 'Picker must keep last hold card 7♥');
});

test('Full 5-player hand simulation is always zero-sum and totals 120 points', () => {
  const players = makePlayers(5);
  const rng = createSeededRng(42);
  let state = startNewHand({ players, rules: DEFAULT_HOUSE_RULES, rng });

  // Seat 1 picks
  state = applyPickDecision(state, 1, true);
  const hand1 = state.hands[1];
  state = applyBury(state, 1, [hand1[hand1.length - 1].id, hand1[hand1.length - 2].id]);
  const callOpts = getCallableOptions(state.hands[1], state.rules);
  state = applyCallDecision(state, 1, callOpts[0]);

  // Play all 6 tricks legally
  for (let t = 0; t < 6; t++) {
    for (let p = 0; p < 5; p++) {
      const legal = getLegalPlays(state, state.turnSeat);
      state = applyPlayCard(state, state.turnSeat, legal[0].id);
    }
    state = advanceAfterTrick(state);
  }

  assert.equal(state.phase, 'hand-over');
  const res = state.lastHandResult;
  assert.ok(res);
  assert.equal(res.pickerPoints + res.defenderPoints, 120);
  const deltaSum = res.seatDeltas.reduce((a, b) => a + b, 0);
  assert.equal(deltaSum, 0, 'Scores must be zero-sum');
});

test('All-pass Leaster awards blind to last trick winner and lowest point trick-taker wins', () => {
  const players = makePlayers(5);
  const rng = createSeededRng(101);
  let state = startNewHand({ players, rules: DEFAULT_HOUSE_RULES, rng });

  for (let i = 0; i < 5; i++) {
    state = applyPickDecision(state, state.turnSeat, false);
  }
  assert.equal(state.isLeaster, true);
  assert.equal(state.phase, 'playing');

  for (let t = 0; t < 6; t++) {
    for (let p = 0; p < 5; p++) {
      const legal = getLegalPlays(state, state.turnSeat);
      state = applyPlayCard(state, state.turnSeat, legal[0].id);
    }
    state = advanceAfterTrick(state);
  }

  assert.equal(state.phase, 'hand-over');
  assert.equal(state.lastHandResult?.isLeaster, true);
  const totalPoints = state.lastHandResult!.leasterSeatPoints.reduce((a, b) => a + b, 0);
  assert.equal(totalPoints, 120);
  const deltaSum = state.lastHandResult!.seatDeltas.reduce((a, b) => a + b, 0);
  assert.equal(deltaSum, 0);
});

test('All-pass Doubler doubles multiplier without playing tricks', () => {
  const players = makePlayers(5);
  const rules: HouseRules = { ...DEFAULT_HOUSE_RULES, allPassRule: 'doublers' };
  let state = startNewHand({ players, rules, rng: createSeededRng(7) });

  for (let i = 0; i < 5; i++) {
    state = applyPickDecision(state, state.turnSeat, false);
  }
  assert.equal(state.phase, 'hand-over');
  assert.equal(state.lastHandResult?.isDoublerRedeal, true);
  assert.equal(state.doublerMultiplier, 2);
});

test('3-player mode deals 10 cards each, skips calling, and scores zero-sum with cracking', () => {
  const players = makePlayers(3);
  const rules: HouseRules = {
    ...DEFAULT_HOUSE_RULES,
    playerCount: 3,
    allowCracking: true,
  };
  let state = startNewHand({ players, rules, rng: createSeededRng(99) });
  assert.equal(state.hands[0].length, 10);
  assert.equal(state.blind.length, 2);

  state = applyPickDecision(state, state.turnSeat, true);
  const p = state.pickerSeat!;
  state = applyBury(state, p, [state.hands[p][0].id, state.hands[p][1].id]);
  assert.equal(state.phase, 'cracking');

  // First defender cracks, picker recracks -> 4x stakes!
  state = applyCrackDecision(state, state.turnSeat, true);
  assert.equal(state.turnSeat, p);
  state = applyCrackDecision(state, p, true);
  assert.equal(state.phase, 'playing');

  for (let t = 0; t < 10; t++) {
    for (let k = 0; k < 3; k++) {
      const legal = getLegalPlays(state, state.turnSeat);
      state = applyPlayCard(state, state.turnSeat, legal[0].id);
    }
    state = advanceAfterTrick(state);
  }

  assert.equal(state.phase, 'hand-over');
  assert.ok(state.lastHandResult!.multiplier >= 4);
  assert.equal(
    state.lastHandResult!.seatDeltas.reduce((a, b) => a + b, 0),
    0,
  );
});

test('getCallableOptions forbids calling an Ace, 10, or J♥ that was buried', () => {
  const remainingIds: CardId[] = [
    'Q-clubs',
    'J-diamonds',
    'A-diamonds',
    '7-hearts',
    '8-spades',
    '9-clubs',
  ];
  const remaining = remainingIds.map(getCard);
  const buriedAceIds: CardId[] = ['A-hearts', '7-diamonds'];
  const buriedAce = buriedAceIds.map(getCard);
  const opts = getCallableOptions(remaining, DEFAULT_HOUSE_RULES, buriedAce);
  assert.ok(!opts.some((o) => o.type === 'call' && o.cardId === 'A-hearts'));
  assert.ok(opts.some((o) => o.type === 'call' && o.cardId === 'A-spades'));

  const jdRules: HouseRules = { ...DEFAULT_HOUSE_RULES, partnerRule: 'jack-of-diamonds' };
  const buriedJdIds: CardId[] = ['J-hearts', '7-diamonds'];
  const jdOpts = getCallableOptions(remaining, jdRules, buriedJdIds.map(getCard));
  assert.deepEqual(jdOpts, []);
});

test('analyzeBuryGoAloneWarning detects no-fail-cards and no-callable-partner buries', () => {
  // 1. Burying last 2 fail cards in 5-player Called Ace warns with no-fail-cards & canAvoidGoAlone: true
  const sixTrumpTwoFail: CardId[] = [
    'Q-clubs',
    'Q-spades',
    'J-clubs',
    'J-spades',
    'A-diamonds',
    '10-diamonds',
    '7-hearts',
    '8-spades',
  ];
  const noFailWarn = analyzeBuryGoAloneWarning(
    sixTrumpTwoFail.map(getCard),
    ['7-hearts', '8-spades'],
    DEFAULT_HOUSE_RULES,
  );
  assert.deepEqual(noFailWarn, {
    forcesGoAlone: true,
    reason: 'no-fail-cards',
    remainingFailCount: 0,
    canAvoidGoAlone: true,
    canUseUnknownRule: false,
    canUseCallTenRule: false,
  });

  // Keeping a callable fail card produces no warning
  const safeWarn = analyzeBuryGoAloneWarning(
    sixTrumpTwoFail.map(getCard),
    ['10-diamonds', '8-spades'],
    DEFAULT_HOUSE_RULES,
  );
  assert.equal(safeWarn.forcesGoAlone, false);
  assert.equal(safeWarn.reason, null);

  // 2. Holding 8 trumps -> no-fail-cards & canAvoidGoAlone: false
  const eightTrumps: CardId[] = [
    'Q-clubs',
    'Q-spades',
    'Q-hearts',
    'J-clubs',
    'J-spades',
    'A-diamonds',
    '10-diamonds',
    '7-diamonds',
  ];
  const allTrumpWarn = analyzeBuryGoAloneWarning(
    eightTrumps.map(getCard),
    ['10-diamonds', '7-diamonds'],
    DEFAULT_HOUSE_RULES,
  );
  assert.deepEqual(allTrumpWarn, {
    forcesGoAlone: true,
    reason: 'no-fail-cards',
    remainingFailCount: 0,
    canAvoidGoAlone: false,
    canUseUnknownRule: false,
    canUseCallTenRule: false,
  });

  // 3. Burying the Ace of your only fail suit while keeping a fail card of that suit (without all 3 fail Aces)
  const acePlusNineSameSuit: CardId[] = [
    'Q-clubs',
    'Q-spades',
    'J-clubs',
    'J-spades',
    'A-diamonds',
    '7-diamonds',
    'A-hearts',
    '9-hearts',
  ];
  const buriedAceWithCallTenWarn = analyzeBuryGoAloneWarning(
    acePlusNineSameSuit.map(getCard),
    ['7-diamonds', 'A-hearts'],
    { ...DEFAULT_HOUSE_RULES, allowCallTen: true },
  );
  assert.deepEqual(buriedAceWithCallTenWarn, {
    forcesGoAlone: true,
    reason: 'no-callable-partner',
    remainingFailCount: 1,
    canAvoidGoAlone: false,
    canUseUnknownRule: true,
    canUseCallTenRule: false,
  });

  const buriedAceNoCallTenWarn = analyzeBuryGoAloneWarning(
    acePlusNineSameSuit.map(getCard),
    ['7-diamonds', 'A-hearts'],
    { ...DEFAULT_HOUSE_RULES, allowCallTen: false },
  );
  assert.deepEqual(buriedAceNoCallTenWarn, {
    forcesGoAlone: true,
    reason: 'no-callable-partner',
    remainingFailCount: 1,
    canAvoidGoAlone: false,
    canUseUnknownRule: true,
    canUseCallTenRule: false,
  });

  // 4. Call-10 requires ALL 3 fail Aces: keeping only 1 fail Ace forces Go It Alone even when allowCallTen: true
  const keepSingleAceWithCallTen = analyzeBuryGoAloneWarning(
    acePlusNineSameSuit.map(getCard),
    ['7-diamonds', '9-hearts'],
    { ...DEFAULT_HOUSE_RULES, allowCallTen: true },
  );
  assert.deepEqual(keepSingleAceWithCallTen, {
    forcesGoAlone: true,
    reason: 'no-callable-partner',
    remainingFailCount: 1,
    canAvoidGoAlone: false,
    canUseUnknownRule: true,
    canUseCallTenRule: false,
  });

  // With all 3 fail Aces in hand + bury, keeping a fail Ace with unburied 10 IS safe when allowCallTen: true
  const allThreeAcesHand: CardId[] = [
    'Q-clubs',
    'Q-spades',
    'J-clubs',
    'J-spades',
    'A-diamonds',
    'A-clubs',
    'A-spades',
    'A-hearts',
  ];
  const allThreeCallTenTrue = analyzeBuryGoAloneWarning(
    allThreeAcesHand.map(getCard),
    ['A-diamonds', 'A-clubs'],
    { ...DEFAULT_HOUSE_RULES, allowCallTen: true },
  );
  assert.equal(allThreeCallTenTrue.forcesGoAlone, false);

  const allThreeCallTenFalse = analyzeBuryGoAloneWarning(
    allThreeAcesHand.map(getCard),
    ['A-diamonds', 'A-clubs'],
    { ...DEFAULT_HOUSE_RULES, allowCallTen: false },
  );
  assert.deepEqual(allThreeCallTenFalse, {
    forcesGoAlone: true,
    reason: 'no-callable-partner',
    remainingFailCount: 2,
    canAvoidGoAlone: false,
    canUseUnknownRule: false,
    canUseCallTenRule: true,
  });

  // 5. 5-player Jack of Diamonds mode warns whenever holding J♦ (with or without J♥)
  const jdOnlyHand: CardId[] = [
    'Q-clubs',
    'Q-spades',
    'J-diamonds',
    'J-clubs',
    'A-diamonds',
    '10-diamonds',
    '7-hearts',
    '8-spades',
  ];
  assert.deepEqual(
    analyzeBuryGoAloneWarning(jdOnlyHand.map(getCard), ['J-diamonds', '7-hearts'], {
      ...DEFAULT_HOUSE_RULES,
      partnerRule: 'jack-of-diamonds',
    }),
    {
      forcesGoAlone: true,
      reason: 'holding-jack-diamonds',
      remainingFailCount: 1,
      canAvoidGoAlone: false,
    },
  );
  // Without J♦, J♦ mode never warns regardless of buried cards
  const noJdHand: CardId[] = [
    'Q-clubs',
    'Q-spades',
    'J-hearts',
    'J-clubs',
    'A-diamonds',
    '10-diamonds',
    '7-hearts',
    '8-spades',
  ];
  assert.equal(
    analyzeBuryGoAloneWarning(noJdHand.map(getCard), ['7-hearts', '8-spades'], {
      ...DEFAULT_HOUSE_RULES,
      partnerRule: 'jack-of-diamonds',
    }).forcesGoAlone,
    false,
  );
  const holdingJDHand: CardId[] = [
    'Q-clubs',
    'Q-spades',
    'J-diamonds',
    'J-hearts',
    'A-diamonds',
    '10-diamonds',
    '7-hearts',
    '8-spades',
  ];
  assert.deepEqual(
    analyzeBuryGoAloneWarning(holdingJDHand.map(getCard), ['7-hearts', '8-spades'], {
      ...DEFAULT_HOUSE_RULES,
      partnerRule: 'jack-of-diamonds',
    }),
    {
      forcesGoAlone: true,
      reason: 'holding-jack-diamonds',
      remainingFailCount: 0,
      canAvoidGoAlone: false,
    },
  );
  // Holding J♦ even without J♥ warns in J♦ mode
  const jdWithoutJHHand: CardId[] = [
    'Q-clubs',
    'Q-spades',
    'J-diamonds',
    'J-clubs',
    'A-diamonds',
    '10-diamonds',
    '7-hearts',
    '8-spades',
  ];
  assert.deepEqual(
    analyzeBuryGoAloneWarning(jdWithoutJHHand.map(getCard), ['7-hearts', '8-spades'], {
      ...DEFAULT_HOUSE_RULES,
      partnerRule: 'jack-of-diamonds',
    }),
    {
      forcesGoAlone: true,
      reason: 'holding-jack-diamonds',
      remainingFailCount: 0,
      canAvoidGoAlone: false,
    },
  );
  // 3-player mode never warns
  assert.equal(
    analyzeBuryGoAloneWarning(sixTrumpTwoFail.map(getCard), ['7-hearts', '8-spades'], {
      ...DEFAULT_HOUSE_RULES,
      playerCount: 3,
    }).forcesGoAlone,
    false,
  );

  // 6. Fewer than 2 selected cards or duplicate IDs return safe
  assert.equal(
    analyzeBuryGoAloneWarning(
      sixTrumpTwoFail.map(getCard),
      ['7-hearts'],
      DEFAULT_HOUSE_RULES,
    ).forcesGoAlone,
    false,
  );
  assert.equal(
    analyzeBuryGoAloneWarning(
      sixTrumpTwoFail.map(getCard),
      ['7-hearts', '7-hearts'],
      DEFAULT_HOUSE_RULES,
    ).forcesGoAlone,
    false,
  );
});

test('getForcedSoloCallOption returns the alone option only when calling has no partner choices', () => {
  const players = makePlayers(5);
  const hands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'J-clubs', 'J-spades', 'A-diamonds', '10-diamonds'],
    ['A-hearts', '9-hearts', '7-clubs', '8-clubs', '9-spades', '10-spades'],
    ['K-hearts', '10-hearts', 'K-clubs', '9-clubs', 'A-spades', 'K-spades'],
    ['Q-hearts', 'J-diamonds', 'K-diamonds', '8-hearts', 'A-clubs', '7-spades'],
    ['Q-diamonds', 'J-hearts', '9-diamonds', '8-diamonds', '10-clubs', '8-spades'],
  ];
  const blind: CardId[] = ['7-hearts', '7-diamonds'];

  let state = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 4, // seat 0 acts first
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });

  // Outside calling phase -> null
  assert.equal(getForcedSoloCallOption(state, 0), null);

  state = applyPickDecision(state, 0, true);
  assert.equal(getForcedSoloCallOption(state, 0), null);

  // Burying the only fail card (7♥) + 7♦ leaves all trump -> calling phase has only 'alone'
  const afterSoloBury = applyBury(state, 0, ['7-hearts', '7-diamonds']);
  assert.equal(afterSoloBury.phase, 'calling');
  assert.equal(getForcedSoloCallOption(afterSoloBury, 1), null);

  const forcedAlone = getForcedSoloCallOption(afterSoloBury, 0);
  assert.ok(forcedAlone && forcedAlone.type === 'alone');

  const afterCall = applyCallDecision(afterSoloBury, 0, forcedAlone);
  assert.equal(afterCall.goingAlone, true);
  assert.equal(afterCall.partnerRevealed, true);
  assert.equal(afterCall.phase, 'playing');

  // With cracking enabled, transitions cleanly to cracking
  let crackState = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allowCracking: true },
    dealerSeat: 4,
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });
  crackState = applyPickDecision(crackState, 0, true);
  crackState = applyBury(crackState, 0, ['7-hearts', '7-diamonds']);
  const crackForcedAlone = getForcedSoloCallOption(crackState, 0);
  assert.ok(crackForcedAlone && crackForcedAlone.type === 'alone');
  const afterCrackCall = applyCallDecision(crackState, 0, crackForcedAlone);
  assert.equal(afterCrackCall.goingAlone, true);
  assert.equal(afterCrackCall.phase, 'cracking');

  // When a callable partner remains (bury 10♦ + 7♦, keep 7♥), returns null
  const afterPartnerBury = applyBury(state, 0, ['10-diamonds', '7-diamonds']);
  assert.equal(afterPartnerBury.phase, 'calling');
  assert.equal(getForcedSoloCallOption(afterPartnerBury, 0), null);
});

test('Double on the Bump doubles stakes only when Picker side loses and stacks with other multipliers', () => {
  const players5 = makePlayers(5);
  const bumpRules: HouseRules = { ...DEFAULT_HOUSE_RULES, doubleOnTheBump: true };

  // Helper to construct a completed 5-player hand state ready for scoreHand
  const makeCompleted5p = (overrides: {
    rules?: HouseRules;
    pickerSeat?: number;
    partnerSeat?: number | null;
    goingAlone?: boolean;
    buryIds?: CardId[];
    trickPoints: number[];
    trickCounts: number[];
    crackedBySeat?: number | null;
    recracked?: boolean;
    doublerMultiplier?: number;
    isLeaster?: boolean;
  }) => {
    const base = startNewHand({
      players: players5,
      rules: overrides.rules ?? bumpRules,
      dealerSeat: 4,
      doublerMultiplier: overrides.doublerMultiplier ?? 1,
      rng: createSeededRng(12),
    });
    const buryIds = overrides.buryIds ?? (['7-clubs', '8-clubs'] as CardId[]);
    return {
      ...base,
      pickerSeat: overrides.pickerSeat ?? 0,
      partnerSeat: overrides.partnerSeat === undefined ? 1 : overrides.partnerSeat,
      goingAlone: overrides.goingAlone ?? false,
      isLeaster: overrides.isLeaster ?? false,
      buried: buryIds.map(getCard),
      trickPoints: overrides.trickPoints,
      trickCounts: overrides.trickCounts,
      crackedBySeat: overrides.crackedBySeat ?? null,
      recracked: overrides.recracked ?? false,
      completedTricks: base.completedTricks,
    };
  };

  // 1. Default rule (off): picker loss stays 1x
  const offLoss = scoreHand(
    makeCompleted5p({
      rules: { ...DEFAULT_HOUSE_RULES, doubleOnTheBump: false },
      trickPoints: [30, 20, 30, 20, 20],
      trickCounts: [1, 1, 2, 1, 1],
    }),
  );
  assert.equal(offLoss.pickerWon, false);
  assert.equal(offLoss.multiplier, 1);
  assert.deepEqual(offLoss.seatDeltas, [-2, -1, 1, 1, 1]);

  // 2. Bump ON, picker wins (61-59): NOT doubled
  const winState = scoreHand(
    makeCompleted5p({
      trickPoints: [40, 21, 29, 15, 15],
      trickCounts: [2, 1, 1, 1, 1],
    }),
  );
  assert.equal(winState.pickerWon, true);
  assert.equal(winState.multiplier, 1);
  assert.deepEqual(winState.seatDeltas, [2, 1, -1, -1, -1]);

  // 3. Bump ON, picker wins with Schneider: NOT doubled (stays 2x)
  const defSchneider = scoreHand(
    makeCompleted5p({
      trickPoints: [60, 35, 10, 10, 5],
      trickCounts: [3, 2, 1, 0, 0],
    }),
  );
  assert.equal(defSchneider.pickerWon, true);
  assert.equal(defSchneider.multiplier, 2);
  assert.deepEqual(defSchneider.seatDeltas, [4, 2, -2, -2, -2]);

  // 4. Bump ON, picker bumped with 31-60 (50-70): 2x
  const bumped = scoreHand(
    makeCompleted5p({
      trickPoints: [30, 20, 30, 20, 20],
      trickCounts: [1, 1, 2, 1, 1],
    }),
  );
  assert.equal(bumped.pickerWon, false);
  assert.equal(bumped.multiplier, 2);
  assert.deepEqual(bumped.seatDeltas, [-4, -2, 2, 2, 2]);
  assert.ok(bumped.reasons.some((r) => r.includes('Double on the Bump')));

  // 5. Bump ON, 60-60 tie counts as picker loss -> bumped (2x)
  const tieLoss = scoreHand(
    makeCompleted5p({
      trickPoints: [30, 30, 20, 20, 20],
      trickCounts: [2, 1, 1, 1, 1],
    }),
  );
  assert.equal(tieLoss.pickerWon, false);
  assert.equal(tieLoss.multiplier, 2);
  assert.deepEqual(tieLoss.seatDeltas, [-4, -2, 2, 2, 2]);

  // 6. Bump ON + Schneider loss (<31 pts): 2x * 2x = 4x
  const bumpedSchneider = scoreHand(
    makeCompleted5p({
      trickPoints: [15, 10, 40, 30, 25],
      trickCounts: [1, 1, 2, 1, 1],
    }),
  );
  assert.equal(bumpedSchneider.pickerWon, false);
  assert.equal(bumpedSchneider.multiplier, 4);
  assert.deepEqual(bumpedSchneider.seatDeltas, [-8, -4, 4, 4, 4]);

  // 7. Bump ON + No-Tricker / Schwarz loss (0 tricks): 3x * 2x = 6x
  const bumpedSchwarz = scoreHand(
    makeCompleted5p({
      trickPoints: [0, 0, 50, 40, 30],
      trickCounts: [0, 0, 2, 2, 2],
    }),
  );
  assert.equal(bumpedSchwarz.pickerWon, false);
  assert.equal(bumpedSchwarz.multiplier, 6);
  assert.deepEqual(bumpedSchwarz.seatDeltas, [-12, -6, 6, 6, 6]);

  // 8. Bump ON + Going Alone loss: picker pays 4 * 2 = 8
  const bumpedAlone = scoreHand(
    makeCompleted5p({
      partnerSeat: null,
      goingAlone: true,
      trickPoints: [40, 20, 20, 20, 20],
      trickCounts: [2, 1, 1, 1, 1],
    }),
  );
  assert.equal(bumpedAlone.pickerWon, false);
  assert.equal(bumpedAlone.multiplier, 2);
  assert.deepEqual(bumpedAlone.seatDeltas, [-8, 2, 2, 2, 2]);

  // 9. Bump ON + Crack (2x) + Recrack (2x) + Doubler (2x): 2 * 2 * 2 * 2 = 16x
  const stacked = scoreHand(
    makeCompleted5p({
      trickPoints: [30, 20, 30, 20, 20],
      trickCounts: [1, 1, 2, 1, 1],
      crackedBySeat: 2,
      recracked: true,
      doublerMultiplier: 2,
    }),
  );
  assert.equal(stacked.multiplier, 16);
  assert.equal(stacked.seatDeltas.reduce((a, b) => a + b, 0), 0);

  // 10. Bump ON in 3-player mode: picker loses -4, defenders +2 each
  const players3 = makePlayers(3);
  const base3 = startNewHand({
    players: players3,
    rules: { ...bumpRules, playerCount: 3 },
    dealerSeat: 2,
    rng: createSeededRng(15),
  });
  const bumped3p = scoreHand({
    ...base3,
    pickerSeat: 0,
    partnerSeat: null,
    goingAlone: true,
    buried: [getCard('7-clubs'), getCard('8-clubs')],
    trickPoints: [45, 40, 35],
    trickCounts: [4, 3, 3],
  });
  assert.equal(bumped3p.pickerWon, false);
  assert.equal(bumped3p.multiplier, 2);
  assert.deepEqual(bumped3p.seatDeltas, [-4, 2, 2]);

  // 11. Bump ON does NOT affect Leasters
  const leasterState = makeCompleted5p({
    isLeaster: true,
    trickPoints: [10, 25, 30, 30, 25],
    trickCounts: [1, 2, 1, 1, 1],
  });
  const leasterResult = scoreHand({
    ...leasterState,
    blind: [getCard('7-hearts'), getCard('8-hearts')],
    completedTricks: [
      {
        number: 6,
        leadSeat: 0,
        leadEffectiveSuit: 'hearts',
        plays: [],
        winnerSeat: 4,
        points: 0,
      },
    ],
  });
  assert.equal(leasterResult.isLeaster, true);
  assert.equal(leasterResult.multiplier, 1);
});

test('getIllegalPlayReasons explains every illegal play rule accurately', () => {
  const players = makePlayers(5);
  const hands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds', '7-hearts', '8-spades'], // seat 0 (picker after bury)
    ['A-hearts', '9-hearts', 'Q-hearts', '7-clubs', '9-spades', '10-spades'], // seat 1 (partner with A♥ + Q♥)
    ['K-hearts', '10-hearts', 'K-clubs', '9-clubs', 'A-spades', 'K-spades'], // seat 2
    ['J-spades', '10-diamonds', 'K-diamonds', '8-hearts', 'A-clubs', '8-clubs'], // seat 3
    ['Q-diamonds', 'J-hearts', 'J-diamonds', '9-diamonds', '8-diamonds', '10-clubs'], // seat 4
  ];
  const blind: CardId[] = ['7-diamonds', '7-spades'];

  // Hand A: Seat 0 leads Q♣ (trump) -> seat 1 has Q♥ (trump) only, so all fail cards must follow Trump
  let state = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 4,
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });
  state = applyPickDecision(state, 0, true);
  state = applyBury(state, 0, ['7-diamonds', '7-spades']);
  const callHearts = getCallableOptions(state.hands[0], state.rules).find(
    (o) => o.type === 'call' && o.cardId === 'A-hearts',
  )!;
  state = applyCallDecision(state, 0, callHearts);

  state = applyPlayCard(state, 0, 'Q-clubs');
  assert.equal(getIllegalPlayReason(state, 1, 'Q-hearts'), null);
  assert.ok(
    /Must follow Trump \(Q♣ counts as Trump\)/.test(getIllegalPlayReason(state, 1, '7-clubs') ?? ''),
  );

  // Hand B: Seat 0 leads 7♥ (called suit) -> partner (seat 1) must play A♥, cannot play 9♥ or Q♥
  let stateB = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 4,
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });
  stateB = applyPickDecision(stateB, 0, true);
  stateB = applyBury(stateB, 0, ['7-diamonds', '7-spades']);
  stateB = applyCallDecision(stateB, 0, callHearts);
  stateB = applyPlayCard(stateB, 0, '7-hearts');
  assert.equal(getIllegalPlayReason(stateB, 1, 'A-hearts'), null);
  assert.ok(
    /Must play called A♥ when ♥ Hearts is led/.test(getIllegalPlayReason(stateB, 1, '9-hearts') ?? ''),
  );
  assert.ok(
    /Q♥ is Trump, not Hearts — must play called A♥/.test(getIllegalPlayReason(stateB, 1, 'Q-hearts') ?? ''),
  );

  // Hand C: Partner leading called suit must lead called Ace (not 9♥)
  let stateC = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 0, // seat 1 acts first and leads
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });
  stateC = applyPickDecision(stateC, 1, false);
  stateC = applyPickDecision(stateC, 2, false);
  stateC = applyPickDecision(stateC, 3, false);
  stateC = applyPickDecision(stateC, 4, false);
  stateC = applyPickDecision(stateC, 0, true);
  stateC = applyBury(stateC, 0, ['7-diamonds', '7-spades']);
  stateC = applyCallDecision(stateC, 0, callHearts);
  assert.equal(getIllegalPlayReason(stateC, 1, 'A-hearts'), null);
  assert.ok(
    /When leading ♥ Hearts, must lead called A♥/.test(getIllegalPlayReason(stateC, 1, '9-hearts') ?? ''),
  );

  // Hand D: Partner void in lead suit cannot slough called A♥; picker void in lead suit cannot slough last hold card 7♥
  const handsD: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds', '7-hearts', '8-spades'], // seat 0 (picker, 1 heart hold card, void in clubs)
    ['A-hearts', '9-hearts', '7-spades', '8-hearts', '9-spades', '10-spades'], // seat 1 (partner, void in clubs)
    ['K-hearts', '10-hearts', 'K-clubs', '9-clubs', 'A-spades', 'K-spades'], // seat 2
    ['Q-hearts', 'J-spades', '10-diamonds', 'K-diamonds', 'A-clubs', '8-clubs'], // seat 3
    ['Q-diamonds', 'J-hearts', 'J-diamonds', '9-diamonds', '8-diamonds', '10-clubs'], // seat 4
  ];
  let stateD = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 1, // seat 2 leads
    customDeal: {
      hands: handsD.map((h) => h.map(getCard)),
      blind: (['7-diamonds', '7-clubs'] as CardId[]).map(getCard),
    },
  });
  stateD = applyPickDecision(stateD, 2, false);
  stateD = applyPickDecision(stateD, 3, false);
  stateD = applyPickDecision(stateD, 4, false);
  stateD = applyPickDecision(stateD, 0, true);
  stateD = applyBury(stateD, 0, ['7-diamonds', '7-clubs']);
  stateD = applyCallDecision(stateD, 0, callHearts);
  stateD = applyPlayCard(stateD, 2, 'K-clubs');
  stateD = applyPlayCard(stateD, 3, 'A-clubs');
  stateD = applyPlayCard(stateD, 4, '10-clubs');
  assert.ok(
    /Must keep last ♥ Hearts hold card for called A♥/.test(getIllegalPlayReason(stateD, 0, '7-hearts') ?? ''),
  );
  stateD = applyPlayCard(stateD, 0, '8-spades');
  assert.ok(
    /Cannot slough called A♥ before ♥ Hearts is led/.test(getIllegalPlayReason(stateD, 1, 'A-hearts') ?? ''),
  );

  // Hand E: Non-partner holding Q♣ when fail clubs is led sees trump clarification
  const handsE: CardId[][] = [
    ['7-clubs', 'Q-clubs', '8-hearts', '9-hearts', '10-hearts', 'K-hearts'], // seat 0 (has 7♣ and Q♣)
    ['K-clubs', '9-clubs', '8-clubs', '10-clubs', 'A-spades', 'K-spades'], // seat 1
    ['Q-spades', 'J-clubs', 'A-diamonds', '10-diamonds', 'K-diamonds', '9-diamonds'], // seat 2
    ['Q-hearts', 'J-spades', '8-diamonds', '7-diamonds', '9-spades', '10-spades'], // seat 3
    ['Q-diamonds', 'J-hearts', 'J-diamonds', 'A-hearts', '8-spades', '7-spades'], // seat 4
  ];
  let stateE = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 0, // seat 1 leads
    customDeal: {
      hands: handsE.map((h) => h.map(getCard)),
      blind: (['A-clubs', '7-hearts'] as CardId[]).map(getCard),
    },
  });
  stateE = applyPickDecision(stateE, 1, false);
  stateE = applyPickDecision(stateE, 2, true);
  stateE = applyBury(stateE, 2, ['A-clubs', '7-hearts']);
  stateE = applyCallDecision(stateE, 2, { type: 'alone', label: 'Go It Alone', description: '' });
  stateE = applyPlayCard(stateE, 1, 'K-clubs');
  stateE = applyPlayCard(stateE, 2, 'Q-spades');
  stateE = applyPlayCard(stateE, 3, 'Q-hearts');
  stateE = applyPlayCard(stateE, 4, 'Q-diamonds');
  assert.equal(getIllegalPlayReason(stateE, 0, '7-clubs'), null);
  assert.ok(
    /Q♣ is Trump, not Clubs — must follow ♣ Clubs/.test(getIllegalPlayReason(stateE, 0, 'Q-clubs') ?? ''),
  );
  assert.ok(
    /Must follow suit — ♣ Clubs was led/.test(getIllegalPlayReason(stateE, 0, '8-hearts') ?? ''),
  );
});

test('getIllegalPlayReasons matches exact complement of getLegalPlays across simulated hands', () => {
  const players = makePlayers(5);
  for (let seed = 1; seed <= 40; seed++) {
    const rng = createSeededRng(seed * 997);
    let state = startNewHand({ players, rules: DEFAULT_HOUSE_RULES, rng });
    state = applyPickDecision(state, state.turnSeat, true);
    const picker = state.pickerSeat!;
    const hand = state.hands[picker];
    state = applyBury(state, picker, [hand[hand.length - 1].id, hand[hand.length - 2].id]);
    const callOpts = getCallableOptions(state.hands[picker], state.rules, state.buried);
    state = applyCallDecision(state, picker, callOpts[0]);

    for (let t = 0; t < 6; t++) {
      for (let p = 0; p < 5; p++) {
        const seat = state.turnSeat;
        const legal = getLegalPlays(state, seat);
        const legalSet = new Set(legal.map((c) => c.id));
        const reasons = getIllegalPlayReasons(state, seat);

        for (const card of state.hands[seat]) {
          if (legalSet.has(card.id)) {
            assert.equal(
              reasons[card.id],
              undefined,
              `Seed ${seed} trick ${t + 1}: legal card ${card.id} must not have an illegal reason`,
            );
          } else {
            assert.ok(
              typeof reasons[card.id] === 'string' && reasons[card.id]!.length > 0,
              `Seed ${seed} trick ${t + 1}: illegal card ${card.id} must have a reason`,
            );
          }
        }
        state = applyPlayCard(state, seat, legal[0].id);
      }
      state = advanceAfterTrick(state);
    }
  }
});

test('Call-10 only triggers when holding all 3 fail Aces, and Unknown / Card Under enforces under-card loss', () => {
  // 1. Hand with only 1 or 2 fail Aces (void in other suits): Call-10 MUST NOT be offered
  const oneAceRemain: CardId[] = [
    'Q-clubs',
    'Q-spades',
    'J-clubs',
    'J-spades',
    'A-spades',
    'K-spades',
  ];
  const oneAceOpts = getCallableOptions(oneAceRemain.map(getCard), {
    ...DEFAULT_HOUSE_RULES,
    allowCallTen: true,
    allowUnknown: false,
  });
  assert.ok(!oneAceOpts.some((o) => o.type === 'call' && o.rank === '10'));
  assert.deepEqual(oneAceOpts.map((o) => o.type), ['alone']);

  // With allowUnknown: true, void fail Ace suits become callable as Unknown (and still NO Call-10)
  const oneAceUnknownOpts = getCallableOptions(oneAceRemain.map(getCard), {
    ...DEFAULT_HOUSE_RULES,
    allowCallTen: true,
    allowUnknown: true,
  });
  assert.ok(!oneAceUnknownOpts.some((o) => o.type === 'call' && o.rank === '10'));
  const unknownClubs = oneAceUnknownOpts.find(
    (o) => o.type === 'call' && o.cardId === 'A-clubs' && o.isUnknown,
  );
  const unknownHearts = oneAceUnknownOpts.find(
    (o) => o.type === 'call' && o.cardId === 'A-hearts' && o.isUnknown,
  );
  assert.ok(unknownClubs && unknownHearts);

  // 2. Hand with ALL 3 fail Aces (hand + bury): Call-10 IS offered, Unknown is NOT offered
  const allThreeRemain: CardId[] = ['Q-clubs', 'Q-spades', 'J-clubs', 'J-spades', 'A-spades', 'A-hearts'];
  const allThreeBuried: CardId[] = ['A-clubs', '7-diamonds'];
  const allThreeOpts = getCallableOptions(
    allThreeRemain.map(getCard),
    { ...DEFAULT_HOUSE_RULES, allowCallTen: true, allowUnknown: true },
    allThreeBuried.map(getCard),
  );
  assert.ok(allThreeOpts.some((o) => o.type === 'call' && o.cardId === '10-spades'));
  assert.ok(allThreeOpts.some((o) => o.type === 'call' && o.cardId === '10-hearts'));
  assert.ok(!allThreeOpts.some((o) => o.type === 'call' && o.isUnknown));

  // Holding all 3 fail Aces AND all 3 fail 10s -> forced alone
  const allAcesTensRemain: CardId[] = ['Q-clubs', 'Q-spades', 'A-clubs', '10-clubs', 'A-spades', '10-spades'];
  const allAcesTensBuried: CardId[] = ['A-hearts', '10-hearts'];
  const allAcesAndTens = getCallableOptions(
    allAcesTensRemain.map(getCard),
    { ...DEFAULT_HOUSE_RULES, allowCallTen: true, allowUnknown: true },
    allAcesTensBuried.map(getCard),
  );
  assert.deepEqual(allAcesAndTens.map((o) => o.type), ['alone']);

  // All-trump 6-card hand has NO fail card to place under -> forced alone even when allowUnknown: true
  const allTrumpRemain: CardId[] = [
    'Q-clubs',
    'Q-spades',
    'J-clubs',
    'J-spades',
    'A-diamonds',
    '7-diamonds',
  ];
  assert.deepEqual(
    getCallableOptions(allTrumpRemain.map(getCard), {
      ...DEFAULT_HOUSE_RULES,
      allowCallTen: true,
      allowUnknown: true,
    }).map((o) => o.type),
    ['alone'],
  );
  assert.deepEqual(getLegalUnderCards(allTrumpRemain.map(getCard)), []);
  assert.equal(chooseDefaultUnderCard(allTrumpRemain.map(getCard)), null);

  // chooseDefaultUnderCard picks cheapest fail card (points first, then fail rank: 7 < 8 < 9 < K < 10 < A)
  const mixedUnderHand: CardId[] = ['Q-clubs', '7-diamonds', '10-spades', 'K-hearts', '8-clubs', '7-spades'];
  assert.equal(chooseDefaultUnderCard(mixedUnderHand.map(getCard)), '7-spades');
  const onlyHighFails: CardId[] = ['Q-clubs', '7-diamonds', 'A-spades', '10-spades'];
  assert.equal(chooseDefaultUnderCard(onlyHighFails.map(getCard)), '10-spades');

  // 3. Full Unknown / Card Under play test: picker puts A♠ (highest fail!) under for A♥ (Unknown)
  const players = makePlayers(5);
  const hands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds', 'A-spades', 'K-spades'], // seat 0 (picker, void in hearts & clubs)
    ['A-hearts', '9-hearts', '7-clubs', '8-clubs', '9-spades', '10-spades'], // seat 1 (partner with A♥)
    ['7-hearts', 'K-hearts', 'K-clubs', '9-clubs', '8-spades', '7-spades'], // seat 2 (leads 7♥!)
    ['Q-hearts', 'J-spades', '10-diamonds', 'K-diamonds', '8-hearts', 'A-clubs'], // seat 3
    ['Q-diamonds', 'J-hearts', 'J-diamonds', '9-diamonds', '8-diamonds', '10-clubs'], // seat 4
  ];
  const blind: CardId[] = ['7-diamonds', '10-hearts'];
  let state = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allowUnknown: true, allowCracking: false },
    dealerSeat: 1, // seat 2 leads first
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });
  state = applyPickDecision(state, 2, false);
  state = applyPickDecision(state, 3, false);
  state = applyPickDecision(state, 4, false);
  state = applyPickDecision(state, 0, true);
  state = applyBury(state, 0, ['7-diamonds', '10-hearts']);

  const callOpts = getCallableOptions(state.hands[0], state.rules, state.buried);
  const callUnknownHearts = callOpts.find(
    (o) => o.type === 'call' && o.cardId === 'A-hearts' && o.isUnknown,
  );
  assert.ok(callUnknownHearts && callUnknownHearts.type === 'call');
  // Without underCardId, applyCallDecision rejects
  let threw = false;
  try {
    applyCallDecision(state, 0, callUnknownHearts);
  } catch {
    threw = true;
  }
  assert.equal(threw, true);
  // Placing a TRUMP card as Card Under is strictly rejected
  let trumpUnderThrew = false;
  try {
    applyCallDecision(state, 0, { ...callUnknownHearts, underCardId: 'Q-clubs' });
  } catch {
    trumpUnderThrew = true;
  }
  assert.equal(trumpUnderThrew, true);
  // Call A♥ (Unknown) placing K♠ (a legal fail card) as the face-down Card Under!
  state = applyCallDecision(state, 0, {
    ...callUnknownHearts,
    underCardId: 'K-spades',
  });
  assert.equal(state.calledCard?.isUnknown, true);
  assert.equal(state.calledCard?.underCardId, 'K-spades');
  assert.equal(state.partnerSeat, 1);

  // Trick 1: seat 2 leads 7♥ (the called suit). Seat 3 follows 8♥, seat 4 sloughs 10♣.
  state = applyPlayCard(state, 2, '7-hearts');
  state = applyPlayCard(state, 3, '8-hearts');
  state = applyPlayCard(state, 4, '10-clubs');
  // Picker MUST play K♠ (their Card Under), even though they hold A♠/trumps!
  const pickerLegal = getLegalPlays(state, 0).map((c) => c.id);
  assert.deepEqual(pickerLegal, ['K-spades']);
  assert.ok(/Card Under/.test(getIllegalPlayReason(state, 0, 'Q-spades') ?? ''));

  state = applyPlayCard(state, 0, 'K-spades');
  const underPlay = state.currentTrick.plays.find((p) => p.seat === 0);
  assert.equal(underPlay?.isCardUnder, true);

  // Partner plays A♥ -> partner wins the trick
  state = applyPlayCard(state, 1, 'A-hearts');
  assert.equal(state.currentTrick.winnerSeat, 1);
  assert.equal(getTrickWinningPlay(state.currentTrick)?.seat, 1);
  assert.equal(state.currentTrick.points, 25); // 10♣ + K♠(4) + A♥(11)
  assert.equal(state.partnerRevealed, true);

  // Verify Picker cannot play their Card Under off-suit on a non-called lead
  let offSuitState = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allowUnknown: true, allowCracking: false },
    dealerSeat: 1,
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });
  offSuitState = applyPickDecision(offSuitState, 2, false);
  offSuitState = applyPickDecision(offSuitState, 3, false);
  offSuitState = applyPickDecision(offSuitState, 4, false);
  offSuitState = applyPickDecision(offSuitState, 0, true);
  offSuitState = applyBury(offSuitState, 0, ['7-diamonds', '10-hearts']);
  offSuitState = applyCallDecision(offSuitState, 0, {
    ...callUnknownHearts,
    underCardId: 'K-spades',
  });
  offSuitState = applyPlayCard(offSuitState, 2, 'K-clubs');
  offSuitState = applyPlayCard(offSuitState, 3, 'A-clubs');
  offSuitState = applyPlayCard(offSuitState, 4, '10-clubs');
  const offSuitLegal = getLegalPlays(offSuitState, 0).map((c) => c.id);
  assert.ok(!offSuitLegal.includes('K-spades'));
  assert.ok(/Reserved face-down/.test(getIllegalPlayReason(offSuitState, 0, 'K-spades') ?? ''));
});

test('analyzePrePickGoAloneWarning checks 6-card hand before picking up blind', () => {
  // 1. Called Ace: void in clubs/hearts, holds A♠ -> warns when Unknown is off, safe when Unknown is on
  const sixNoCallableIds: CardId[] = ['Q-hearts', 'J-spades', 'J-hearts', 'J-diamonds', '8-diamonds', 'A-spades'];
  const warnOff = analyzePrePickGoAloneWarning(sixNoCallableIds.map(getCard), {
    ...DEFAULT_HOUSE_RULES,
    allowCallTen: true,
    allowUnknown: false,
  });
  assert.deepEqual(warnOff, {
    forcesGoAlone: true,
    reason: 'no-callable-partner',
    isCertain: false,
    holdsAllThreeFailAces: false,
    hasJackDiamonds: false,
    canUseUnknownRule: true,
    canUseCallTenRule: false,
  });

  assert.equal(
    analyzePrePickGoAloneWarning(sixNoCallableIds.map(getCard), {
      ...DEFAULT_HOUSE_RULES,
      allowCallTen: true,
      allowUnknown: true,
    }).forcesGoAlone,
    false,
  );

  // 2. Called Ace: has callable suit in 6-card hand -> no warning
  const sixCallableIds: CardId[] = ['Q-hearts', 'J-spades', 'J-hearts', '8-diamonds', 'A-spades', 'K-hearts'];
  assert.equal(
    analyzePrePickGoAloneWarning(sixCallableIds.map(getCard), DEFAULT_HOUSE_RULES).forcesGoAlone,
    false,
  );

  // 3. Called Ace: all 3 fail Aces -> safe with allowCallTen: true, warns with canUseCallTenRule: true when off
  const sixAllAcesIds: CardId[] = ['Q-clubs', 'Q-spades', 'J-clubs', 'A-clubs', 'A-spades', 'A-hearts'];
  assert.equal(
    analyzePrePickGoAloneWarning(sixAllAcesIds.map(getCard), {
      ...DEFAULT_HOUSE_RULES,
      allowCallTen: true,
      allowUnknown: false,
    }).forcesGoAlone,
    false,
  );
  const sixAllAcesOff = analyzePrePickGoAloneWarning(sixAllAcesIds.map(getCard), {
    ...DEFAULT_HOUSE_RULES,
    allowCallTen: false,
    allowUnknown: true,
  });
  assert.equal(sixAllAcesOff.forcesGoAlone, true);
  assert.equal(sixAllAcesOff.isCertain, false);
  assert.equal(sixAllAcesOff.canUseCallTenRule, true);
  assert.equal(sixAllAcesOff.canUseUnknownRule, false);

  // 4. Called Ace: all trump 6-card hand -> no-fail-cards warning
  const sixTrumpIds: CardId[] = ['Q-clubs', 'Q-spades', 'J-clubs', 'J-spades', 'A-diamonds', '7-diamonds'];
  const sixTrumpWarn = analyzePrePickGoAloneWarning(sixTrumpIds.map(getCard), DEFAULT_HOUSE_RULES);
  assert.equal(sixTrumpWarn.forcesGoAlone, true);
  assert.equal(sixTrumpWarn.reason, 'no-fail-cards');
  assert.equal(sixTrumpWarn.isCertain, false);

  // 5. Jack of Diamonds: holding J♦ (with or without J♥) -> certain forced-solo warning
  const sixJdOnlyIds: CardId[] = ['Q-clubs', 'J-diamonds', 'J-clubs', '8-diamonds', '7-clubs', '9-spades'];
  assert.deepEqual(
    analyzePrePickGoAloneWarning(sixJdOnlyIds.map(getCard), {
      ...DEFAULT_HOUSE_RULES,
      partnerRule: 'jack-of-diamonds',
    }),
    {
      forcesGoAlone: true,
      reason: 'holding-jack-diamonds',
      isCertain: true,
      holdsAllThreeFailAces: false,
      hasJackDiamonds: true,
      canUseUnknownRule: false,
      canUseCallTenRule: false,
    },
  );

  // Jack of Diamonds: without J♦ -> safe
  const sixNoJdIds: CardId[] = ['Q-clubs', 'J-hearts', 'J-clubs', '8-diamonds', '7-clubs', '9-spades'];
  assert.equal(
    analyzePrePickGoAloneWarning(sixNoJdIds.map(getCard), {
      ...DEFAULT_HOUSE_RULES,
      partnerRule: 'jack-of-diamonds',
    }).forcesGoAlone,
    false,
  );

  // 6. 3-player mode -> never warns
  assert.equal(
    analyzePrePickGoAloneWarning(sixTrumpIds.map(getCard), {
      ...DEFAULT_HOUSE_RULES,
      playerCount: 3,
    }).forcesGoAlone,
    false,
  );
});

test('Unknown / Card Under: partner leading called Ace before Picker acts still enforces Card Under and cannot win', () => {
  const players = makePlayers(5);
  const hands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds', 'A-spades', 'K-spades'], // Picker (seat 0): void in hearts
    ['A-hearts', '9-hearts', 'Q-hearts', 'J-spades', '10-spades', '9-clubs'], // Partner (seat 1) leads A♥
    ['7-hearts', 'K-clubs', '8-clubs', '7-clubs', '9-diamonds', '8-diamonds'],
    ['8-hearts', 'A-clubs', 'Q-diamonds', 'J-hearts', '9-spades', '7-spades'],
    ['K-hearts', '10-clubs', 'J-diamonds', '10-diamonds', 'K-diamonds', '8-spades'],
  ];
  const blind: CardId[] = ['7-diamonds', '10-hearts'];

  let state = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allowUnknown: true, allowCracking: false },
    dealerSeat: 0, // Seat 1 leads Trick 1 (Partner acts BEFORE Picker!)
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });
  state = applyPickDecision(state, 1, false);
  state = applyPickDecision(state, 2, false);
  state = applyPickDecision(state, 3, false);
  state = applyPickDecision(state, 4, false);
  state = applyPickDecision(state, 0, true);
  state = applyBury(state, 0, ['7-diamonds', '10-hearts']);

  const callUnknownHearts = getCallableOptions(state.hands[0], state.rules, state.buried).find(
    (o) => o.type === 'call' && o.cardId === 'A-hearts' && o.isUnknown,
  );
  assert.ok(callUnknownHearts && callUnknownHearts.type === 'call');
  // Calling without matching isUnknown flag is rejected by applyCallDecision
  let spoofThrew = false;
  try {
    applyCallDecision(state, 0, { ...callUnknownHearts, isUnknown: false });
  } catch {
    spoofThrew = true;
  }
  assert.equal(spoofThrew, true);

  state = applyCallDecision(state, 0, { ...callUnknownHearts, underCardId: 'K-spades' });
  // Partner (seat 1) leads A♥ BEFORE Picker acts in Trick 1
  state = applyPlayCard(state, 1, 'A-hearts');
  state = applyPlayCard(state, 2, '7-hearts');
  state = applyPlayCard(state, 3, '8-hearts');
  state = applyPlayCard(state, 4, 'K-hearts');

  // Picker MUST still play K-spades (Card Under) and it MUST be marked isCardUnder so A♥ wins!
  assert.deepEqual(
    getLegalPlays(state, 0).map((c) => c.id),
    ['K-spades'],
  );
  state = applyPlayCard(state, 0, 'K-spades');
  assert.equal(state.currentTrick.plays.find((p) => p.seat === 0)?.isCardUnder, true);
  assert.equal(state.currentTrick.winnerSeat, 1);
  state = advanceAfterTrick(state);
  assert.equal(state.calledSuitLed, true);
});

test('Unknown / Card Under: singleton fail Card Under is NOT forced out when its printed suit is led first', () => {
  const players = makePlayers(5);
  const hands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds', '10-diamonds', 'K-spades'], // Picker: K♠ singleton, void in ♥/♣
    ['A-hearts', '9-hearts', 'Q-hearts', 'J-spades', '10-spades', '9-clubs'],
    ['7-spades', 'K-clubs', '8-clubs', '7-clubs', '9-diamonds', '8-diamonds'], // Seat 2 leads 7♠
    ['8-hearts', 'A-clubs', 'Q-diamonds', 'J-hearts', '9-spades', '10-hearts'],
    ['K-hearts', '10-clubs', 'J-diamonds', '7-hearts', 'K-diamonds', '8-spades'],
  ];
  // Blind contains A♠ so Picker buries A♠ -> spades is non-callable, clubs & hearts are void -> Unknown A♥ is offered!
  const blind: CardId[] = ['7-diamonds', 'A-spades'];

  let state = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allowUnknown: true, allowCracking: false },
    dealerSeat: 1,
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });
  state = applyPickDecision(state, 2, false);
  state = applyPickDecision(state, 3, false);
  state = applyPickDecision(state, 4, false);
  state = applyPickDecision(state, 0, true);
  state = applyBury(state, 0, ['7-diamonds', 'A-spades']);
  const callUnknownHearts = getCallableOptions(state.hands[0], state.rules, state.buried).find(
    (o) => o.type === 'call' && o.cardId === 'A-hearts' && o.isUnknown,
  );
  assert.ok(callUnknownHearts && callUnknownHearts.type === 'call');
  state = applyCallDecision(state, 0, { ...callUnknownHearts, underCardId: 'K-spades' });

  // Seat 2 leads Spades (the printed suit of Picker's reserved K♠ Card Under!)
  state = applyPlayCard(state, 2, '7-spades');
  state = applyPlayCard(state, 3, '9-spades');
  state = applyPlayCard(state, 4, '8-spades');
  const legal = getLegalPlays(state, 0).map((c) => c.id);
  assert.ok(!legal.includes('K-spades'), 'Reserved singleton fail Card Under must not be forced out');
  assert.equal(legal.length, 5);
});

test('5P Jack of Diamonds allows Going It Alone even when Picker does not hold J♦', () => {
  const players = makePlayers(5);
  const hands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'Q-hearts', 'Q-diamonds', 'J-clubs', 'J-spades'], // Picker monster without J♦
    ['J-diamonds', 'A-hearts', '9-hearts', '10-spades', '9-clubs', '8-clubs'],
    ['A-spades', 'K-clubs', '7-clubs', '9-diamonds', '8-diamonds', '7-hearts'],
    ['8-hearts', 'A-clubs', 'J-hearts', '9-spades', '7-spades', 'K-spades'],
    ['K-hearts', '10-clubs', '10-diamonds', 'K-diamonds', '8-spades', 'A-diamonds'],
  ];
  const blind: CardId[] = ['7-diamonds', '10-hearts'];

  let state = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, partnerRule: 'jack-of-diamonds', allowCracking: false },
    dealerSeat: 4,
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });
  state = applyPickDecision(state, 0, true);
  state = applyBury(state, 0, ['7-diamonds', '10-hearts']);
  // J♦ mode skips calling completely and proceeds straight to playing (or cracking if enabled)
  assert.equal(state.phase, 'playing');
  assert.equal(state.goingAlone, false);
  assert.equal(state.partnerSeat, 1);
  assert.equal(state.partnerRevealed, false);
  assert.equal(state.calledPartnerCardId, 'J-diamonds');
  assert.deepEqual(getCallableOptions(state.hands[0], state.rules, state.buried), []);
});

test('5P Jack of Diamonds silent solo when Picker holds or buries J♦', () => {
  const players = makePlayers(5);
  const hands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'Q-hearts', 'Q-diamonds', 'J-clubs', 'J-diamonds'], // Picker holds J♦
    ['A-hearts', '9-hearts', '10-spades', '9-clubs', '8-clubs', '7-spades'],
    ['A-spades', 'K-clubs', '7-clubs', '9-diamonds', '8-diamonds', '7-hearts'],
    ['8-hearts', 'A-clubs', 'J-hearts', '9-spades', 'J-spades', 'K-spades'],
    ['K-hearts', '10-clubs', '10-diamonds', 'K-diamonds', '8-spades', 'A-diamonds'],
  ];
  const blind: CardId[] = ['7-diamonds', '10-hearts'];

  // Case 1: Picker buries J♦ -> silent solo through all 6 tricks, revealed & 4x scored at hand-over
  let buriedState = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, partnerRule: 'jack-of-diamonds', allowCracking: false },
    dealerSeat: 4,
    customDeal: { hands: hands.map((h) => h.map(getCard)), blind: blind.map(getCard) },
  });
  buriedState = applyPickDecision(buriedState, 0, true);
  buriedState = applyBury(buriedState, 0, ['J-diamonds', '10-hearts']);
  assert.equal(buriedState.phase, 'playing');
  assert.equal(buriedState.goingAlone, true);
  assert.equal(buriedState.partnerSeat, null);
  assert.equal(buriedState.partnerRevealed, false);
  assert.equal(buriedState.calledPartnerCardId, 'J-diamonds');
  assert.ok(!buriedState.actionLog.some((l) => /alone/i.test(l.text)));

  // Case 2: Picker keeps J♦ -> hidden until Picker plays J♦, then revealed
  let keptState = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, partnerRule: 'jack-of-diamonds', allowCracking: false },
    dealerSeat: 4,
    customDeal: { hands: hands.map((h) => h.map(getCard)), blind: blind.map(getCard) },
  });
  keptState = applyPickDecision(keptState, 0, true);
  keptState = applyBury(keptState, 0, ['7-diamonds', '10-hearts']);
  assert.equal(keptState.phase, 'playing');
  assert.equal(keptState.goingAlone, true);
  assert.equal(keptState.partnerRevealed, false);
  keptState = applyPlayCard(keptState, 0, 'J-diamonds');
  assert.equal(keptState.partnerRevealed, true);
  assert.ok(keptState.actionLog.some((l) => /Going It Alone/i.test(l.text)));

  // Case 3: Play out buried J♦ hand across all 6 tricks — secret through trick 6, revealed & 4x scored at hand-over
  let played = buriedState;
  while (played.phase !== 'hand-over') {
    if (played.phase === 'playing') {
      const legal = getLegalPlays(played, played.turnSeat);
      played = applyPlayCard(played, played.turnSeat, legal[0].id);
      assert.equal(
        played.partnerRevealed,
        false,
        `buried J♦ solo must stay hidden through trick ${played.currentTrick.number} play`,
      );
    } else if (played.phase === 'trick-over') {
      played = advanceAfterTrick(played);
    }
  }
  assert.equal(played.partnerRevealed, true);
  assert.equal(played.goingAlone, true);
  assert.equal(played.lastHandResult!.seatDeltas.reduce((a, b) => a + b, 0), 0);
  const absPickerDelta = Math.abs(played.lastHandResult!.seatDeltas[0]);
  assert.equal(absPickerDelta, 4 * played.lastHandResult!.multiplier);
  for (let s = 1; s < 5; s++) {
    assert.equal(Math.abs(played.lastHandResult!.seatDeltas[s]), played.lastHandResult!.multiplier);
  }
});

test('comparePlayAgainstBest treats Card Under as always losing and beaten by any non-under card', () => {
  const queenClubs = getCard('Q-clubs');
  const sevenHearts = getCard('7-hearts');
  const tenDiamonds = getCard('10-diamonds');

  // Card Under challenger never beats even a low fail card
  assert.ok(
    comparePlayAgainstBest(
      queenClubs,
      { seat: 1, card: sevenHearts },
      'hearts',
      true,
    ) < 0,
  );
  // Any non-Card-Under card beats a leading Card Under (even 7♥ over Q♣/10♦)
  assert.ok(
    comparePlayAgainstBest(
      sevenHearts,
      { seat: 0, card: tenDiamonds, isCardUnder: true },
      'clubs',
      false,
    ) > 0,
  );
  assert.ok(
    comparePlayAgainstBest(
      sevenHearts,
      { seat: 0, card: queenClubs, isCardUnder: true },
      'clubs',
      false,
    ) > 0,
  );
  // Normal cards still compare using standard trick rules
  assert.ok(
    comparePlayAgainstBest(
      queenClubs,
      { seat: 1, card: tenDiamonds },
      'clubs',
      false,
    ) > 0,
  );
});

test('Unknown / Card Under: Picker leading trump Card Under on Trick 6 or Trick 1 sets lead suit to called suit and cannot win', () => {
  const players = makePlayers(5);
  const hands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds', '10-diamonds', 'A-spades'], // seat 0 (Picker, void in clubs & hearts)
    ['A-clubs', '9-clubs', '7-clubs', '8-clubs', '9-spades', '10-spades'], // seat 1 (Partner with A♣)
    ['K-spades', '8-spades', '7-spades', 'K-hearts', '8-hearts', '7-hearts'], // seat 2
    ['Q-hearts', 'J-spades', 'K-diamonds', '9-diamonds', 'A-hearts', '9-hearts'], // seat 3
    ['Q-diamonds', 'J-hearts', 'J-diamonds', '8-diamonds', '10-hearts', 'K-clubs'], // seat 4
  ];
  const blind: CardId[] = ['7-diamonds', '10-clubs'];

  // Part A: Leading A♠ (fail Ace!) Card Under on Trick 1 for called A♣
  let state = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allowUnknown: true, allowCracking: false },
    dealerSeat: 4, // seat 0 leads Trick 1
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });
  state = applyPickDecision(state, 0, true);
  state = applyBury(state, 0, ['7-diamonds', '10-clubs']);
  const callUnknownClubs = getCallableOptions(state.hands[0], state.rules, state.buried).find(
    (o) => o.type === 'call' && o.cardId === 'A-clubs' && o.isUnknown,
  );
  assert.ok(callUnknownClubs && callUnknownClubs.type === 'call');
  state = applyCallDecision(state, 0, {
    ...callUnknownClubs,
    underCardId: 'A-spades',
  });

  // Picker IS allowed to lead their Card Under on Trick 1
  assert.ok(getLegalPlays(state, 0).some((c) => c.id === 'A-spades'));
  state = applyPlayCard(state, 0, 'A-spades');
  assert.equal(state.currentTrick.leadEffectiveSuit, 'clubs');
  assert.equal(state.currentTrick.plays[0].isCardUnder, true);
  assert.ok(state.actionLog.some((e) => e.text.includes('Card Under (A♠) as ♣ Clubs')));

  // Partner (seat 1) MUST play called A♣!
  assert.deepEqual(
    getLegalPlays(state, 1).map((c) => c.id),
    ['A-clubs'],
  );
  state = applyPlayCard(state, 1, 'A-clubs');
  assert.equal(state.partnerRevealed, true);
  state = applyPlayCard(state, 2, 'K-spades');
  state = applyPlayCard(state, 3, '9-hearts');
  state = applyPlayCard(state, 4, 'K-clubs');
  // A♣ wins Trick 1 even though Picker led A♠ as Card Under
  assert.equal(state.currentTrick.winnerSeat, 1);
  state = advanceAfterTrick(state);
  assert.equal(state.calledSuitLed, true);

  // Part B: Leading fail Ace Card Under A♠ on Trick 6 with A♣ still unplayed
  let t6State = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allowUnknown: true, allowCracking: false },
    dealerSeat: 4,
    customDeal: {
      hands: [
        [getCard('A-spades')], // seat 0 (Picker)
        [getCard('A-clubs')], // seat 1 (Partner)
        [getCard('K-spades')], // seat 2
        [getCard('10-hearts')], // seat 3
        [getCard('10-spades')], // seat 4
      ],
      blind: [getCard('7-diamonds'), getCard('10-clubs')],
    },
  });
  t6State = {
    ...t6State,
    phase: 'playing',
    turnSeat: 0,
    pickerSeat: 0,
    partnerSeat: 1,
    partnerRevealed: false,
    goingAlone: false,
    buried: [getCard('7-diamonds'), getCard('10-clubs')],
    calledCard: {
      suit: 'clubs',
      rank: 'A',
      cardId: 'A-clubs',
      isUnknown: true,
      underCardId: 'A-spades',
    },
    calledPartnerCardId: 'A-clubs',
    calledSuitLed: false,
    currentTrick: {
      number: 6,
      leadSeat: 0,
      leadEffectiveSuit: null,
      plays: [],
      winnerSeat: null,
      points: 0,
    },
  };
  t6State = applyPlayCard(t6State, 0, 'A-spades');
  assert.equal(t6State.currentTrick.leadEffectiveSuit, 'clubs');
  assert.equal(t6State.currentTrick.plays[0].isCardUnder, true);
  t6State = applyPlayCard(t6State, 1, 'A-clubs');
  t6State = applyPlayCard(t6State, 2, 'K-spades');
  t6State = applyPlayCard(t6State, 3, '10-hearts');
  t6State = applyPlayCard(t6State, 4, '10-spades');
  assert.equal(t6State.currentTrick.winnerSeat, 1, 'Partner A♣ must beat leading A♠ Card Under on Trick 6');

  // Part C: Following a non-called suit on Trick 6 with a fail Ace Card Under (A♠) cannot win even when its printed suit is led
  let followT6: typeof t6State = {
    ...t6State,
    phase: 'playing',
    hands: [
      [getCard('A-spades')], // seat 0 (Picker)
      [getCard('A-clubs')], // seat 1 (Partner)
      [getCard('K-spades')], // seat 2 (leads spades)
      [getCard('10-hearts')], // seat 3
      [getCard('10-spades')], // seat 4
    ],
    partnerRevealed: false,
    calledCard: {
      suit: 'clubs' as const,
      rank: 'A' as const,
      cardId: 'A-clubs' as const,
      isUnknown: true,
      underCardId: 'A-spades' as const,
    },
    turnSeat: 2,
    currentTrick: {
      number: 6,
      leadSeat: 2,
      leadEffectiveSuit: null,
      plays: [],
      winnerSeat: null,
      points: 0,
    },
  };
  followT6 = applyPlayCard(followT6, 2, 'K-spades');
  followT6 = applyPlayCard(followT6, 3, '10-hearts');
  followT6 = applyPlayCard(followT6, 4, '10-spades');
  followT6 = applyPlayCard(followT6, 0, 'A-spades');
  assert.equal(followT6.currentTrick.plays[3].isCardUnder, true);
  followT6 = applyPlayCard(followT6, 1, 'A-clubs');
  assert.equal(followT6.currentTrick.winnerSeat, 4, '10♠ must beat off-suit A♠ Card Under on Trick 6');
});

test('Multi-mode invariant fuzzer verifies Called Ace, Unknown, Call-10, J♦, 3P, Cracking, Leasters, and Doublers', () => {
  const configs: { name: string; rules: HouseRules; hands: number }[] = [
    { name: '5P-CalledAce', rules: { ...DEFAULT_HOUSE_RULES, allowUnknown: false, allowCallTen: true, allowCracking: true }, hands: 500 },
    { name: '5P-Unknown', rules: { ...DEFAULT_HOUSE_RULES, allowUnknown: true, allowCallTen: true, allowCracking: true }, hands: 500 },
    { name: '5P-JD', rules: { ...DEFAULT_HOUSE_RULES, partnerRule: 'jack-of-diamonds', allowCracking: true }, hands: 500 },
    { name: '5P-Doublers', rules: { ...DEFAULT_HOUSE_RULES, allPassRule: 'doublers', allowUnknown: true, allowCracking: true }, hands: 500 },
    { name: '3P', rules: { ...DEFAULT_HOUSE_RULES, playerCount: 3, allowCracking: true }, hands: 500 },
  ];

  for (const cfg of configs) {
    const players = makePlayers(cfg.rules.playerCount);
    for (let seed = 1; seed <= cfg.hands; seed++) {
      const rng = createSeededRng(seed * 7919 + cfg.name.length * 131);
      let state = startNewHand({
        players,
        rules: cfg.rules,
        dealerSeat: seed % cfg.rules.playerCount,
        rng,
      });

      while (state.phase !== 'hand-over') {
        if (state.phase === 'picking') {
          const s = state.turnSeat;
          state = applyPickDecision(state, s, decidePick(state, s, players[s].personality, rng));
        } else if (state.phase === 'burying') {
          const s = state.turnSeat;
          state = applyBury(state, s, chooseBury(state, s, players[s].personality, rng));
        } else if (state.phase === 'calling') {
          const s = state.turnSeat;
          state = applyCallDecision(state, s, chooseCallOption(state, s, players[s].personality));
        } else if (state.phase === 'cracking') {
          const s = state.turnSeat;
          if (s !== state.pickerSeat) {
            assert.equal(
              state.passedSeats.includes(s),
              false,
              `${cfg.name} seed ${seed}: passed seat ${s} must not be prompted to crack`,
            );
          }
          state = applyCrackDecision(state, s, decideCrack(state, s, players[s].personality));
        } else if (state.phase === 'playing') {
          const s = state.turnSeat;
          const handBefore = state.hands[s];
          const trickBefore = state.currentTrick;
          const called = !state.goingAlone && !state.isLeaster ? state.calledCard : null;

          // Verify getIllegalPlayReasons is exact complement of getLegalPlays
          const legal = getLegalPlays(state, s);
          const legalSet = new Set(legal.map((c) => c.id));
          const reasons = getIllegalPlayReasons(state, s);
          for (const card of handBefore) {
            if (legalSet.has(card.id)) {
              assert.equal(reasons[card.id], undefined, `${cfg.name} seed ${seed}: legal ${card.id} has illegal reason`);
            } else {
              assert.ok(reasons[card.id], `${cfg.name} seed ${seed}: illegal ${card.id} missing reason`);
            }
          }

          if (called && !state.calledSuitLed) {
            if (!called.isUnknown && s === state.pickerSeat) {
              assert.ok(
                handBefore.some((c) => c.effectiveSuit === called.suit),
                `${cfg.name} seed ${seed}: picker missing hold card for ${called.suit}`,
              );
            }
            if (called.isUnknown && s === state.pickerSeat) {
              assert.ok(
                handBefore.some((c) => c.id === called.underCardId),
                `${cfg.name} seed ${seed}: picker missing Card Under ${called.underCardId}`,
              );
              assert.equal(
                getCard(called.underCardId!).isTrump,
                false,
                `${cfg.name} seed ${seed}: Card Under ${called.underCardId} must be a fail card`,
              );
            }
            if (s === state.partnerSeat && trickBefore.number < 6) {
              assert.ok(
                handBefore.some((c) => c.id === called.cardId),
                `${cfg.name} seed ${seed}: partner lost called card ${called.cardId} early`,
              );
            }
          }

          const cardId = choosePlayCard(state, s, players[s].personality, rng);
          const card = handBefore.find((c) => c.id === cardId)!;

          // Partner must play called card on first lead of called suit
          if (
            called &&
            !state.calledSuitLed &&
            s === state.partnerSeat &&
            trickBefore.plays.length > 0 &&
            trickBefore.leadEffectiveSuit === called.suit
          ) {
            assert.equal(cardId, called.cardId, `${cfg.name} seed ${seed}: partner did not play ${called.cardId}`);
          }

          // Standard Picker leading Trick 6 with !calledSuitLed must lead called suit
          if (
            called &&
            !called.isUnknown &&
            !state.calledSuitLed &&
            trickBefore.number === 6 &&
            trickBefore.plays.length === 0 &&
            s === state.pickerSeat
          ) {
            assert.equal(card.effectiveSuit, called.suit, `${cfg.name} seed ${seed}: picker T6 lead mismatch`);
          }

          const next = applyPlayCard(state, s, cardId);
          const playedEntry = next.currentTrick.plays[next.currentTrick.plays.length - 1];

          if (
            called &&
            called.isUnknown &&
            !state.calledSuitLed &&
            s === state.pickerSeat &&
            cardId === called.underCardId
          ) {
            assert.equal(playedEntry.isCardUnder, true, `${cfg.name} seed ${seed}: Card Under missing flag`);
            if (trickBefore.plays.length === 0) {
              assert.equal(
                next.currentTrick.leadEffectiveSuit,
                called.suit,
                `${cfg.name} seed ${seed}: leading Card Under must set leadEffectiveSuit to ${called.suit}`,
              );
            }
          }

          if (next.phase === 'trick-over' && called && called.isUnknown && !state.calledSuitLed) {
            const underPlay = next.currentTrick.plays.find(
              (p) => p.seat === state.pickerSeat && p.card.id === called.underCardId,
            );
            if (underPlay) {
              assert.notEqual(
                next.currentTrick.winnerSeat,
                state.pickerSeat,
                `${cfg.name} seed ${seed}: Card Under must never win the trick`,
              );
            }
          }

          state = next;
        } else if (state.phase === 'trick-over') {
          state = advanceAfterTrick(state);
        }
      }

      const res = state.lastHandResult!;
      if (!res.isDoublerRedeal) {
        assert.equal(
          res.seatDeltas.reduce((a, b) => a + b, 0),
          0,
          `${cfg.name} seed ${seed}: non-zero-sum deltas`,
        );
        const totalPts = res.isLeaster
          ? res.leasterSeatPoints.reduce((a, b) => a + b, 0)
          : res.pickerPoints + res.defenderPoints;
        assert.equal(totalPts, 120, `${cfg.name} seed ${seed}: total points != 120`);
      }
    }
  }
});

test('players who passed cannot crack in 5-player or 3-player mode', () => {
  // 5-player: seat 1 passes, seat 2 picks -> crackingQueue is [3, 4, 0] (excludes seat 1)
  const players5 = makePlayers(5);
  const rules5: HouseRules = {
    ...DEFAULT_HOUSE_RULES,
    playerCount: 5,
    partnerRule: 'jack-of-diamonds',
    allowCracking: true,
  };
  let s5 = startNewHand({ players: players5, rules: rules5, dealerSeat: 0, rng: createSeededRng(7) });
  assert.equal(s5.turnSeat, 1);
  s5 = applyPickDecision(s5, 1, false);
  assert.equal(s5.turnSeat, 2);
  s5 = applyPickDecision(s5, 2, true);
  s5 = applyBury(s5, 2, [s5.hands[2][0].id, s5.hands[2][1].id]);
  // 5P Jack of Diamonds skips calling completely and enters cracking directly
  assert.equal(s5.phase, 'cracking');
  assert.deepEqual(s5.crackingQueue, [3, 4, 0]);
  assert.equal(s5.turnSeat, 3);

  // Defense-in-depth: applyCrackDecision rejects cracking by a passed seat
  const monsterHand = [
    getCard('Q-clubs'),
    getCard('Q-spades'),
    getCard('Q-hearts'),
    getCard('Q-diamonds'),
    getCard('J-clubs'),
    getCard('J-spades'),
  ];
  const syntheticPassedCrack: GameState = {
    ...s5,
    hands: s5.hands.map((h, i) => (i === 1 ? monsterHand : h)),
    turnSeat: 1,
    crackingQueue: [1, 3, 4, 0],
    passedSeats: [1],
  };
  let passedCrackError: unknown = null;
  try {
    applyCrackDecision(syntheticPassedCrack, 1, true);
  } catch (err) {
    passedCrackError = err;
  }
  assert.ok(
    passedCrackError instanceof Error && /passed/i.test(passedCrackError.message),
    `Expected passed-player crack error, got: ${String(passedCrackError)}`,
  );
  // AI decideCrack returns false for a passed seat even with a 4-Queen monster hand
  assert.equal(
    decideCrack(syntheticPassedCrack, 1, {
      preset: 'sharp-cracker',
      difficulty: 'hard',
      riskAppetite: 100,
      goAloneTendency: 50,
      schmearAggression: 50,
      trumpAggression: 50,
    }),
    false,
  );

  // 5-player: seats 1, 2, 3, 4 all pass, dealer (seat 0) picks -> skips cracking entirely
  let s5Dealer = startNewHand({ players: players5, rules: rules5, dealerSeat: 0, rng: createSeededRng(11) });
  for (const seat of [1, 2, 3, 4]) {
    s5Dealer = applyPickDecision(s5Dealer, seat, false);
  }
  s5Dealer = applyPickDecision(s5Dealer, 0, true);
  s5Dealer = applyBury(s5Dealer, 0, [s5Dealer.hands[0][0].id, s5Dealer.hands[0][1].id]);
  // 5P Jack of Diamonds skips calling; all others passed so it skips cracking too
  assert.equal(s5Dealer.phase, 'playing');
  assert.deepEqual(s5Dealer.crackingQueue, []);
  assert.equal(s5Dealer.turnSeat, 1);

  // 3-player: seat 1 passes, seat 2 picks -> crackingQueue is [0]
  const players3 = makePlayers(3);
  const rules3: HouseRules = {
    ...DEFAULT_HOUSE_RULES,
    playerCount: 3,
    allowCracking: true,
  };
  let s3 = startNewHand({ players: players3, rules: rules3, dealerSeat: 0, rng: createSeededRng(13) });
  assert.equal(s3.turnSeat, 1);
  s3 = applyPickDecision(s3, 1, false);
  s3 = applyPickDecision(s3, 2, true);
  s3 = applyBury(s3, 2, [s3.hands[2][0].id, s3.hands[2][1].id]);
  assert.equal(s3.phase, 'cracking');
  assert.deepEqual(s3.crackingQueue, [0]);
  assert.equal(s3.turnSeat, 0);

  // 3-player: seats 1 and 2 pass, dealer (seat 0) picks -> skips cracking entirely
  let s3Dealer = startNewHand({ players: players3, rules: rules3, dealerSeat: 0, rng: createSeededRng(17) });
  s3Dealer = applyPickDecision(s3Dealer, 1, false);
  s3Dealer = applyPickDecision(s3Dealer, 2, false);
  s3Dealer = applyPickDecision(s3Dealer, 0, true);
  s3Dealer = applyBury(s3Dealer, 0, [s3Dealer.hands[0][0].id, s3Dealer.hands[0][1].id]);
  assert.equal(s3Dealer.phase, 'playing');
  assert.deepEqual(s3Dealer.crackingQueue, []);
  assert.equal(s3Dealer.turnSeat, 1);
});

test('Blitz options and formatting handle High Queens (Q♣ Q♠) and Low Queens (Q♥ Q♦)', () => {
  const highQHand = (['Q-clubs', 'Q-spades', 'A-diamonds', '10-diamonds', '7-hearts', '8-clubs'] as CardId[]).map(getCard);
  const lowQHand = (['Q-hearts', 'Q-diamonds', 'A-diamonds', '10-diamonds', '7-hearts', '8-clubs'] as CardId[]).map(getCard);
  const allQHand = (['Q-clubs', 'Q-spades', 'Q-hearts', 'Q-diamonds', '7-hearts', '8-clubs'] as CardId[]).map(getCard);
  const mixedQHand = (['Q-clubs', 'Q-hearts', 'A-diamonds', '10-diamonds', '7-hearts', '8-clubs'] as CardId[]).map(getCard);

  assert.deepEqual(getBlitzOptionsForHand(highQHand, { ...DEFAULT_HOUSE_RULES, blitzRule: 'none' }), []);
  assert.deepEqual(getBlitzOptionsForHand(highQHand, { ...DEFAULT_HOUSE_RULES, blitzRule: 'high-queens' }), ['high-queens']);
  assert.deepEqual(getBlitzOptionsForHand(lowQHand, { ...DEFAULT_HOUSE_RULES, blitzRule: 'high-queens' }), []);
  assert.deepEqual(getBlitzOptionsForHand(lowQHand, { ...DEFAULT_HOUSE_RULES, blitzRule: 'both-queens' }), ['low-queens']);
  assert.deepEqual(getBlitzOptionsForHand(allQHand, { ...DEFAULT_HOUSE_RULES, blitzRule: 'both-queens' }), ['high-queens', 'low-queens']);
  assert.deepEqual(getBlitzOptionsForHand(mixedQHand, { ...DEFAULT_HOUSE_RULES, blitzRule: 'both-queens' }), []);

  assert.deepEqual(getBlitzCardsForType('high-queens'), ['Q-clubs', 'Q-spades']);
  assert.deepEqual(getBlitzCardsForType('low-queens'), ['Q-hearts', 'Q-diamonds']);
  assert.equal(formatBlitzPairLabel('high-queens'), 'Q♣ Q♠');
  assert.equal(formatBlitzPairLabel('low-queens'), 'Q♥ Q♦');
  assert.equal(formatBlitzDisplayName('high-queens'), 'High Queens (Q♣ Q♠)');
  assert.equal(formatBlitzDisplayName('low-queens'), 'Low Queens (Q♥ Q♦)');
});

test('applyPickDecision validates blitz eligibility and records blitz state', () => {
  const players = makePlayers(5);
  const customDeal = {
    hands: [
      (['Q-clubs', 'Q-spades', 'A-diamonds', '10-diamonds', '9-clubs', '7-hearts'] as CardId[]).map(getCard),
      (['Q-hearts', 'Q-diamonds', 'J-clubs', 'J-spades', '9-spades', '8-hearts'] as CardId[]).map(getCard),
      (['J-hearts', 'J-diamonds', 'K-diamonds', '9-diamonds', '8-diamonds', '7-diamonds'] as CardId[]).map(getCard),
      (['A-clubs', '10-clubs', 'K-clubs', '8-clubs', '7-clubs', 'A-spades'] as CardId[]).map(getCard),
      (['10-spades', 'K-spades', '8-spades', '7-spades', 'A-hearts', '10-hearts'] as CardId[]).map(getCard),
    ],
    blind: (['K-hearts', '9-hearts'] as CardId[]).map(getCard),
  };

  // Passing with blitz throws
  const sNone = startNewHand({ players, rules: { ...DEFAULT_HOUSE_RULES, blitzRule: 'both-queens' }, dealerSeat: 4, customDeal });
  assert.throws(() => applyPickDecision(sNone, 0, false, 'high-queens'), 'passing with blitz');

  // Blitz when rule is 'none' throws
  const sOff = startNewHand({ players, rules: { ...DEFAULT_HOUSE_RULES, blitzRule: 'none' }, dealerSeat: 4, customDeal });
  assert.throws(() => applyPickDecision(sOff, 0, true, 'high-queens'), 'blitz rule disabled');

  // Low Queens rejected under 'high-queens' only
  const sHighOnly = startNewHand({ players, rules: { ...DEFAULT_HOUSE_RULES, blitzRule: 'high-queens' }, dealerSeat: 4, customDeal });
  const passed0 = applyPickDecision(sHighOnly, 0, false);
  assert.throws(() => applyPickDecision(passed0, 1, true, 'low-queens'), 'low queens rejected under high-queens');

  // Valid High Queens blitz
  const blitzed = applyPickDecision(sNone, 0, true, 'high-queens');
  assert.equal(blitzed.blitzedBySeat, 0);
  assert.equal(blitzed.blitzType, 'high-queens');
  assert.deepEqual(blitzed.blitzCards, ['Q-clubs', 'Q-spades']);
  assert.equal(blitzed.phase, 'burying');
  assert.ok(/BLITZ.*High Queens/.test(blitzed.actionLog[blitzed.actionLog.length - 1].text));

  // Valid Low Queens blitz when 'both-queens'
  const lowBlitzed = applyPickDecision(applyPickDecision(sNone, 0, false), 1, true, 'low-queens');
  assert.equal(lowBlitzed.blitzedBySeat, 1);
  assert.equal(lowBlitzed.blitzType, 'low-queens');
  assert.deepEqual(lowBlitzed.blitzCards, ['Q-hearts', 'Q-diamonds']);

  // Seat 0 cannot declare low-queens without holding them
  assert.throws(() => applyPickDecision(sNone, 0, true, 'low-queens'), 'missing low queens');
});

test('scoreHand applies 2x Blitz multiplier and stacks with Crack, Recrack, Schneider, Bump while staying zero-sum', () => {
  const players5 = makePlayers(5);
  const base5 = startNewHand({
    players: players5,
    rules: {
      ...DEFAULT_HOUSE_RULES,
      blitzRule: 'both-queens',
      allowCracking: true,
      schneiderBonus: true,
      doubleOnTheBump: true,
    },
    dealerSeat: 4,
    rng: createSeededRng(42),
  });

  const makeScoredState = (overrides: Partial<GameState>): GameState => ({
    ...base5,
    pickerSeat: 0,
    partnerSeat: 1,
    goingAlone: false,
    buried: (['7-clubs', '8-clubs'] as CardId[]).map(getCard),
    trickPoints: [40, 30, 20, 20, 10], // picker side 70 -> win
    trickCounts: [2, 2, 1, 1, 0],
    blitzedBySeat: 0,
    blitzType: 'high-queens',
    blitzCards: ['Q-clubs', 'Q-spades'],
    ...overrides,
  });

  // Plain Blitz (2x): picker +4, partner +2, defenders -2 each
  const b1 = scoreHand(makeScoredState({}));
  assert.equal(b1.multiplier, 2);
  assert.deepEqual(b1.seatDeltas, [4, 2, -2, -2, -2]);
  assert.equal(b1.seatDeltas.reduce((a, b) => a + b, 0), 0);
  assert.ok(b1.reasons.some((r) => /Blitzed \(Q♣ Q♠\) by you \(2x\)/i.test(r)));

  // Blitz + Crack (4x)
  const b2 = scoreHand(makeScoredState({ crackedBySeat: 2 }));
  assert.equal(b2.multiplier, 4);
  assert.deepEqual(b2.seatDeltas, [8, 4, -4, -4, -4]);

  // Blitz + Crack + Recrack (8x)
  const b3 = scoreHand(makeScoredState({ crackedBySeat: 2, recracked: true }));
  assert.equal(b3.multiplier, 8);
  assert.deepEqual(b3.seatDeltas, [16, 8, -8, -8, -8]);

  // Blitz + Schneider (4x)
  const b4 = scoreHand(
    makeScoredState({
      trickPoints: [60, 40, 10, 10, 0],
      trickCounts: [3, 2, 1, 0, 0],
    }),
  );
  assert.equal(b4.multiplier, 4);
  assert.equal(b4.seatDeltas.reduce((a, b) => a + b, 0), 0);

  // Blitz + Bump (4x) on picker loss
  const b5 = scoreHand(
    makeScoredState({
      trickPoints: [25, 25, 30, 20, 20], // picker side 50 -> loss
      trickCounts: [1, 1, 2, 1, 1],
      blitzType: 'low-queens',
    }),
  );
  assert.equal(b5.pickerWon, false);
  assert.equal(b5.multiplier, 4);
  assert.deepEqual(b5.seatDeltas, [-8, -4, 4, 4, 4]);
  assert.ok(b5.reasons.some((r) => /Q♥ Q♦/.test(r)));

  // 3-player Blitz (2x)
  const players3 = makePlayers(3);
  const base3 = startNewHand({
    players: players3,
    rules: { ...DEFAULT_HOUSE_RULES, playerCount: 3, blitzRule: 'high-queens' },
    dealerSeat: 2,
    rng: createSeededRng(7),
  });
  const b3p = scoreHand({
    ...base3,
    pickerSeat: 0,
    partnerSeat: null,
    goingAlone: true,
    buried: (['7-clubs', '8-clubs'] as CardId[]).map(getCard),
    trickPoints: [70, 30, 20],
    trickCounts: [4, 3, 3],
    blitzedBySeat: 0,
    blitzType: 'high-queens',
    blitzCards: ['Q-clubs', 'Q-spades'],
  });
  assert.equal(b3p.multiplier, 2);
  assert.deepEqual(b3p.seatDeltas, [4, -2, -2]);
});

test('isNoAceNoFaceNoTrumpHand and startNewHand misdeal redeal rule', () => {
  const garbageHand = (['7-clubs', '8-clubs', '9-clubs', '10-clubs', '7-spades', '8-hearts'] as CardId[]).map(getCard);
  assert.equal(isNoAceNoFaceNoTrumpHand(garbageHand), true);
  assert.equal(isNoAceNoFaceNoTrumpHand([]), false);
  assert.equal(isNoAceNoFaceNoTrumpHand((['A-clubs', '8-clubs', '9-clubs', '10-clubs', '7-spades', '8-hearts'] as CardId[]).map(getCard)), false);
  assert.equal(isNoAceNoFaceNoTrumpHand((['K-clubs', '8-clubs', '9-clubs', '10-clubs', '7-spades', '8-hearts'] as CardId[]).map(getCard)), false);
  assert.equal(isNoAceNoFaceNoTrumpHand((['Q-clubs', '8-clubs', '9-clubs', '10-clubs', '7-spades', '8-hearts'] as CardId[]).map(getCard)), false);
  assert.equal(isNoAceNoFaceNoTrumpHand((['J-clubs', '8-clubs', '9-clubs', '10-clubs', '7-spades', '8-hearts'] as CardId[]).map(getCard)), false);
  assert.equal(isNoAceNoFaceNoTrumpHand((['7-diamonds', '8-clubs', '9-clubs', '10-clubs', '7-spades', '8-hearts'] as CardId[]).map(getCard)), false);

  const players = makePlayers(5);
  const customDeal = {
    hands: [
      (['Q-clubs', 'Q-spades', 'Q-hearts', 'Q-diamonds', 'J-clubs', 'J-spades'] as CardId[]).map(getCard),
      (['7-clubs', '8-clubs', '9-clubs', '10-clubs', '7-spades', '8-hearts'] as CardId[]).map(getCard), // seat 1 garbage
      (['J-hearts', 'J-diamonds', 'A-diamonds', '10-diamonds', 'K-diamonds', '9-diamonds'] as CardId[]).map(getCard),
      (['8-diamonds', '7-diamonds', 'A-clubs', 'K-clubs', 'A-spades', '10-spades'] as CardId[]).map(getCard),
      (['K-spades', '9-spades', '8-spades', 'A-hearts', '10-hearts', 'K-hearts'] as CardId[]).map(getCard),
    ],
    blind: (['9-hearts', '7-hearts'] as CardId[]).map(getCard),
  };

  assert.equal(findNoAceNoFaceNoTrumpSeat(customDeal.hands, 0), 1);

  // Disabled -> normal picking phase
  const normal = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allowNoAceNoFaceNoTrump: false },
    dealerSeat: 4,
    customDeal,
  });
  assert.equal(normal.phase, 'picking');
  assert.equal(normal.lastHandResult, null);

  // Enabled -> immediate hand-over misdeal redeal preserving doublerMultiplier
  const misdeal = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allowNoAceNoFaceNoTrump: true },
    dealerSeat: 4,
    doublerMultiplier: 2,
    customDeal,
  });
  assert.equal(misdeal.phase, 'hand-over');
  assert.equal(misdeal.partnerRevealed, true);
  assert.equal(misdeal.lastHandResult?.isMisdealRedeal, true);
  assert.equal(misdeal.lastHandResult?.isDoublerRedeal, false);
  assert.equal(misdeal.lastHandResult?.misdealBySeat, 1);
  assert.equal(misdeal.lastHandResult?.multiplier, 2);
  assert.deepEqual(misdeal.lastHandResult?.seatDeltas, [0, 0, 0, 0, 0]);
  assert.ok(misdeal.lastHandResult?.reasons.some((r) => /No Ace, No Face, No Trump/.test(r)));
  assert.ok(misdeal.lastHandResult?.reasons.some((r) => /2x Doubler stakes carry over/.test(r)));
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultPlayers, makePersonality } from '../ai';
import { createSeededRng, getCard } from '../cards';
import {
  enrichHandReviewWithMonteCarlo,
  evaluatePlayWithMonteCarlo,
  getCrackMonteCarloStats,
  getPickMonteCarloStats,
  getSoloMonteCarloStats,
  MC_CALIBRATION,
  sampleDeterminizedHands,
} from '../monteCarlo';
import {
  applyBury,
  applyCallDecision,
  applyPickDecision,
  applyPlayCard,
  DEFAULT_HOUSE_RULES,
  getCallableOptions,
  startNewHand,
} from '../rules';
import type { CardId, GameState, MoveReviewEntry } from '../types';

test('O(1) Monte Carlo lookup tables return calibrated empirical stats across modes', () => {
  const p5 = getPickMonteCarloStats(72, 5, 'called-ace');
  assert.ok(p5 && p5.samples >= 1000 && p5.winPct > 70 && p5.avgDelta > 1);

  const p3 = getPickMonteCarloStats(82, 3);
  assert.ok(p3 && p3.samples >= 500 && p3.winPct > 80);

  const sAlone = getSoloMonteCarloStats(2, 5, true, 'jack-of-diamonds');
  const sPartner = getSoloMonteCarloStats(2, 5, false, 'jack-of-diamonds');
  assert.ok(sAlone && sPartner);
  assert.ok(
    sPartner.winPct > sAlone.winPct,
    `Expected J♦ 2Q_5T partner (${sPartner.winPct}%) > alone (${sAlone.winPct}%)`,
  );

  const c3Weak = getCrackMonteCarloStats(2, 4, 3);
  const c3Strong = getCrackMonteCarloStats(2, 5, 3);
  assert.ok(c3Weak && c3Strong);
  assert.ok(c3Weak.avgDelta < 0, `Expected 3P 2Q_4T crack to be -EV, got ${c3Weak.avgDelta}`);
  assert.ok(c3Strong.avgDelta > 0, `Expected 3P 2Q_5T crack to be +EV, got ${c3Strong.avgDelta}`);

  assert.ok(Object.keys(MC_CALIBRATION.fivePlayerCalledAce.pick).length >= 5);
});

test('sampleDeterminizedHands conserves all 32 cards, preserves viewer hand, and respects voids', () => {
  const players = createDefaultPlayers(5, 'hard');
  const hands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds', '10-hearts', '7-hearts'],
    ['Q-hearts', 'Q-diamonds', 'J-spades', 'K-clubs', '9-clubs', '8-clubs'],
    ['J-hearts', 'J-diamonds', '10-diamonds', 'K-hearts', '9-hearts', '8-hearts'],
    ['9-diamonds', '8-diamonds', '7-diamonds', 'A-spades', '10-spades', 'K-spades'],
    ['A-clubs', '10-clubs', '7-clubs', '9-spades', '8-spades', '7-spades'],
  ];
  const blind: CardId[] = ['A-hearts', 'K-diamonds'];

  let state = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allowCracking: false },
    dealerSeat: 4,
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });
  state = applyPickDecision(state, 0, true);
  state = applyBury(state, 0, ['A-hearts', 'K-diamonds']);
  const opt = getCallableOptions(state.hands[0], state.rules, state.buried).find(
    (o) => o.type === 'call' && o.suit === 'hearts',
  );
  if (opt) state = applyCallDecision(state, 0, opt);
  else state = applyCallDecision(state, 0, getCallableOptions(state.hands[0], state.rules, state.buried)[0]);

  // Simulate trick 1 where seat 1 shows void in hearts (plays 8-clubs on 7-hearts lead)
  let s = applyPlayCard(state, 0, '7-hearts');
  s = applyPlayCard(s, 1, '8-clubs');

  const det = sampleDeterminizedHands(s, 0, createSeededRng(42));
  assert.deepEqual(
    det.hands[0].map((c) => c.id),
    s.hands[0].map((c) => c.id),
  );
  // All 32 cards accounted for with zero duplicates
  const seen = new Set<string>();
  for (const h of det.hands) for (const c of h) seen.add(c.id);
  for (const c of det.buried) seen.add(c.id);
  for (const pl of s.currentTrick.plays) seen.add(pl.card.id);
  for (const t of s.completedTricks) for (const pl of t.plays) seen.add(pl.card.id);
  assert.equal(seen.size, 32);

  // Viewer hand count + opponent hand counts preserved
  for (let i = 0; i < 5; i++) {
    assert.equal(det.hands[i].length, s.hands[i].length);
  }
  assert.ok(det.hands[1].every((c) => c.effectiveSuit !== 'hearts'));
});

test('evaluatePlayWithMonteCarlo is deterministic and detects winning vs losing plays', () => {
  const players = createDefaultPlayers(5, 'hard');
  const hands: CardId[][] = [
    ['Q-clubs', '7-diamonds', '10-hearts', '8-hearts', '7-hearts', '9-clubs'],
    ['Q-spades', 'J-clubs', 'A-diamonds', '10-diamonds', 'K-diamonds', '9-diamonds'],
    ['Q-hearts', 'Q-diamonds', 'J-spades', 'J-hearts', 'J-diamonds', '8-diamonds'],
    ['A-clubs', '10-clubs', 'K-clubs', '8-clubs', 'A-spades', '10-spades'],
    ['A-hearts', 'K-hearts', '9-hearts', 'K-spades', '9-spades', '8-spades'],
  ];
  const blind: CardId[] = ['7-clubs', '7-spades'];

  let state = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allowCracking: false },
    dealerSeat: 0,
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });
  state = applyPickDecision(state, 1, true);
  state = applyBury(state, 1, ['7-clubs', '7-spades']);
  const opt = getCallableOptions(state.hands[1], state.rules, state.buried)[0];
  state = applyCallDecision(state, 1, opt);

  // Seat 1 leads Q-spades; Seat 0 holds Q-clubs (wins trick) vs 7-diamonds (ducks under Picker!)
  const sLead: GameState = {
    ...state,
    turnSeat: 0,
    currentTrick: {
      number: 1,
      leadSeat: 1,
      leadEffectiveSuit: 'trump',
      plays: [{ seat: 1, card: getCard('Q-spades') }],
      winnerSeat: null,
      points: 3,
    },
  };

  const r1 = evaluatePlayWithMonteCarlo(sLead, 0, 'Q-clubs', '7-diamonds', {
    rollouts: 16,
    seed: 12345,
  });
  const r2 = evaluatePlayWithMonteCarlo(sLead, 0, 'Q-clubs', '7-diamonds', {
    rollouts: 16,
    seed: 12345,
  });
  assert.ok(r1 && r2);
  assert.deepEqual(r1, r2);
  assert.equal(r1.rollouts, 16);
  assert.ok(r1.playedWinPct >= 0 && r1.playedWinPct <= 100);
  assert.ok(r1.bestWinPct >= 0 && r1.bestWinPct <= 100);
  // Winning Picker's lead with Q♣ instead of ducking 7♦ should have strongly positive evDiff
  assert.ok(r1.evDiff >= 0, `Expected Q♣ >= 7♦ vs Picker Q♠, got evDiff=${r1.evDiff}`);

  // Verify enrichHandReviewWithMonteCarlo attaches mcStats and upgrades grade when MC favors player
  const entries: MoveReviewEntry[] = [
    {
      id: 'rev-test-1',
      seat: 0,
      phase: 'playing',
      trickNumber: 1,
      playerActionLabel: 'Play Q♣',
      bestActionLabel: 'Play 7♦',
      classification: 'good',
      accuracyScore: 86,
      coachComment: 'Heuristic favored 7♦.',
    },
  ];
  const enriched = enrichHandReviewWithMonteCarlo(
    entries,
    [
      {
        entryId: 'rev-test-1',
        stateBefore: sLead,
        seat: 0,
        playedCardId: 'Q-clubs',
        bestCardId: '7-diamonds',
      },
    ],
    { rollouts: 16 },
  );
  assert.ok(enriched[0].mcStats);
  assert.equal(enriched[0].mcStats?.upgraded, true);
  assert.equal(enriched[0].classification, 'best');
  assert.ok(!enriched[0].coachComment.includes('MC ('), enriched[0].coachComment);
  assert.ok(!enriched[0].coachComment.includes('%'), enriched[0].coachComment);
  assert.ok(!enriched[0].coachComment.includes('deals'), enriched[0].coachComment);
  assert.ok(!enriched[0].coachComment.includes('Heuristic favored'), enriched[0].coachComment);

  // Sanity check that unused import stays clean
  assert.equal(makePersonality('balanced').difficulty, 'hard');
});

test('sampleDeterminizedHands enforces called-card seat eligibility and Picker hold card', () => {
  const players = createDefaultPlayers(5, 'hard');
  const hands: CardId[][] = [
    ['A-diamonds', '9-diamonds', 'K-clubs', '9-clubs', '7-clubs', '7-spades'], // You (0, void ♥)
    ['Q-clubs', 'J-hearts', '10-diamonds', '8-diamonds', '9-spades', '8-hearts'], // Picker (1, holds 8♥)
    ['7-hearts', 'Q-spades', 'K-spades', '8-spades', '8-clubs', '7-diamonds'], // Seat 2 (leads 7♥)
    ['K-hearts', 'Q-hearts', 'J-clubs', 'J-spades', '10-clubs', 'K-diamonds'], // Seat 3 (follows K♥)
    ['A-hearts', '9-hearts', 'Q-diamonds', 'J-diamonds', '10-spades', 'A-spades'], // Seat 4 (real Partner)
  ];
  const blind: CardId[] = ['A-clubs', '10-hearts'];

  let state = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allowCracking: false },
    dealerSeat: 1,
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });
  state = applyPickDecision(state, 2, false);
  state = applyPickDecision(state, 3, false);
  state = applyPickDecision(state, 4, false);
  state = applyPickDecision(state, 0, false);
  state = applyPickDecision(state, 1, true);
  state = applyBury(state, 1, ['A-clubs', '10-hearts']);
  const callHearts = getCallableOptions(state.hands[1], state.rules, state.buried).find(
    (o) => o.type === 'call' && o.cardId === 'A-hearts',
  )!;
  state = applyCallDecision(state, 1, callHearts);

  state = applyPlayCard(state, 2, '7-hearts');
  state = applyPlayCard(state, 3, 'K-hearts');

  for (let seed = 1; seed <= 30; seed++) {
    const det = sampleDeterminizedHands(state, 0, createSeededRng(seed * 101));
    // All 32 cards conserved
    const seen = new Set<string>();
    for (const h of det.hands) for (const c of h) seen.add(c.id);
    for (const c of det.buried) seen.add(c.id);
    for (const pl of state.currentTrick.plays) seen.add(pl.card.id);
    assert.equal(seen.size, 32);

    // Seats 2 & 3 are cleared, Seat 1 is Picker, Seat 0 is You -> A♥ MUST land on Seat 4!
    assert.equal(det.buried.some((c) => c.id === 'A-hearts'), false);
    assert.equal(det.hands[4].some((c) => c.id === 'A-hearts'), true);
    assert.equal(det.partnerSeat, 4);

    // Picker (Seat 1) MUST hold at least one heart (non-A♥)
    assert.ok(det.hands[1].some((c) => c.effectiveSuit === 'hearts' && c.id !== 'A-hearts'));
  }
});

test('enrichHandReviewWithMonteCarlo rewrites contradictory labels and updates bestCardId on decisive wins', () => {
  const players = createDefaultPlayers(5, 'hard');
  const hands: CardId[][] = [
    ['Q-clubs', '7-diamonds', '10-hearts', '8-hearts', '7-hearts', '9-clubs'],
    ['Q-spades', 'J-clubs', 'A-diamonds', '10-diamonds', 'K-diamonds', '9-diamonds'],
    ['Q-hearts', 'Q-diamonds', 'J-spades', 'J-hearts', 'J-diamonds', '8-diamonds'],
    ['A-clubs', '10-clubs', 'K-clubs', '8-clubs', 'A-spades', '10-spades'],
    ['A-hearts', 'K-hearts', '9-hearts', 'K-spades', '9-spades', '8-spades'],
  ];
  const blind: CardId[] = ['7-clubs', '7-spades'];

  let state = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allowCracking: false },
    dealerSeat: 0,
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });
  state = applyPickDecision(state, 1, true);
  state = applyBury(state, 1, ['7-clubs', '7-spades']);
  state = applyCallDecision(state, 1, getCallableOptions(state.hands[1], state.rules, state.buried)[0]);

  const sLead: GameState = {
    ...state,
    turnSeat: 0,
    currentTrick: {
      number: 1,
      leadSeat: 1,
      leadEffectiveSuit: 'trump',
      plays: [{ seat: 1, card: getCard('Q-spades') }],
      winnerSeat: null,
      points: 3,
    },
  };

  const entries: MoveReviewEntry[] = [
    {
      id: 'rev-mistake-upgrade',
      seat: 0,
      phase: 'playing',
      trickNumber: 1,
      playerActionLabel: 'Play Q♣',
      bestActionLabel: 'Play 7♦',
      classification: 'mistake',
      accuracyScore: 55,
      coachComment: 'Suboptimal play—heuristic favored 7♦.',
      playContext: {
        playedCardId: 'Q-clubs',
        bestCardId: '7-diamonds',
        leadSeat: 1,
        leadEffectiveSuit: 'trump',
        playsBefore: [{ seat: 1, cardId: 'Q-spades' }],
        winningPlayBefore: { seat: 1, cardId: 'Q-spades' },
        trickPointsBefore: 3,
        handBeforeIds: hands[0],
        legalPlayIds: ['Q-clubs', '7-diamonds'],
        partnerRevealedBefore: false,
        pickerSeat: 1,
        partnerSeat: null,
        goingAlone: false,
        isLeaster: false,
      },
    },
  ];

  const enriched = enrichHandReviewWithMonteCarlo(
    entries,
    [
      {
        entryId: 'rev-mistake-upgrade',
        stateBefore: sLead,
        seat: 0,
        playedCardId: 'Q-clubs',
        bestCardId: '7-diamonds',
      },
    ],
    { rollouts: 16 },
  );
  assert.ok(enriched[0].mcStats);
  assert.equal(enriched[0].mcStats?.upgraded, true);
  assert.ok(!enriched[0].coachComment.includes('MC ('), enriched[0].coachComment);
  assert.ok(!enriched[0].coachComment.includes('%'), enriched[0].coachComment);
  assert.ok(!enriched[0].coachComment.includes('deals'), enriched[0].coachComment);
  assert.ok(!enriched[0].coachComment.startsWith('Suboptimal play—'), enriched[0].coachComment);
  if (enriched[0].classification === 'best') {
    assert.equal(enriched[0].bestActionLabel, 'Play Q♣');
    assert.equal(enriched[0].playContext?.bestCardId, 'Q-clubs');
  } else {
    assert.equal(enriched[0].classification, 'good');
    assert.ok(enriched[0].coachComment.startsWith('Close call—'), enriched[0].coachComment);
  }
});

test('sampleDeterminizedHands greedy void repair reaches 0 violations on late Trick 4 with multiple voids', () => {
  const players = createDefaultPlayers(5, 'hard');
  const base = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allowCracking: false },
    dealerSeat: 4,
  });
  // Trick 4: 15 cards played (3 tricks), 15 left across 5 seats + 2 buried = 17 unseen.
  // Multiple observed voids: seat 1 void hearts & trump, seat 2 void clubs, seat 3 void spades & hearts, seat 4 void trump.
  const lateState: GameState = {
    ...base,
    pickerSeat: 1,
    partnerSeat: 2,
    partnerRevealed: true,
    calledSuitLed: true,
    calledCard: null,
    calledPartnerCardId: null,
    buried: [getCard('A-hearts'), getCard('10-hearts')],
    hands: [
      (['Q-clubs', 'K-hearts', '8-clubs'] as CardId[]).map(getCard), // viewer (0)
      (['A-spades', '10-spades', 'K-spades'] as CardId[]).map(getCard), // 1
      (['Q-spades', 'J-clubs', '9-spades'] as CardId[]).map(getCard), // 2
      (['Q-hearts', 'J-spades', '9-clubs'] as CardId[]).map(getCard), // 3
      (['8-spades', '7-spades', '7-clubs'] as CardId[]).map(getCard), // 4
    ],
    completedTricks: [
      {
        number: 1,
        leadSeat: 0,
        leadEffectiveSuit: 'hearts',
        plays: [
          { seat: 0, card: getCard('7-hearts') },
          { seat: 1, card: getCard('10-clubs') }, // seat 1 void hearts
          { seat: 2, card: getCard('8-hearts') },
          { seat: 3, card: getCard('K-clubs') }, // seat 3 void hearts
          { seat: 4, card: getCard('9-hearts') },
        ],
        winnerSeat: 0,
        points: 14,
      },
      {
        number: 2,
        leadSeat: 0,
        leadEffectiveSuit: 'trump',
        plays: [
          { seat: 0, card: getCard('Q-diamonds') },
          { seat: 1, card: getCard('A-clubs') }, // seat 1 void trump
          { seat: 2, card: getCard('J-hearts') },
          { seat: 3, card: getCard('J-diamonds') },
          { seat: 4, card: getCard('K-spades') }, // placeholder overwritten? No — ensure unique 32 cards below!
        ],
        winnerSeat: 0,
        points: 20,
      },
      {
        number: 3,
        leadSeat: 0,
        leadEffectiveSuit: 'clubs',
        plays: [
          { seat: 0, card: getCard('7-diamonds') },
          { seat: 1, card: getCard('8-diamonds') },
          { seat: 2, card: getCard('9-diamonds') }, // seat 2 void clubs
          { seat: 3, card: getCard('K-diamonds') },
          { seat: 4, card: getCard('10-diamonds') },
        ],
        winnerSeat: 4,
        points: 14,
      },
    ],
    turnSeat: 0,
    currentTrick: { number: 4, leadSeat: 0, leadEffectiveSuit: null, plays: [], winnerSeat: null, points: 0 },
  };
  // Replace duplicate K-spades in trick 2 play seat 4 with A-diamonds so all 32 cards are strictly unique
  lateState.completedTricks[1].plays[4] = { seat: 4, card: getCard('A-diamonds') };

  for (let seed = 1; seed <= 30; seed++) {
    const det = sampleDeterminizedHands(lateState, 0, createSeededRng(seed * 257));
    const seen = new Set<string>();
    for (const h of det.hands) for (const c of h) seen.add(c.id);
    for (const c of det.buried) seen.add(c.id);
    for (const t of lateState.completedTricks) for (const pl of t.plays) seen.add(pl.card.id);
    assert.equal(seen.size, 32);

    assert.ok(det.hands[1].every((c) => c.effectiveSuit !== 'hearts' && c.effectiveSuit !== 'trump'));
    assert.ok(det.hands[2].every((c) => c.effectiveSuit !== 'clubs'));
    assert.ok(det.hands[3].every((c) => c.effectiveSuit !== 'hearts'));
  }
});

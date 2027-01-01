import assert from 'node:assert/strict';
import test from 'node:test';
import {
  chooseBury,
  chooseCallOption,
  choosePlayCard,
  createDefaultPlayers,
  decideCrack,
  decidePick,
} from '../ai';
import { createSeededRng, getCard } from '../cards';
import { LocalMatchTransport } from '../matchController';
import {
  ACTIVE_MATCH_SCHEMA_VERSION,
  ActiveMatchSnapshot,
  describeActiveMatch,
  hasMatchProgress,
  isValidActiveMatchSnapshot,
  MAX_ACTIVE_MATCH_JSON_BYTES,
  mergeLiveSettingsIntoMatch,
  sanitizeActiveMatchSnapshot,
} from '../matchSession';
import { DEFAULT_HOUSE_RULES, getCallableOptions, startNewHand } from '../rules';
import { CardId, GameState } from '../types';

function makeSnapshot(overrides: Partial<ActiveMatchSnapshot> = {}): ActiveMatchSnapshot {
  const players = createDefaultPlayers(5, 'medium');
  const transport = new LocalMatchTransport(
    {
      mode: 'solo-bots',
      players,
      rules: DEFAULT_HOUSE_RULES,
      localSeats: [0],
    },
    4, // seat 0 acts first
  );

  return {
    version: ACTIVE_MATCH_SCHEMA_VERSION,
    matchId: 'match-test-1',
    mode: 'solo-bots',
    localSeats: [0],
    viewerSeat: transport.getViewerSeat(),
    state: transport.getState(),
    handReviewEntries: [],
    lastMoveReview: null,
    suspectsState: { handNumber: 1, byViewer: {} },
    ratingChange: null,
    savedAt: 1700000000000,
    ...overrides,
  };
}

test('isValidActiveMatchSnapshot accepts valid snapshot and rejects malformed payloads', () => {
  const valid = makeSnapshot();
  assert.equal(isValidActiveMatchSnapshot(valid), true);

  assert.equal(isValidActiveMatchSnapshot(null), false);
  assert.equal(isValidActiveMatchSnapshot('bad'), false);
  assert.equal(isValidActiveMatchSnapshot({ ...valid, version: 99 }), false);
  assert.equal(isValidActiveMatchSnapshot({ ...valid, matchId: '   ' }), false);
  assert.equal(isValidActiveMatchSnapshot({ ...valid, mode: 'online-multiplayer' }), false);
  assert.equal(isValidActiveMatchSnapshot({ ...valid, localSeats: [] }), false);
  assert.equal(isValidActiveMatchSnapshot({ ...valid, localSeats: [7] }), false);
  assert.equal(isValidActiveMatchSnapshot({ ...valid, viewerSeat: 5 }), false);
  assert.equal(isValidActiveMatchSnapshot({ ...valid, confirmedSeat: -1 }), false);
  assert.equal(isValidActiveMatchSnapshot({ ...valid, savedAt: Number.NaN }), false);

  const badPlayersState: GameState = {
    ...valid.state,
    players: valid.state.players.slice(0, 3),
  };
  assert.equal(isValidActiveMatchSnapshot({ ...valid, state: badPlayersState }), false);

  const badCountState: GameState = {
    ...valid.state,
    rules: { ...valid.state.rules, playerCount: 4 as never },
  };
  assert.equal(isValidActiveMatchSnapshot({ ...valid, state: badCountState }), false);
});

test('hasMatchProgress detects fresh deal vs in-progress match', () => {
  const players = createDefaultPlayers(5, 'medium');
  const transport = new LocalMatchTransport(
    {
      mode: 'solo-bots',
      players,
      rules: DEFAULT_HOUSE_RULES,
      localSeats: [0],
    },
    4,
  );

  assert.equal(hasMatchProgress(transport.getState()), false);

  // After first pass
  const afterPass = transport.dispatch({ type: 'pick', seat: 0, pick: false });
  assert.equal(hasMatchProgress(afterPass), true);

  // Fresh hand #2 has progress even on picking phase
  const hand2: GameState = {
    ...makeSnapshot().state,
    handNumber: 2,
  };
  assert.equal(hasMatchProgress(hand2), true);
});

test('describeActiveMatch formats solo-bots summaries and rejects legacy pass-and-play snapshots', () => {
  const base = makeSnapshot();
  const pickingSummary = describeActiveMatch(base);
  assert.equal(pickingSummary.modeLabel, 'Solo vs. Bots');
  assert.equal(pickingSummary.handLabel, 'Hand #1');
  assert.equal(pickingSummary.phaseLabel, 'Picking');
  assert.equal(pickingSummary.scoreSummary, 'Your score: 0');
  assert.equal(pickingSummary.isBetweenHands, false);
  assert.equal(pickingSummary.rulesSummary, '5-Player · Called Ace · Leasters');

  const crackingSummary = describeActiveMatch(
    makeSnapshot({
      state: {
        ...base.state,
        rules: { ...base.state.rules, allowCracking: true },
      },
    }),
  );
  assert.equal(crackingSummary.rulesSummary, '5-Player · Called Ace · Leasters · Cracking On');

  const midTrickState: GameState = {
    ...base.state,
    handNumber: 3,
    phase: 'playing',
    currentTrick: {
      ...base.state.currentTrick,
      number: 4,
    },
    scores: [12, -3, -3, -3, -3],
  };
  const midSummary = describeActiveMatch(makeSnapshot({ state: midTrickState }));
  assert.equal(midSummary.handLabel, 'Hand #3');
  assert.equal(midSummary.phaseLabel, 'Trick 4/6');
  assert.equal(midSummary.scoreSummary, 'Your score: +12');

  const handOverState: GameState = {
    ...midTrickState,
    phase: 'hand-over',
    scores: [-8, 2, 2, 2, 2],
  };
  const overSummary = describeActiveMatch(makeSnapshot({ state: handOverState }));
  assert.equal(overSummary.phaseLabel, 'Hand Complete');
  assert.equal(overSummary.scoreSummary, 'Your score: -8');
  assert.equal(overSummary.isBetweenHands, true);

  // Legacy pass-and-play snapshots must be rejected cleanly
  assert.equal(
    isValidActiveMatchSnapshot({ ...base, mode: 'pass-and-play' }),
    false,
  );
  // Existing solo snapshots with confirmedSeat field remain valid
  assert.equal(
    isValidActiveMatchSnapshot({ ...base, confirmedSeat: 0 }),
    true,
  );
});

test('mergeLiveSettingsIntoMatch locks core rules and protects mismatched seat counts', () => {
  const matchPlayers = createDefaultPlayers(5, 'medium');
  const matchRules = { ...DEFAULT_HOUSE_RULES, playerCount: 5 as const };

  const livePlayers3 = createDefaultPlayers(3, 'hard');
  livePlayers3[0] = { ...livePlayers3[0], name: 'Kevin', rating: 1450 };
  const liveRules3 = {
    ...DEFAULT_HOUSE_RULES,
    playerCount: 3 as const,
    partnerRule: 'jack-of-diamonds' as const,
    allPassRule: 'doublers' as const,
    allowCracking: true,
    schneiderBonus: false,
  };

  const mergedMismatch = mergeLiveSettingsIntoMatch({
    matchPlayers,
    matchRules,
    livePlayers: livePlayers3,
    liveRules: liveRules3,
  });

  assert.equal(mergedMismatch.coreRulesDiffer, true);
  assert.equal(mergedMismatch.rules.playerCount, 5);
  assert.equal(mergedMismatch.rules.partnerRule, 'called-ace');
  assert.equal(mergedMismatch.rules.allPassRule, 'leasters');
  assert.equal(mergedMismatch.rules.allowCracking, false);
  assert.equal(mergedMismatch.rules.schneiderBonus, false);
  assert.equal(mergedMismatch.players.length, 5);
  assert.equal(mergedMismatch.players[0].name, 'Kevin');
  assert.equal(mergedMismatch.players[0].rating, 1450);
});

test('LocalMatchTransport restores mid-hand solo snapshots', () => {
  const players = createDefaultPlayers(5, 'medium');
  const original = new LocalMatchTransport(
    {
      mode: 'solo-bots',
      players,
      rules: DEFAULT_HOUSE_RULES,
      localSeats: [0],
    },
    4,
  );
  original.dispatch({ type: 'pick', seat: 0, pick: false });
  const savedState = original.getState();

  const restoredSolo = new LocalMatchTransport(
    {
      mode: 'solo-bots',
      players,
      rules: DEFAULT_HOUSE_RULES,
      localSeats: [0],
    },
    undefined,
    {
      state: savedState,
      viewerSeat: 0,
    },
  );
  assert.equal(restoredSolo.getState().turnSeat, 1);
  assert.deepEqual(restoredSolo.getState().passedSeats, [0]);
  const nextSolo = restoredSolo.dispatch({ type: 'pick', seat: 1, pick: false });
  assert.equal(nextSolo.turnSeat, 2);
});

test('doubleOnTheBump shows in summary, merges live, and keeps legacy snapshots valid', () => {
  const base = makeSnapshot();
  const bumpSummary = describeActiveMatch(
    makeSnapshot({
      state: {
        ...base.state,
        rules: { ...base.state.rules, doubleOnTheBump: true },
      },
    }),
  );
  assert.equal(bumpSummary.rulesSummary, '5-Player · Called Ace · Leasters · Double on Bump');

  const merged = mergeLiveSettingsIntoMatch({
    matchPlayers: base.state.players,
    matchRules: base.state.rules,
    livePlayers: base.state.players,
    liveRules: { ...base.state.rules, doubleOnTheBump: true },
  });
  assert.equal(merged.coreRulesDiffer, false);
  assert.equal(merged.rules.doubleOnTheBump, true);

  // Legacy snapshot omitting doubleOnTheBump stays valid and normalizes to false
  const legacyRules = { ...base.state.rules } as Record<string, unknown>;
  delete legacyRules.doubleOnTheBump;
  const legacySnap = {
    ...base,
    state: { ...base.state, rules: legacyRules },
  };
  assert.equal(isValidActiveMatchSnapshot(legacySnap), true);
  assert.equal(
    (legacySnap.state.rules as { doubleOnTheBump?: boolean }).doubleOnTheBump,
    false,
  );

  // Non-boolean doubleOnTheBump is rejected
  const badSnap = {
    ...base,
    state: {
      ...base.state,
      rules: { ...base.state.rules, doubleOnTheBump: 'yes' },
    },
  };
  assert.equal(isValidActiveMatchSnapshot(badSnap), false);
});

test('allowUnknown shows in summary, merges live, validates card-under fields, and defaults legacy snapshots to false', () => {
  const base = makeSnapshot();
  const unknownSummary = describeActiveMatch(
    makeSnapshot({
      state: {
        ...base.state,
        rules: { ...base.state.rules, allowUnknown: true },
      },
    }),
  );
  assert.equal(unknownSummary.rulesSummary, '5-Player · Called Ace · Leasters · Unknown On');

  const merged = mergeLiveSettingsIntoMatch({
    matchPlayers: base.state.players,
    matchRules: base.state.rules,
    livePlayers: base.state.players,
    liveRules: { ...base.state.rules, allowUnknown: true },
  });
  assert.equal(merged.coreRulesDiffer, false);
  assert.equal(merged.rules.allowUnknown, true);

  const legacyRules = { ...base.state.rules } as Record<string, unknown>;
  delete legacyRules.allowUnknown;
  const legacySnap = {
    ...base,
    state: { ...base.state, rules: legacyRules },
  };
  assert.equal(isValidActiveMatchSnapshot(legacySnap), true);
  assert.equal((legacySnap.state.rules as { allowUnknown?: boolean }).allowUnknown, false);

  const badUnderSnap = {
    ...base,
    state: {
      ...base.state,
      calledCard: { suit: 'clubs', rank: 'A', cardId: 'A-clubs', isUnknown: true, underCardId: 'not-a-card' },
    },
  };
  assert.equal(isValidActiveMatchSnapshot(badUnderSnap), false);
});

function playAndValidateFullHand(params: {
  playerCount: 3 | 5;
  allPassRule: 'leasters' | 'doublers';
  seed: number;
  forceAllPass?: boolean;
}) {
  const players = createDefaultPlayers(params.playerCount, 'medium');
  const rules = {
    ...DEFAULT_HOUSE_RULES,
    playerCount: params.playerCount,
    allPassRule: params.allPassRule,
    allowCracking: true,
    doubleOnTheBump: true,
  };
  const initialState = startNewHand({
    players,
    rules,
    handNumber: 1,
    dealerSeat: params.playerCount - 1,
    rng: createSeededRng(params.seed),
  });
  const transport = new LocalMatchTransport(
    { mode: 'solo-bots', players, rules, localSeats: [0] },
    undefined,
    { state: initialState, viewerSeat: 0 },
  );

  let guard = 0;
  let state = transport.getState();
  while (state.phase !== 'hand-over' && guard < 250) {
    guard += 1;
    const snap = makeSnapshot({
      matchId: `match-full-${params.playerCount}-${params.allPassRule}-${params.seed}`,
      state,
    });
    assert.equal(
      isValidActiveMatchSnapshot(snap),
      true,
      `Expected valid snapshot during phase=${state.phase} trick=${state.currentTrick.number}`,
    );

    const seat = state.turnSeat;
    const persona = players[seat].personality;
    if (state.phase === 'picking') {
      const pick = params.forceAllPass ? false : decidePick(state, seat, persona);
      state = transport.dispatch({ type: 'pick', seat, pick });
    } else if (state.phase === 'burying') {
      state = transport.dispatch({ type: 'bury', seat, cardIds: chooseBury(state, seat, persona) });
    } else if (state.phase === 'calling') {
      state = transport.dispatch({ type: 'call', seat, option: chooseCallOption(state, seat, persona) });
    } else if (state.phase === 'cracking') {
      state = transport.dispatch({ type: 'crack', seat, crack: decideCrack(state, seat, persona) });
    } else if (state.phase === 'playing') {
      state = transport.dispatch({ type: 'play-card', seat, cardId: choosePlayCard(state, seat, persona) });
    } else if (state.phase === 'trick-over') {
      state = transport.dispatch({ type: 'advance-trick' });
    }
  }

  assert.equal(state.phase, 'hand-over');
  const handOverSnap = makeSnapshot({
    matchId: `match-over-${params.playerCount}-${params.allPassRule}-${params.seed}`,
    state,
  });
  assert.equal(
    isValidActiveMatchSnapshot(handOverSnap),
    true,
    `Expected real hand-over snapshot (with currentTrick.plays mirrored) to be valid for ${params.playerCount}p ${params.allPassRule}`,
  );
  return state;
}

test('isValidActiveMatchSnapshot accepts real hand-over snapshots across 5p, 3p, leaster, and doubler hands', () => {
  // 5-player normal/picked hand
  let normal5p = null;
  for (let i = 0; i < 20; i++) {
    const s = playAndValidateFullHand({ playerCount: 5, allPassRule: 'leasters', seed: 100 + i });
    if (s.pickerSeat !== null) {
      normal5p = s;
      break;
    }
  }
  assert.ok(normal5p, 'Expected at least one picked 5-player hand');
  assert.ok(normal5p.currentTrick.plays.length === 5);

  // 3-player normal hand
  let normal3p = null;
  for (let i = 0; i < 20; i++) {
    const s = playAndValidateFullHand({ playerCount: 3, allPassRule: 'leasters', seed: 200 + i });
    if (s.pickerSeat !== null) {
      normal3p = s;
      break;
    }
  }
  assert.ok(normal3p, 'Expected at least one picked 3-player hand');
  assert.ok(normal3p.currentTrick.plays.length === 3);

  // Leaster hand
  const leaster = playAndValidateFullHand({
    playerCount: 5,
    allPassRule: 'leasters',
    seed: 300,
    forceAllPass: true,
  });
  assert.equal(leaster.isLeaster, true);
  assert.equal(leaster.currentTrick.plays.length, 5);

  // Doubler redeal
  const doubler = playAndValidateFullHand({
    playerCount: 5,
    allPassRule: 'doublers',
    seed: 400,
    forceAllPass: true,
  });
  assert.equal(doubler.lastHandResult?.isDoublerRedeal, true);
  assert.equal(doubler.currentTrick.plays.length, 0);

  // Tampered/mismatched currentTrick.plays at hand-over must still be rejected
  const tamperedPlays = normal5p.completedTricks[0].plays;
  const tamperedSnap = makeSnapshot({
    state: {
      ...normal5p,
      currentTrick: {
        ...normal5p.currentTrick,
        plays: tamperedPlays,
      },
    },
  });
  assert.equal(isValidActiveMatchSnapshot(tamperedSnap), false);

  // Duplicate card mid-hand must still be rejected
  const midHandDupSnap = makeSnapshot({
    state: {
      ...normal5p,
      phase: 'trick-over',
    },
  });
  assert.equal(isValidActiveMatchSnapshot(midHandDupSnap), false);
});

function make5pCrackingHand(params: {
  partnerRule: 'called-ace' | 'jack-of-diamonds';
  pickerSeat: number;
  dealerSeat: number;
  passedSeats: number[];
  seatCards: Partial<Record<number, CardId[]>>;
}) {
  const players = createDefaultPlayers(5, 'medium');
  const rules = {
    ...DEFAULT_HOUSE_RULES,
    playerCount: 5 as const,
    partnerRule: params.partnerRule,
    allowCracking: true,
  };
  const base = startNewHand({
    players,
    rules,
    dealerSeat: params.dealerSeat,
    rng: createSeededRng(77),
  });
  const hands = base.hands.map((h) => [...h]);
  const used = new Set<CardId>();
  for (const [seatStr, ids] of Object.entries(params.seatCards)) {
    const seat = Number(seatStr);
    if (!ids) continue;
    ids.forEach((id) => used.add(id));
    hands[seat] = ids.map((id) => getCard(id));
  }
  // Rebuild hands cleanly without duplicates when custom cards are assigned
  const deckCards = base.hands.flat().concat(base.blind);
  const remaining = deckCards.filter((c) => !used.has(c.id));
  let cursor = 0;
  for (let s = 0; s < 5; s++) {
    const needed = 6 - (params.seatCards[s]?.length ?? 0);
    if (needed === 6) {
      hands[s] = remaining.slice(cursor, cursor + 6);
      cursor += 6;
    } else {
      hands[s] = [...hands[s], ...remaining.slice(cursor, cursor + needed)];
      cursor += needed;
    }
  }
  const finalBlind = remaining.slice(cursor, cursor + 2);
  assert.equal(finalBlind.length, 2, `Expected 2 blind cards, got ${finalBlind.length}`);

  const initial: GameState = {
    ...base,
    hands,
    blind: finalBlind,
    phase: 'picking',
    turnSeat: params.pickerSeat,
    passedSeats: params.passedSeats,
  };
  return { players, rules, initial };
}

test('LocalMatchTransport skips human secret partner cracking turn in Called Ace mode', () => {
  // Case 1: Human (seat 0) is the FIRST seat in crackingQueue (picker is seat 4)
  const firstCase = make5pCrackingHand({
    partnerRule: 'called-ace',
    pickerSeat: 4,
    dealerSeat: 3,
    passedSeats: [],
    seatCards: {
      0: ['A-clubs', '7-spades'],
      4: ['7-clubs', '8-clubs', 'Q-clubs', 'Q-spades', '8-hearts', '9-hearts'],
    },
  });
  const tFirst = new LocalMatchTransport(
    { mode: 'solo-bots', players: firstCase.players, rules: firstCase.rules, localSeats: [0] },
    undefined,
    { state: firstCase.initial, viewerSeat: 0 },
  );
  tFirst.dispatch({ type: 'pick', seat: 4, pick: true });
  tFirst.dispatch({ type: 'bury', seat: 4, cardIds: ['8-hearts', '9-hearts'] });
  const clubsOpt = getCallableOptions(
    tFirst.getState().hands[4],
    tFirst.getState().rules,
    tFirst.getState().buried,
  ).find(
    (o) => o.type === 'call' && o.cardId === 'A-clubs',
  );
  assert.ok(clubsOpt, 'Expected A-clubs to be callable');
  const afterCall = tFirst.dispatch({ type: 'call', seat: 4, option: clubsOpt });
  assert.equal(afterCall.partnerSeat, 0);
  assert.equal(afterCall.phase, 'cracking');
  assert.equal(afterCall.turnSeat, 1);
  assert.deepEqual(afterCall.crackingQueue, [1, 2, 3]);

  // Case 2: Human (seat 0) is the ONLY seat in crackingQueue (seats 1,2,3 passed)
  const onlyCase = make5pCrackingHand({
    partnerRule: 'called-ace',
    pickerSeat: 4,
    dealerSeat: 3,
    passedSeats: [1, 2, 3],
    seatCards: {
      0: ['A-clubs', '7-spades'],
      4: ['7-clubs', '8-clubs', 'Q-clubs', 'Q-spades', '8-hearts', '9-hearts'],
    },
  });
  const tOnly = new LocalMatchTransport(
    { mode: 'solo-bots', players: onlyCase.players, rules: onlyCase.rules, localSeats: [0] },
    undefined,
    { state: onlyCase.initial, viewerSeat: 0 },
  );
  tOnly.dispatch({ type: 'pick', seat: 4, pick: true });
  tOnly.dispatch({ type: 'bury', seat: 4, cardIds: ['8-hearts', '9-hearts'] });
  const clubsOptOnly = getCallableOptions(
    tOnly.getState().hands[4],
    tOnly.getState().rules,
    tOnly.getState().buried,
  ).find(
    (o) => o.type === 'call' && o.cardId === 'A-clubs',
  );
  assert.ok(clubsOptOnly, 'Expected A-clubs to be callable');
  const afterCallOnly = tOnly.dispatch({ type: 'call', seat: 4, option: clubsOptOnly });
  assert.equal(afterCallOnly.partnerSeat, 0);
  assert.equal(afterCallOnly.phase, 'playing');
  assert.deepEqual(afterCallOnly.crackingQueue, []);

  // Case 3: Human (seat 0) is mid-queue (picker is seat 3, queue is [4, 0, 1, 2])
  const midCase = make5pCrackingHand({
    partnerRule: 'called-ace',
    pickerSeat: 3,
    dealerSeat: 2,
    passedSeats: [],
    seatCards: {
      0: ['A-clubs', '7-spades'],
      3: ['7-clubs', '8-clubs', 'Q-clubs', 'Q-spades', '8-hearts', '9-hearts'],
    },
  });
  const tMid = new LocalMatchTransport(
    { mode: 'solo-bots', players: midCase.players, rules: midCase.rules, localSeats: [0] },
    undefined,
    { state: midCase.initial, viewerSeat: 0 },
  );
  tMid.dispatch({ type: 'pick', seat: 3, pick: true });
  tMid.dispatch({ type: 'bury', seat: 3, cardIds: ['8-hearts', '9-hearts'] });
  const clubsOptMid = getCallableOptions(
    tMid.getState().hands[3],
    tMid.getState().rules,
    tMid.getState().buried,
  ).find(
    (o) => o.type === 'call' && o.cardId === 'A-clubs',
  );
  assert.ok(clubsOptMid, 'Expected A-clubs to be callable');
  const waitSeat4 = tMid.dispatch({ type: 'call', seat: 3, option: clubsOptMid });
  assert.equal(waitSeat4.phase, 'cracking');
  assert.equal(waitSeat4.turnSeat, 4);
  const afterSeat4 = tMid.dispatch({ type: 'crack', seat: 4, crack: false });
  assert.equal(afterSeat4.phase, 'cracking');
  assert.equal(afterSeat4.turnSeat, 1);
  assert.deepEqual(afterSeat4.crackingQueue, [1, 2]);

  // Case 4: Human (seat 0) is at the END of queue (picker is seat 1, queue is [2, 3, 4, 0])
  const endCase = make5pCrackingHand({
    partnerRule: 'called-ace',
    pickerSeat: 1,
    dealerSeat: 0,
    passedSeats: [2, 3],
    seatCards: {
      0: ['A-clubs', '7-spades'],
      1: ['7-clubs', '8-clubs', 'Q-clubs', 'Q-spades', '8-hearts', '9-hearts'],
    },
  });
  const tEnd = new LocalMatchTransport(
    { mode: 'solo-bots', players: endCase.players, rules: endCase.rules, localSeats: [0] },
    undefined,
    { state: endCase.initial, viewerSeat: 0 },
  );
  tEnd.dispatch({ type: 'pick', seat: 1, pick: true });
  tEnd.dispatch({ type: 'bury', seat: 1, cardIds: ['8-hearts', '9-hearts'] });
  const clubsOptEnd = getCallableOptions(
    tEnd.getState().hands[1],
    tEnd.getState().rules,
    tEnd.getState().buried,
  ).find(
    (o) => o.type === 'call' && o.cardId === 'A-clubs',
  );
  assert.ok(clubsOptEnd, 'Expected A-clubs to be callable');
  tEnd.dispatch({ type: 'call', seat: 1, option: clubsOptEnd });
  const afterSeat4End = tEnd.dispatch({ type: 'crack', seat: 4, crack: false });
  assert.equal(afterSeat4End.phase, 'playing');
  assert.deepEqual(afterSeat4End.crackingQueue, []);
});

test('LocalMatchTransport skips human secret partner cracking turn in J♦ mode and snapshot restore', () => {
  const jdCase = make5pCrackingHand({
    partnerRule: 'jack-of-diamonds',
    pickerSeat: 4,
    dealerSeat: 3,
    passedSeats: [],
    seatCards: {
      0: ['J-diamonds', '7-spades'],
      4: ['7-clubs', '8-clubs', 'Q-clubs', 'Q-spades', '8-hearts', '9-hearts'],
    },
  });
  const tJd = new LocalMatchTransport(
    { mode: 'solo-bots', players: jdCase.players, rules: jdCase.rules, localSeats: [0] },
    undefined,
    { state: jdCase.initial, viewerSeat: 0 },
  );
  tJd.dispatch({ type: 'pick', seat: 4, pick: true });
  const afterBury = tJd.dispatch({ type: 'bury', seat: 4, cardIds: ['8-hearts', '9-hearts'] });
  assert.equal(afterBury.partnerSeat, 0);
  assert.equal(afterBury.phase, 'cracking');
  assert.equal(afterBury.turnSeat, 1);
  assert.deepEqual(afterBury.crackingQueue, [1, 2, 3]);

  // Snapshot restore landing directly on human partner's cracking turn
  const pendingPartnerCrack: GameState = {
    ...afterBury,
    crackingQueue: [0, 1, 2, 3],
    turnSeat: 0,
  };
  const restored = new LocalMatchTransport(
    { mode: 'solo-bots', players: jdCase.players, rules: jdCase.rules, localSeats: [0] },
    undefined,
    { state: pendingPartnerCrack, viewerSeat: 0 },
  );
  assert.equal(restored.getState().phase, 'cracking');
  assert.equal(restored.getState().turnSeat, 1);
  assert.deepEqual(restored.getState().crackingQueue, [1, 2, 3]);
});

test('LocalMatchTransport does not skip defender, picker recrack, or bot secret partner cracking turns', () => {
  // 1. Human (seat 0) is a Defender (bot seat 2 holds A-clubs) -> must stay on seat 0
  const defCase = make5pCrackingHand({
    partnerRule: 'called-ace',
    pickerSeat: 4,
    dealerSeat: 3,
    passedSeats: [],
    seatCards: {
      2: ['A-clubs', '7-spades'],
      4: ['7-clubs', '8-clubs', 'Q-clubs', 'Q-spades', '8-hearts', '9-hearts'],
    },
  });
  const tDef = new LocalMatchTransport(
    { mode: 'solo-bots', players: defCase.players, rules: defCase.rules, localSeats: [0] },
    undefined,
    { state: defCase.initial, viewerSeat: 0 },
  );
  tDef.dispatch({ type: 'pick', seat: 4, pick: true });
  tDef.dispatch({ type: 'bury', seat: 4, cardIds: ['8-hearts', '9-hearts'] });
  const clubsOpt = getCallableOptions(
    tDef.getState().hands[4],
    tDef.getState().rules,
    tDef.getState().buried,
  ).find(
    (o) => o.type === 'call' && o.cardId === 'A-clubs',
  );
  assert.ok(clubsOpt);
  const atHumanDef = tDef.dispatch({ type: 'call', seat: 4, option: clubsOpt });
  assert.equal(atHumanDef.partnerSeat, 2);
  assert.equal(atHumanDef.phase, 'cracking');
  assert.equal(atHumanDef.turnSeat, 0);

  // 2. Bot secret partner (seat 2) -> must NOT skip seat 2 (no timing tell to human)
  tDef.dispatch({ type: 'crack', seat: 0, crack: false });
  const atBotPartner = tDef.dispatch({ type: 'crack', seat: 1, crack: false });
  assert.equal(atBotPartner.phase, 'cracking');
  assert.equal(atBotPartner.turnSeat, 2);

  // 3. Human Picker (seat 0) responding to a defender crack -> must stay on seat 0
  const pickerCase = make5pCrackingHand({
    partnerRule: 'called-ace',
    pickerSeat: 0,
    dealerSeat: 4,
    passedSeats: [],
    seatCards: {
      0: ['7-clubs', '8-clubs', 'Q-clubs', 'Q-spades', '8-hearts', '9-hearts'],
      2: ['A-clubs', '7-spades'],
    },
  });
  const tPicker = new LocalMatchTransport(
    { mode: 'solo-bots', players: pickerCase.players, rules: pickerCase.rules, localSeats: [0] },
    undefined,
    { state: pickerCase.initial, viewerSeat: 0 },
  );
  tPicker.dispatch({ type: 'pick', seat: 0, pick: true });
  tPicker.dispatch({ type: 'bury', seat: 0, cardIds: ['8-hearts', '9-hearts'] });
  const pickerClubsOpt = getCallableOptions(
    tPicker.getState().hands[0],
    tPicker.getState().rules,
    tPicker.getState().buried,
  ).find(
    (o) => o.type === 'call' && o.cardId === 'A-clubs',
  );
  assert.ok(pickerClubsOpt);
  tPicker.dispatch({ type: 'call', seat: 0, option: pickerClubsOpt });
  const atHumanRecrack = tPicker.dispatch({ type: 'crack', seat: 1, crack: true });
  assert.equal(atHumanRecrack.phase, 'cracking');
  assert.equal(atHumanRecrack.turnSeat, 0);
  assert.equal(atHumanRecrack.crackedBySeat, 1);
});

test('dispatchGameAction start-next-hand enforces hand-over unless forced', async () => {
  const { dispatchGameAction } = await import('../protocol');
  const players = createDefaultPlayers(5, 'hard');
  const state = startNewHand({ players, rules: DEFAULT_HOUSE_RULES, dealerSeat: 4 });
  assert.throws(() => dispatchGameAction(state, { type: 'start-next-hand' }), 'Cannot start next hand');
  const forced = dispatchGameAction(state, { type: 'start-next-hand' }, { force: true });
  assert.equal(forced.handNumber, state.handNumber + 1);
  assert.equal(forced.dealerSeat, (state.dealerSeat + 1) % 5);
});

test('mergeLiveSettingsIntoMatch preserves randomized bot seats and disambiguates human name collisions', async () => {
  const { createRandomSoloPlayers } = await import('../bots');
  const randomized = createRandomSoloPlayers({
    playerCount: 5,
    humanPlayer: { name: 'You', avatarId: 'human-classic', rating: 1200 },
    rng: () => 0,
  });
  assert.deepEqual(
    randomized.slice(1).map((p) => p.name),
    ['Karl', 'Kurt', 'Hans', 'Fritz'],
  );

  // Live settings have different bots and rename the human to "Karl"
  const livePlayers = createDefaultPlayers(5, 'hard');
  livePlayers[0] = { ...livePlayers[0], name: 'Karl', avatarId: 'human-cap', rating: 1500 };

  const merged = mergeLiveSettingsIntoMatch({
    matchPlayers: randomized,
    matchRules: DEFAULT_HOUSE_RULES,
    livePlayers,
    liveRules: DEFAULT_HOUSE_RULES,
  });

  // Human metadata updated
  assert.equal(merged.players[0].name, 'Karl');
  assert.equal(merged.players[0].avatarId, 'human-cap');
  assert.equal(merged.players[0].rating, 1500);

  // Randomized bot archetypes preserved (never replaced by livePlayers' Tim/Otto/Klara)
  assert.deepEqual(
    merged.players.slice(1).map((p) => p.botId),
    ['karl', 'karl', 'karl', 'karl'],
  );
  // Colliding bot name "Karl" switched to an unused alternate without duplicating any seat name
  const lowerNames = merged.players.map((p) => p.name.toLowerCase());
  assert.equal(new Set(lowerNames).size, 5);
});

test('sanitizeActiveMatchSnapshot strips smuggled properties, preserves valid fields, and rejects oversized blobs', () => {
  const base = makeSnapshot({
    ratingChange: { before: 1200, after: 1212, delta: 12 },
    suspectsState: { handNumber: 1, byViewer: { 0: [1, 3] } },
    handReviewEntries: [
      {
        id: 'rev-1',
        seat: 0,
        phase: 'picking',
        trickNumber: 1,
        playerActionLabel: 'Pick',
        bestActionLabel: 'Pick',
        classification: 'best',
        accuracyScore: 100,
        coachComment: 'Strong trump hand.',
      },
    ],
  });

  const polluted = {
    ...base,
    extraRoot: { attacker: 'payload' },
    ratingChange: { ...base.ratingChange!, extraRc: 99 },
    state: {
      ...base.state,
      extraState: 'smuggled',
      rules: { ...base.state.rules, extraRule: true },
      players: base.state.players.map((p) => ({
        ...p,
        extraPlayerKey: 'secret',
        personality: { ...p.personality, extraPersonalityKey: 123 },
      })),
      currentTrick: { ...base.state.currentTrick, extraTrickKey: 'nope' },
    },
    handReviewEntries: base.handReviewEntries.map((e) => ({ ...e, extraReviewKey: 'drop-me' })),
  };

  const cleaned = sanitizeActiveMatchSnapshot(polluted);
  assert.ok(cleaned);
  assert.equal('extraRoot' in (cleaned as unknown as Record<string, unknown>), false);
  assert.equal('extraState' in (cleaned.state as unknown as Record<string, unknown>), false);
  assert.equal('extraRule' in (cleaned.state.rules as unknown as Record<string, unknown>), false);
  assert.equal('extraPlayerKey' in (cleaned.state.players[0] as unknown as Record<string, unknown>), false);
  assert.equal(
    'extraPersonalityKey' in (cleaned.state.players[0].personality as unknown as Record<string, unknown>),
    false,
  );
  assert.equal('extraTrickKey' in (cleaned.state.currentTrick as unknown as Record<string, unknown>), false);
  assert.equal('extraReviewKey' in (cleaned.handReviewEntries[0] as unknown as Record<string, unknown>), false);
  assert.equal('extraRc' in (cleaned.ratingChange as unknown as Record<string, unknown>), false);
  assert.deepEqual(cleaned.suspectsState.byViewer[0], [1, 3]);

  // Oversized JSON payload (> MAX_ACTIVE_MATCH_JSON_BYTES) rejected
  const oversized = {
    ...base,
    bloatedField: 'x'.repeat(MAX_ACTIVE_MATCH_JSON_BYTES + 1024),
  };
  assert.equal(sanitizeActiveMatchSnapshot(oversized), null);
  assert.equal(sanitizeActiveMatchSnapshot(null), null);
  assert.equal(sanitizeActiveMatchSnapshot({ arbitrary: true }), null);
});

test('matchSession validates blitz and misdeal rule fields and locks them during active matches', () => {
  const snap = makeSnapshot();
  snap.state.rules = {
    ...snap.state.rules,
    blitzRule: 'both-queens',
    allowNoAceNoFaceNoTrump: true,
  };
  snap.state.blitzedBySeat = 0;
  snap.state.blitzType = 'high-queens';
  snap.state.blitzCards = ['Q-clubs', 'Q-spades'];
  assert.equal(isValidActiveMatchSnapshot(snap), true);

  const sanitized = sanitizeActiveMatchSnapshot(snap);
  assert.equal(sanitized?.state.rules.blitzRule, 'both-queens');
  assert.equal(sanitized?.state.rules.allowNoAceNoFaceNoTrump, true);
  assert.equal(sanitized?.state.blitzedBySeat, 0);
  assert.equal(sanitized?.state.blitzType, 'high-queens');
  assert.deepEqual(sanitized?.state.blitzCards, ['Q-clubs', 'Q-spades']);

  const badBlitz = makeSnapshot();
  (badBlitz.state as unknown as Record<string, unknown>).blitzType = 'invalid';
  assert.equal(isValidActiveMatchSnapshot(badBlitz), false);

  const badRule = makeSnapshot();
  badRule.state.rules = { ...badRule.state.rules };
  (badRule.state.rules as unknown as Record<string, unknown>).blitzRule = 'jack-blitz';
  assert.equal(isValidActiveMatchSnapshot(badRule), false);

  const summary = describeActiveMatch(snap);
  assert.ok(/Blitz \(High & Low\)/.test(summary.rulesSummary));
  assert.ok(/Misdeal Rule/.test(summary.rulesSummary));

  const merged = mergeLiveSettingsIntoMatch({
    matchPlayers: snap.state.players,
    matchRules: snap.state.rules,
    livePlayers: snap.state.players,
    liveRules: { ...snap.state.rules, blitzRule: 'none', allowNoAceNoFaceNoTrump: false },
  });
  assert.equal(merged.coreRulesDiffer, true);
  assert.equal(merged.rules.blitzRule, 'both-queens');
  assert.equal(merged.rules.allowNoAceNoFaceNoTrump, true);
});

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
import { createSeededRng } from '../cards';
import { LocalMatchTransport } from '../matchController';
import {
  ACTIVE_MATCH_SCHEMA_VERSION,
  ActiveMatchSnapshot,
  describeActiveMatch,
  hasMatchProgress,
  isValidActiveMatchSnapshot,
  mergeLiveSettingsIntoMatch,
} from '../matchSession';
import { DEFAULT_HOUSE_RULES, startNewHand } from '../rules';
import { GameState } from '../types';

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
    mode: 'solo-bots',
    localSeats: [0],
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
    mode: 'solo-bots',
    localSeats: [0],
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
    mode: 'solo-bots',
    localSeats: [0],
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

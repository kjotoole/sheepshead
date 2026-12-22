import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultPlayers } from '../ai';
import { createPassAndPlayPlayers, LocalMatchTransport } from '../matchController';
import {
  ACTIVE_MATCH_SCHEMA_VERSION,
  ActiveMatchSnapshot,
  describeActiveMatch,
  hasMatchProgress,
  isValidActiveMatchSnapshot,
  mergeLiveSettingsIntoMatch,
} from '../matchSession';
import { DEFAULT_HOUSE_RULES } from '../rules';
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
    confirmedSeat: transport.getConfirmedSeat(),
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

test('describeActiveMatch formats solo-bots and pass-and-play summaries across phases', () => {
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

  const pnpPlayers = createPassAndPlayPlayers(createDefaultPlayers(3, 'medium'), [0, 1], {
    0: 'Alice',
    1: 'Bob',
  });
  const pnpRules = { ...DEFAULT_HOUSE_RULES, playerCount: 3 as const, allowCracking: false };
  const pnpTransport = new LocalMatchTransport(
    {
      mode: 'pass-and-play',
      players: pnpPlayers,
      rules: pnpRules,
      localSeats: [0, 1],
    },
    2,
  );
  const pnpState: GameState = {
    ...pnpTransport.getState(),
    scores: [6, -2, -4],
  };
  const pnpSummary = describeActiveMatch(
    makeSnapshot({
      mode: 'pass-and-play',
      localSeats: [0, 1],
      state: pnpState,
    }),
  );
  assert.equal(pnpSummary.modeLabel, 'Pass & Play');
  assert.equal(pnpSummary.rulesSummary, '3-Player · 1 vs. 2 · Leasters');
  assert.equal(pnpSummary.scoreSummary, 'Alice +6 · Bob -2');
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

  // Pass & Play preserves human seats even if livePlayers has bots in those seats
  const pnpMatchPlayers = createPassAndPlayPlayers(matchPlayers, [0, 2], {
    0: 'Alice',
    2: 'Charlie',
  });
  const mergedPnp = mergeLiveSettingsIntoMatch({
    matchPlayers: pnpMatchPlayers,
    matchRules,
    livePlayers: createDefaultPlayers(5, 'hard'),
    liveRules: matchRules,
    mode: 'pass-and-play',
    localSeats: [0, 2],
  });
  assert.equal(mergedPnp.coreRulesDiffer, false);
  assert.equal(mergedPnp.players[2].isHuman, true);
  assert.equal(mergedPnp.players[2].name, 'Charlie');
  assert.equal(mergedPnp.players[1].isHuman, false);
});

test('LocalMatchTransport restores mid-hand snapshots and enforces Pass & Play privacy handoff', () => {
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
      confirmedSeat: 0,
    },
  );
  assert.equal(restoredSolo.getState().turnSeat, 1);
  assert.deepEqual(restoredSolo.getState().passedSeats, [0]);
  assert.equal(restoredSolo.getPendingHandoffSeat(), null);
  const nextSolo = restoredSolo.dispatch({ type: 'pick', seat: 1, pick: false });
  assert.equal(nextSolo.turnSeat, 2);

  // Multi-human Pass & Play must require privacy handoff on restore when turn is on a local human
  const pnpPlayers = createPassAndPlayPlayers(players, [0, 1]);
  const pnpOriginal = new LocalMatchTransport(
    {
      mode: 'pass-and-play',
      players: pnpPlayers,
      rules: DEFAULT_HOUSE_RULES,
      localSeats: [0, 1],
    },
    4, // seat 0 acts first
  );
  pnpOriginal.confirmHandoff(0);
  pnpOriginal.dispatch({ type: 'pick', seat: 0, pick: false });
  pnpOriginal.confirmHandoff(1);

  const restoredPnp = new LocalMatchTransport(
    {
      mode: 'pass-and-play',
      players: pnpPlayers,
      rules: DEFAULT_HOUSE_RULES,
      localSeats: [0, 1],
    },
    undefined,
    {
      state: pnpOriginal.getState(),
      viewerSeat: pnpOriginal.getViewerSeat(),
      confirmedSeat: pnpOriginal.getConfirmedSeat(),
      requireHandoffOnRestore: true,
    },
  );

  assert.equal(restoredPnp.getViewerSeat(), 1);
  assert.equal(restoredPnp.getPendingHandoffSeat(), 1);
  restoredPnp.confirmHandoff(1);
  assert.equal(restoredPnp.getPendingHandoffSeat(), null);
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

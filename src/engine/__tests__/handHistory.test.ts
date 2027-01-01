import assert from 'node:assert/strict';
import test from 'node:test';
import {
  chooseBury,
  chooseCallOption,
  choosePlayCard,
  createDefaultPlayers,
  decideCrack,
  decidePick,
  makePersonality,
} from '../ai';
import { createSeededRng } from '../cards';
import { evaluateHumanDecision } from '../coachReview';
import {
  analyzeCompletedHand,
  appendActionToHandTape,
  buildCompletedHandRecordFromTape,
  canCreateHandTape,
  createInProgressHandTape,
  replayHandTimeline,
} from '../handHistory';
import {
  computeHandHistoryStats,
  extractHandHistorySummary,
  filterHandHistorySummaries,
  formatHandHistoryContract,
  getAdjacentMatchHands,
  HAND_HISTORY_SCHEMA_VERSION,
  isValidHandHistoryId,
  mergeHandHistorySummaries,
  resolveViewerRole,
  toCallOptionLabel,
  validateCompletedHandRecord,
  validateHandHistorySummary,
  validateInitialDeal,
  validateInProgressHandTape,
  validateRecordedHandAction,
} from '../handHistoryMeta';
import { dispatchGameAction, GameAction } from '../protocol';
import { DEFAULT_HOUSE_RULES, startNewHand } from '../rules';
import { GameState, HouseRules } from '../types';

function playFullSimulatedHand(opts: {
  rules: HouseRules;
  seed: number;
  dealerSeat?: number;
  viewerSeat?: number;
  handNumber?: number;
  forceAllPass?: boolean;
  skipViewerPartnerCrack?: boolean;
  doublerMultiplier?: number;
}) {
  const rng = createSeededRng(opts.seed);
  const players = createDefaultPlayers(opts.rules.playerCount);
  const viewerSeat = opts.viewerSeat ?? 0;
  let state: GameState = startNewHand({
    players,
    rules: opts.rules,
    dealerSeat: opts.dealerSeat ?? 0,
    handNumber: opts.handNumber ?? 1,
    doublerMultiplier: opts.doublerMultiplier ?? 1,
    rng,
  });

  let tape = createInProgressHandTape(state, state.scores);
  const reviewEntries = [];
  const personality = makePersonality('balanced', 'hard');

  let guard = 0;
  while (state.phase !== 'hand-over' && guard++ < 120) {
    if (state.phase === 'trick-over') {
      state = dispatchGameAction(state, { type: 'advance-trick' });
      continue;
    }

    const seat = state.turnSeat;
    if (
      opts.skipViewerPartnerCrack &&
      state.phase === 'cracking' &&
      seat === viewerSeat &&
      !state.goingAlone &&
      state.partnerSeat === viewerSeat
    ) {
      // Simulate offline LocalMatchTransport auto-skipping without appending to tape
      state = dispatchGameAction(state, { type: 'crack', seat, crack: false });
      continue;
    }

    let action: GameAction;
    if (state.phase === 'picking') {
      const pick = opts.forceAllPass ? false : decidePick(state, seat, personality);
      action = { type: 'pick', seat, pick };
    } else if (state.phase === 'burying') {
      action = { type: 'bury', seat, cardIds: chooseBury(state, seat, personality) };
    } else if (state.phase === 'calling') {
      action = { type: 'call', seat, option: chooseCallOption(state, seat, personality) };
    } else if (state.phase === 'cracking') {
      action = { type: 'crack', seat, crack: decideCrack(state, seat, personality) };
    } else {
      const cardId = choosePlayCard(state, seat, personality);
      action = { type: 'play-card', seat, cardId };
    }

    if (seat === viewerSeat) {
      const entry = evaluateHumanDecision(state, action);
      if (entry) reviewEntries.push(entry);
    }

    tape = appendActionToHandTape(tape, action);
    state = dispatchGameAction(state, action);
  }

  assert.equal(state.phase, 'hand-over', 'simulated hand must reach hand-over');
  return { tape, finalState: state, reviewEntries, viewerSeat };
}

test('full 5P Called Ace hand archives, validates, and replays deterministically', () => {
  const { tape, finalState } = playFullSimulatedHand({
    rules: { ...DEFAULT_HOUSE_RULES, playerCount: 5, partnerRule: 'called-ace', allowCracking: true },
    seed: 42,
    viewerSeat: 0,
  });

  // canCreateHandTape must reject mid-hand / completed states
  assert.equal(canCreateHandTape(finalState), false);
  const freshState = startNewHand({
    players: createDefaultPlayers(5),
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 0,
    rng: createSeededRng(42),
  });
  assert.equal(canCreateHandTape(freshState), true);
  assert.equal(canCreateHandTape({ ...freshState, passedSeats: [1] }), false);
  assert.equal(canCreateHandTape({ ...freshState, pickerSeat: 1 }), false);
  assert.equal(canCreateHandTape({ ...freshState, blind: [freshState.blind[0]] }), false);

  const record = buildCompletedHandRecordFromTape({
    id: 'solo_match1_h1',
    mode: 'solo-bots',
    matchId: 'solo_match1',
    tape,
    finalState,
    viewerSeat: 0,
    completedAt: 1_700_000_000_000,
    includeMonteCarlo: false,
  });

  assert.equal(record.version, HAND_HISTORY_SCHEMA_VERSION);
  assert.equal(record.mode, 'solo-bots');
  assert.equal(record.actions.length > 0, true);
  assert.equal(record.review.entries.length > 0, true);

  const validated = validateCompletedHandRecord(JSON.parse(JSON.stringify(record)));
  assert.ok(validated, 'serialized CompletedHandRecord must pass validation');
  assert.equal(validated.id, record.id);
  assert.equal(validated.initialHands.flat().length + validated.initialBlind.length, 32);

  const timeline = replayHandTimeline(record);
  assert.equal(timeline.frames[0].kind, 'deal');
  assert.equal(timeline.frames[timeline.frames.length - 1].kind, 'hand-over');
  assert.deepEqual(timeline.finalState.scores, finalState.scores);
  assert.equal(timeline.finalState.completedTricks.length, 6);
  assert.equal(timeline.decisionFrameIndices.length, record.review.entries.length);
});

test('3P, Jack of Diamonds, Leaster, and Doubler Redeal hands all replay accurately', () => {
  // 3-player
  const p3 = playFullSimulatedHand({
    rules: { ...DEFAULT_HOUSE_RULES, playerCount: 3, allowCracking: true },
    seed: 101,
    viewerSeat: 1,
  });
  const rec3 = buildCompletedHandRecordFromTape({
    id: 'online_ROOM3_h1_s1',
    mode: 'online-multiplayer',
    matchId: 'online_ROOM3',
    roomCode: 'ROOM3',
    tape: p3.tape,
    finalState: p3.finalState,
    viewerSeat: 1,
  });
  assert.ok(validateCompletedHandRecord(rec3));
  assert.equal(replayHandTimeline(rec3).finalState.completedTricks.length, p3.finalState.completedTricks.length);

  // 5P J♦
  const jd = playFullSimulatedHand({
    rules: { ...DEFAULT_HOUSE_RULES, playerCount: 5, partnerRule: 'jack-of-diamonds' },
    seed: 202,
    viewerSeat: 2,
  });
  const recJd = buildCompletedHandRecordFromTape({
    id: 'solo_jd_h1_s2',
    mode: 'solo-bots',
    matchId: 'solo_jd',
    tape: jd.tape,
    finalState: jd.finalState,
    viewerSeat: 2,
  });
  assert.ok(validateCompletedHandRecord(recJd));
  assert.deepEqual(replayHandTimeline(recJd).finalState.scores, jd.finalState.scores);

  // Leaster
  const leaster = playFullSimulatedHand({
    rules: { ...DEFAULT_HOUSE_RULES, playerCount: 5, allPassRule: 'leasters' },
    seed: 303,
    forceAllPass: true,
  });
  const recLeaster = buildCompletedHandRecordFromTape({
    id: 'solo_leaster_h1',
    mode: 'solo-bots',
    matchId: 'solo_leaster',
    tape: leaster.tape,
    finalState: leaster.finalState,
    viewerSeat: 0,
  });
  assert.equal(recLeaster.isLeaster, true);
  assert.equal(recLeaster.viewerRole, 'leaster');
  assert.equal(recLeaster.contractSummary, 'Leaster');
  assert.deepEqual(replayHandTimeline(recLeaster).finalState.scores, leaster.finalState.scores);

  // Doubler redeal
  const doubler = playFullSimulatedHand({
    rules: { ...DEFAULT_HOUSE_RULES, playerCount: 5, allPassRule: 'doublers' },
    seed: 404,
    forceAllPass: true,
  });
  const recDoubler = buildCompletedHandRecordFromTape({
    id: 'solo_doubler_h1',
    mode: 'solo-bots',
    matchId: 'solo_doubler',
    tape: doubler.tape,
    finalState: doubler.finalState,
    viewerSeat: 0,
  });
  assert.equal(recDoubler.isDoublerRedeal, true);
  assert.equal(recDoubler.viewerWon, false);
  assert.ok(/Doubler/.test(recDoubler.contractSummary));
  assert.deepEqual(replayHandTimeline(recDoubler).finalState.scores, doubler.finalState.scores);
});

test('replayHandTimeline and analyzeCompletedHand handle offline auto-skipped partner crack', () => {
  let foundSkipCase = false;
  for (let seed = 1; seed <= 40; seed++) {
    const sim = playFullSimulatedHand({
      rules: { ...DEFAULT_HOUSE_RULES, playerCount: 5, partnerRule: 'called-ace', allowCracking: true },
      seed,
      viewerSeat: 0,
      skipViewerPartnerCrack: true,
    });
    if (!sim.finalState.goingAlone && sim.finalState.partnerSeat === 0 && !sim.finalState.isLeaster) {
      foundSkipCase = true;
      const rec = buildCompletedHandRecordFromTape({
        id: `solo_skip_s${seed}_h1`,
        mode: 'solo-bots',
        matchId: `solo_skip_s${seed}`,
        tape: sim.tape,
        finalState: sim.finalState,
        viewerSeat: 0,
      });
      const timeline = replayHandTimeline(rec);
      assert.deepEqual(timeline.finalState.scores, sim.finalState.scores);
      const analysis = analyzeCompletedHand({
        handNumber: rec.handNumber,
        dealerSeat: rec.dealerSeat,
        doublerMultiplier: rec.doublerMultiplier,
        scoresBefore: rec.scoresBefore,
        initialHands: rec.initialHands,
        initialBlind: rec.initialBlind,
        players: rec.players,
        rules: rec.rules,
        actions: rec.actions,
        viewerSeat: 0,
      });
      assert.equal(analysis.entries.length > 0, true);
      break;
    }
  }
  assert.equal(foundSkipCase, true, 'should find a seed where viewer is secret partner');
});

test('validators reject prototype pollution, invalid IDs, duplicate cards, and malformed actions', () => {
  assert.equal(isValidHandHistoryId('solo_abc123_h1'), true);
  assert.equal(isValidHandHistoryId('../etc/passwd'), false);
  assert.equal(isValidHandHistoryId('a'), false);
  assert.equal(isValidHandHistoryId(''), false);

  const polluted = JSON.parse('{"type":"pick","seat":0,"pick":true,"__proto__":{"polluted":true}}');
  assert.equal(validateRecordedHandAction(polluted, 5), null);
  assert.equal(validateRecordedHandAction({ type: 'pick', seat: 9, pick: true }, 5), null);
  assert.equal(validateRecordedHandAction({ type: 'bury', seat: 0, cardIds: ['Q-clubs', 'Q-clubs'] }, 5), null);
  assert.equal(validateRecordedHandAction({ type: 'call', seat: 0, option: { type: 'call', suit: 'clubs', rank: 'A', cardId: 'A-spades' } }, 5), null);
  assert.equal(validateRecordedHandAction({ type: 'play-card', seat: 0, cardId: 'Z-clubs' }, 5), null);
  assert.equal(validateInProgressHandTape({ handNumber: 1, dealerSeat: 0, doublerMultiplier: 1, scoresBefore: [0, 0, 0, 0, 0], initialHands: [], initialBlind: [], actions: [] }, 5), null);

  const { tape, finalState } = playFullSimulatedHand({ rules: DEFAULT_HOUSE_RULES, seed: 55 });
  const rec = buildCompletedHandRecordFromTape({
    id: 'valid_test_h1',
    mode: 'solo-bots',
    matchId: 'valid_test',
    tape,
    finalState,
    viewerSeat: 0,
  });

  // Duplicate card in initial deal must fail
  const dupHands = rec.initialHands.map((h) => [...h]);
  dupHands[1][0] = dupHands[0][0];
  assert.equal(validateCompletedHandRecord({ ...rec, initialHands: dupHands }), null);

  // Invalid summary version must fail
  assert.equal(validateHandHistorySummary({ ...extractHandHistorySummary(rec), version: 99 }), null);
});

test('merge, filter, stats, contract formatting, role resolution, and adjacent match navigation', () => {
  const mk = (id: string, handNumber: number, completedAt: number, mode: 'solo-bots' | 'online-multiplayer', delta: number, accuracy: number | null, mistakes = 0, blunders = 0) => {
    const sim = playFullSimulatedHand({ rules: DEFAULT_HOUSE_RULES, seed: 10 + handNumber });
    const base = buildCompletedHandRecordFromTape({
      id,
      mode,
      matchId: mode === 'online-multiplayer' ? 'match_online' : 'match_solo',
      tape: sim.tape,
      finalState: sim.finalState,
      viewerSeat: 0,
      completedAt,
    });
    return {
      ...extractHandHistorySummary(base),
      viewerDelta: delta,
      viewerWon: delta > 0,
      accuracy,
      decisionCount: accuracy === null ? 0 : 6,
      moveCounts: { best: 3, good: 2, mistake: mistakes, blunder: blunders },
    };
  };

  const h1 = mk('hand_0001', 1, 1000, 'solo-bots', 2, 92, 0, 0);
  const h2 = mk('hand_0002', 2, 2000, 'online-multiplayer', -4, 68, 1, 1);
  const h3 = mk('hand_0003', 3, 3000, 'online-multiplayer', 6, 86, 1, 0);

  const merged = mergeHandHistorySummaries([h1, h2], [{ ...h2, syncedToServer: true }, h3]);
  assert.equal(merged.length, 3);
  assert.equal(merged[0].id, 'hand_0003');
  assert.equal(merged.find((i) => i.id === 'hand_0002')?.syncedToServer, true);

  assert.equal(filterHandHistorySummaries(merged, { mode: 'online-multiplayer' }).length, 2);
  assert.equal(filterHandHistorySummaries(merged, { outcome: 'wins' }).length, 2);
  assert.equal(filterHandHistorySummaries(merged, { outcome: 'losses' }).length, 1);
  assert.equal(filterHandHistorySummaries(merged, { mistakesOnly: true }).length, 2);

  const stats = computeHandHistoryStats(merged);
  assert.equal(stats.totalHands, 3);
  assert.equal(stats.onlineHands, 2);
  assert.equal(stats.soloHands, 1);
  assert.equal(stats.wins, 2);
  assert.equal(stats.losses, 1);
  assert.equal(stats.netScore, 4);
  assert.equal(stats.avgAccuracy, Math.round((92 + 68 + 86) / 3));
  assert.equal(stats.mistakeHands, 2);
  assert.equal(stats.recentAccuracies.length, 3);

  const adj = getAdjacentMatchHands(merged, h2);
  assert.equal(adj.prev, null);
  assert.equal(adj.next?.id, 'hand_0003');
  assert.equal(adj.total, 2);

  assert.equal(
    formatHandHistoryContract({
      rules: { playerCount: 5, partnerRule: 'called-ace' },
      isLeaster: false,
      isDoublerRedeal: false,
      goingAlone: false,
      pickerSeat: 0,
      calledCardId: 'A-clubs',
      calledIsUnknown: true,
      crackedBySeat: 1,
      recracked: false,
      doublerMultiplier: 1,
    }),
    'Called A♣ (Unknown) · Cracked 2x',
  );
  assert.equal(
    resolveViewerRole({ isLeaster: false, pickerSeat: 0, partnerSeat: null, goingAlone: true }, 0),
    'solo',
  );
  assert.equal(
    resolveViewerRole({ isLeaster: false, pickerSeat: 1, partnerSeat: 2, goingAlone: false }, 2),
    'partner',
  );
  assert.equal(
    resolveViewerRole({ isLeaster: false, pickerSeat: 1, partnerSeat: 2, goingAlone: false }, 3),
    'defender',
  );
  assert.equal(
    resolveViewerRole({ isLeaster: false, pickerSeat: 1, partnerSeat: null, goingAlone: false }, 1),
    'picker',
  );
  assert.equal(
    resolveViewerRole({ isLeaster: true, pickerSeat: null, partnerSeat: null, goingAlone: false }, 0),
    'leaster',
  );
  assert.equal(
    resolveViewerRole({ isLeaster: false, pickerSeat: 1, partnerSeat: 2, goingAlone: true }, 2),
    'defender',
  );

  // Additional adjacent match checks (middle, end, missing)
  const h4 = mk('hand_0004', 4, 4000, 'online-multiplayer', 2, 80, 0, 0);
  const withFour = mergeHandHistorySummaries(merged, [h4]);
  const adjMid = getAdjacentMatchHands(withFour, h3);
  assert.equal(adjMid.prev?.id, 'hand_0002');
  assert.equal(adjMid.next?.id, 'hand_0004');
  assert.equal(adjMid.index, 1);
  assert.equal(adjMid.total, 3);
  const adjEnd = getAdjacentMatchHands(withFour, h4);
  assert.equal(adjEnd.prev?.id, 'hand_0003');
  assert.equal(adjEnd.next, null);
  const adjMiss = getAdjacentMatchHands(withFour, { id: 'missing_1', matchId: 'match_online', handNumber: 9 });
  assert.equal(adjMiss.prev, null);
  assert.equal(adjMiss.next, null);
  assert.equal(adjMiss.total, 3);

  // Contract formatting branches
  assert.equal(
    formatHandHistoryContract({
      rules: { playerCount: 3, partnerRule: 'called-ace' },
      isLeaster: false,
      isDoublerRedeal: false,
      goingAlone: false,
      pickerSeat: 0,
      calledCardId: null,
      crackedBySeat: 1,
      recracked: true,
      doublerMultiplier: 2,
    }),
    '1 vs. 2 · 2x Doubler · Recracked 4x',
  );
  assert.equal(
    formatHandHistoryContract({
      rules: { playerCount: 5, partnerRule: 'jack-of-diamonds' },
      isLeaster: false,
      isDoublerRedeal: false,
      goingAlone: true,
      pickerSeat: 0,
      calledCardId: null,
      crackedBySeat: null,
      recracked: false,
      doublerMultiplier: 1,
    }),
    'Silent Solo (J♦)',
  );
  assert.equal(
    formatHandHistoryContract({
      rules: { playerCount: 5, partnerRule: 'jack-of-diamonds' },
      isLeaster: false,
      isDoublerRedeal: false,
      goingAlone: false,
      pickerSeat: 0,
      calledCardId: null,
      crackedBySeat: null,
      recracked: false,
      doublerMultiplier: 1,
    }),
    'Partner J♦',
  );
  assert.equal(
    formatHandHistoryContract({
      rules: { playerCount: 5, partnerRule: 'called-ace' },
      isLeaster: false,
      isDoublerRedeal: false,
      goingAlone: true,
      pickerSeat: 0,
      calledCardId: null,
      crackedBySeat: null,
      recracked: false,
      doublerMultiplier: 1,
    }),
    'Going Alone',
  );
  assert.equal(
    formatHandHistoryContract({
      rules: { playerCount: 5, partnerRule: 'called-ace' },
      isLeaster: false,
      isDoublerRedeal: true,
      goingAlone: false,
      pickerSeat: null,
      calledCardId: null,
      crackedBySeat: null,
      recracked: false,
      doublerMultiplier: 2,
    }),
    'All Passed · 2x Doubler',
  );
  assert.equal(
    formatHandHistoryContract({
      rules: { playerCount: 5, partnerRule: 'called-ace' },
      isLeaster: false,
      isDoublerRedeal: false,
      goingAlone: false,
      pickerSeat: 0,
      calledCardId: null,
      crackedBySeat: null,
      recracked: false,
      doublerMultiplier: 1,
    }),
    'Called Ace',
  );

  // toCallOptionLabel branches
  assert.equal(toCallOptionLabel({ type: 'pick', seat: 0, pick: true }), null);
  const aloneOpt = toCallOptionLabel({ type: 'call', seat: 0, option: { type: 'alone' } });
  assert.deepEqual(aloneOpt, {
    type: 'alone',
    label: 'Go Alone',
    description: 'Play 1 vs. 4 for double stakes.',
  });
  const callOpt = toCallOptionLabel({
    type: 'call',
    seat: 0,
    option: { type: 'call', suit: 'spades', rank: 'A', cardId: 'A-spades' },
  });
  assert.equal(callOpt?.type, 'call');
  assert.equal(callOpt?.label, 'Call A♠');
  assert.equal(callOpt?.description, 'Call A♠ as partner.');
  const unkOpt = toCallOptionLabel({
    type: 'call',
    seat: 0,
    option: { type: 'call', suit: 'hearts', rank: 'A', cardId: 'A-hearts', isUnknown: true, underCardId: '7-clubs' },
  });
  assert.equal(unkOpt?.label, 'Call A♥ (Unknown)');
  assert.equal(unkOpt?.description, 'Play Card Under until the called suit is led.');
  if (unkOpt?.type === 'call') {
    assert.equal(unkOpt.isUnknown, true);
    assert.equal(unkOpt.underCardId, '7-clubs');
  }
});

test('canCreateHandTape and validators thoroughly reject every malformed boundary', () => {
  const fresh = startNewHand({
    players: createDefaultPlayers(5),
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 0,
    rng: createSeededRng(7),
  });
  assert.equal(canCreateHandTape(fresh), true);
  assert.equal(canCreateHandTape({ ...fresh, phase: 'burying' }), false);
  assert.equal(canCreateHandTape({ ...fresh, passedSeats: [1] }), false);
  assert.equal(canCreateHandTape({ ...fresh, pickerSeat: 0 }), false);
  assert.equal(
    canCreateHandTape({
      ...fresh,
      completedTricks: [{ number: 1, leadSeat: 1, leadEffectiveSuit: 'trump', plays: [], winnerSeat: 1, points: 0 }],
    }),
    false,
  );
  assert.equal(
    canCreateHandTape({
      ...fresh,
      currentTrick: { ...fresh.currentTrick, plays: [{ seat: 1, card: fresh.hands[1][0] }] },
    }),
    false,
  );
  assert.equal(canCreateHandTape({ ...fresh, blind: [fresh.blind[0]] }), false);
  const badHandsLen = fresh.hands.slice(0, 4);
  assert.equal(canCreateHandTape({ ...fresh, hands: badHandsLen }), false);
  const badCardCount = fresh.hands.map((h, i) => (i === 0 ? h.slice(0, 5) : h));
  assert.equal(canCreateHandTape({ ...fresh, hands: badCardCount }), false);
  const dupInHands = fresh.hands.map((h, i) => (i === 1 ? [fresh.hands[0][0], ...h.slice(1)] : h));
  assert.equal(canCreateHandTape({ ...fresh, hands: dupInHands }), false);
  const dupInBlind = [fresh.hands[0][0], fresh.blind[1]];
  assert.equal(canCreateHandTape({ ...fresh, blind: dupInBlind }), false);

  // validateInitialDeal boundaries
  assert.equal(validateInitialDeal(fresh.hands.map((h) => h.map((c) => c.id)), fresh.blind.map((c) => c.id), 5)?.initialBlind.length, 2);
  assert.equal(validateInitialDeal(fresh.hands.map((h) => h.map((c) => c.id)), [fresh.blind[0].id], 5), null);
  assert.equal(validateInitialDeal(fresh.hands.map((h) => h.map((c) => c.id)), ['Z-clubs', fresh.blind[1].id], 5), null);

  // validateRecordedHandAction all valid & invalid paths
  assert.deepEqual(validateRecordedHandAction({ type: 'pick', seat: 2, pick: false }, 5), { type: 'pick', seat: 2, pick: false });
  assert.equal(validateRecordedHandAction({ type: 'pick', seat: 2, pick: 'yes' }, 5), null);
  assert.deepEqual(validateRecordedHandAction({ type: 'crack', seat: 3, crack: true }, 5), { type: 'crack', seat: 3, crack: true });
  assert.equal(validateRecordedHandAction({ type: 'crack', seat: 3, crack: 1 }, 5), null);
  assert.deepEqual(validateRecordedHandAction({ type: 'bury', seat: 0, cardIds: ['7-clubs', '8-clubs'] }, 5), { type: 'bury', seat: 0, cardIds: ['7-clubs', '8-clubs'] });
  assert.equal(validateRecordedHandAction({ type: 'bury', seat: 0, cardIds: ['7-clubs'] }, 5), null);
  assert.deepEqual(validateRecordedHandAction({ type: 'call', seat: 0, option: { type: 'alone' } }, 5), { type: 'call', seat: 0, option: { type: 'alone' } });
  assert.deepEqual(
    validateRecordedHandAction({ type: 'call', seat: 0, option: { type: 'call', suit: 'clubs', rank: 'A', cardId: 'A-clubs', isUnknown: true, underCardId: '7-spades' } }, 5),
    { type: 'call', seat: 0, option: { type: 'call', suit: 'clubs', rank: 'A', cardId: 'A-clubs', isUnknown: true, underCardId: '7-spades' } },
  );
  assert.equal(validateRecordedHandAction({ type: 'call', seat: 0, option: { type: 'call', suit: 'clubs', rank: 'A', cardId: 'A-clubs', underCardId: 'BAD' } }, 5), null);
  assert.equal(validateRecordedHandAction({ type: 'call', seat: 0, option: { type: 'call', suit: 'diamonds', rank: 'A', cardId: 'A-diamonds' } }, 5), null);
  assert.equal(validateRecordedHandAction({ type: 'call', seat: 0, option: { type: 'other' } }, 5), null);
  assert.equal(validateRecordedHandAction({ type: 'unknown', seat: 0 }, 5), null);
  assert.deepEqual(validateRecordedHandAction({ type: 'play-card', seat: 4, cardId: 'Q-clubs' }, 5), { type: 'play-card', seat: 4, cardId: 'Q-clubs' });
});

test('replayHandTimeline populates non-null suspicion on trick-over frames for 5P Called-Ace hands', () => {
  let foundCalledAce = false;
  for (let seed = 100; seed < 140; seed++) {
    const sim = playFullSimulatedHand({
      rules: { ...DEFAULT_HOUSE_RULES, playerCount: 5, partnerRule: 'called-ace' },
      seed,
      viewerSeat: 0,
    });
    const record = buildCompletedHandRecordFromTape({
      id: `solo_susp_${seed}_h1`,
      mode: 'solo-bots',
      matchId: `solo_susp_${seed}`,
      tape: sim.tape,
      finalState: sim.finalState,
      viewerSeat: 0,
      existingReviewEntries: sim.reviewEntries,
      completedAt: 1_700_000_000_000,
    });
    if (record.isLeaster || record.goingAlone || record.isDoublerRedeal) continue;
    const timeline = replayHandTimeline(record);
    const trickOverFrames = timeline.frames.filter((f) => f.kind === 'trick-over');
    assert.equal(trickOverFrames.length, 6);
    for (const f of trickOverFrames) {
      assert.ok(f.suspicion !== null, `Expected suspicion on trick-over frame ${f.trickNumber} (seed ${seed})`);
      assert.equal(f.suspicion.trickNumber, f.trickNumber);
    }
    const actionFrames = timeline.frames.filter((f) => f.kind === 'action');
    assert.ok(actionFrames.every((f) => f.suspicion === null));
    foundCalledAce = true;
    break;
  }
  assert.ok(foundCalledAce, 'Should find a 5P Called-Ace non-solo hand in sample seeds');
});

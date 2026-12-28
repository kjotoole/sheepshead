import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultPlayers } from '../ai';
import { getCard } from '../cards';
import {
  adaptOnlineBotPersonality,
  adaptPersonalityToPlayer,
  analyzePlayerStyle,
  commitHandToPlayerMemory,
  createEmptyHandObservation,
  createEmptyPlayerMemory,
  isStrongMauerHand,
  recordBuryObservation,
  recordCrackObservation,
  recordPickDecisionObservation,
  recordPlayObservation,
  sanitizePlayerStyleMemory,
} from '../playerMemory';
import { DEFAULT_HOUSE_RULES, startNewHand } from '../rules';
import type { CardId, GameState } from '../types';

test('playerMemory observation helpers record pick, bury, crack, and play actions accurately', () => {
  const players = createDefaultPlayers(5, 'hard');
  const baseState = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, playerCount: 5, partnerRule: 'called-ace' },
    dealerSeat: 4,
  });

  const strongHand = (['Q-clubs', 'Q-spades', 'Q-hearts', 'J-clubs', 'A-diamonds', 'A-hearts'] as CardId[]).map(getCard);
  const weakHand = (['7-clubs', '8-clubs', '7-spades', '8-spades', '7-hearts', '8-hearts'] as CardId[]).map(getCard);
  assert.equal(isStrongMauerHand(strongHand, 5).isMauer, true);
  assert.equal(isStrongMauerHand(weakHand, 5).isMauer, false);
  assert.equal(isStrongMauerHand(strongHand.slice(0, 5), 3).isMauer, true);

  let obs = createEmptyHandObservation(0);
  const strongState: GameState = {
    ...baseState,
    hands: [strongHand, ...baseState.hands.slice(1)],
  };
  obs = recordPickDecisionObservation(obs, strongState, false);
  assert.equal(obs.hadPickOpportunity, true);
  assert.equal(obs.picked, false);
  assert.equal(obs.passedStrongHand, true);

  obs = recordBuryObservation(obs, [getCard('A-diamonds'), getCard('10-hearts')]);
  assert.equal(obs.buriedPoints, 21);
  assert.equal(obs.buriedTrumpCount, 1);

  obs = recordCrackObservation(obs, true);
  assert.equal(obs.hadCrackOpportunity, true);
  assert.equal(obs.cracked, true);

  // Early trump lead on trick 1
  const leadState: GameState = {
    ...baseState,
    phase: 'playing',
    pickerSeat: 1,
    partnerSeat: 0,
    partnerRevealed: true,
    currentTrick: { number: 1, leadSeat: 0, leadEffectiveSuit: null, plays: [], winnerSeat: null, points: 0 },
  };
  obs = recordPlayObservation(obs, leadState, getCard('Q-clubs'));
  assert.equal(obs.earlyTrumpLeads, 1);

  // Schmear a fail 10 onto confirmed ally's winning Q-clubs
  const schmearState: GameState = {
    ...leadState,
    currentTrick: {
      number: 2,
      leadSeat: 1,
      leadEffectiveSuit: 'trump',
      plays: [{ seat: 1, card: getCard('Q-clubs') }],
      winnerSeat: null,
      points: 3,
    },
  };
  obs = recordPlayObservation(obs, schmearState, getCard('10-hearts'));
  assert.equal(obs.schmearPlays, 1);

  // Non-schmear card returns same obs reference
  const sameRef = recordPlayObservation(obs, schmearState, getCard('7-clubs'));
  assert.equal(sameRef, obs);
});

test('commitHandToPlayerMemory handles doubler redeal, mauer wins/losses, solo, crack, thin pick, schmear, trump bleed, and rock pass', () => {
  const players = createDefaultPlayers(5, 'hard');
  const baseState = startNewHand({ players, rules: DEFAULT_HOUSE_RULES, dealerSeat: 4 });
  const empty = createEmptyPlayerMemory();

  // No result / doubler redeal is a no-op
  assert.equal(commitHandToPlayerMemory(empty, createEmptyHandObservation(0), baseState).highlight, null);
  const redealState: GameState = {
    ...baseState,
    lastHandResult: { isDoublerRedeal: true, isLeaster: false, pickerWon: false } as GameState['lastHandResult'],
  };
  assert.equal(commitHandToPlayerMemory(empty, createEmptyHandObservation(0), redealState).next, empty);

  const mkEnd = (pickerSeat: number, partnerSeat: number | null, goingAlone: boolean, pickerWon: boolean): GameState => ({
    ...baseState,
    pickerSeat,
    partnerSeat,
    goingAlone,
    lastHandResult: { isDoublerRedeal: false, isLeaster: false, pickerWon } as GameState['lastHandResult'],
  });

  // Mauer partner win
  const mauerObs = { ...createEmptyHandObservation(0), hadPickOpportunity: true, picked: false, passedStrongHand: true };
  assert.equal(commitHandToPlayerMemory(empty, mauerObs, mkEnd(1, 0, false, true)).highlight, 'mauer-partner-win');
  // Mauer defender win
  assert.equal(commitHandToPlayerMemory(empty, mauerObs, mkEnd(1, 2, false, false)).highlight, 'mauer-defender-win');
  // Mauer loss
  assert.equal(commitHandToPlayerMemory(empty, mauerObs, mkEnd(1, 2, false, true)).highlight, 'mauer-loss');

  // Solo win & loss
  const soloObs = { ...createEmptyHandObservation(0), hadPickOpportunity: true, picked: true, evalScoreAtPick: 75 };
  assert.equal(commitHandToPlayerMemory(empty, soloObs, mkEnd(0, null, true, true)).highlight, 'solo-win');
  assert.equal(commitHandToPlayerMemory(empty, soloObs, mkEnd(0, null, true, false)).highlight, 'solo-loss');

  // Crack win & loss
  const crackObs = { ...createEmptyHandObservation(0), hadCrackOpportunity: true, cracked: true };
  assert.equal(commitHandToPlayerMemory(empty, crackObs, mkEnd(1, 2, false, false)).highlight, 'crack-win');
  assert.equal(commitHandToPlayerMemory(empty, crackObs, mkEnd(1, 2, false, true)).highlight, 'crack-loss');

  // Thin pick win & loss
  const thinObs = { ...createEmptyHandObservation(0), hadPickOpportunity: true, picked: true, evalScoreAtPick: 40 };
  assert.equal(commitHandToPlayerMemory(empty, thinObs, mkEnd(0, 1, false, true)).highlight, 'thin-pick-win');
  assert.equal(commitHandToPlayerMemory(empty, thinObs, mkEnd(0, 1, false, false)).highlight, 'thin-pick-loss');

  // Heavy schmear, trump bleed, rock pass
  assert.equal(
    commitHandToPlayerMemory(empty, { ...createEmptyHandObservation(0), schmearPlays: 2 }, mkEnd(1, 2, false, true)).highlight,
    'heavy-schmear',
  );
  assert.equal(
    commitHandToPlayerMemory(empty, { ...createEmptyHandObservation(0), earlyTrumpLeads: 1 }, mkEnd(1, 2, false, true)).highlight,
    'trump-bleed',
  );
  assert.equal(
    commitHandToPlayerMemory(empty, { ...createEmptyHandObservation(0), hadPickOpportunity: true, picked: false, evalScoreAtPick: 52 }, mkEnd(1, 2, false, true)).highlight,
    'rock-pass',
  );
});

test('analyzePlayerStyle, adaptPersonalityToPlayer, adaptOnlineBotPersonality, and sanitizePlayerStyleMemory cover all archetypes', () => {
  const empty = createEmptyPlayerMemory();
  assert.equal(analyzePlayerStyle(empty).primary, 'balanced');
  assert.ok(/No hands recorded/.test(analyzePlayerStyle(empty).summaryLine));

  // Balanced with hands observed
  assert.ok(
    /balanced and disciplined/.test(
      analyzePlayerStyle({ ...empty, handsObserved: 3, pickOpportunities: 3, picks: 1 }).summaryLine,
    ),
  );

  // Mauerer
  const mauer = analyzePlayerStyle({ ...empty, handsObserved: 5, passStrongCount: 2, mauerWinsAsPartner: 1 });
  assert.ok(mauer.archetypes.some((a) => a.id === 'mauerer'));

  // Loose picker
  const loose = analyzePlayerStyle({ ...empty, handsObserved: 6, pickOpportunities: 6, picks: 4, thinPicks: 2 });
  assert.ok(loose.archetypes.some((a) => a.id === 'loose-picker'));

  // Tight rock
  const rock = analyzePlayerStyle({ ...empty, handsObserved: 10, pickOpportunities: 8, picks: 1 });
  assert.ok(rock.archetypes.some((a) => a.id === 'rock'));

  // Solo daredevil, cracker, schmearer, trump-bleeder
  const multi = analyzePlayerStyle({
    ...empty,
    handsObserved: 6,
    pickOpportunities: 6,
    picks: 4,
    aloneCalls: 2,
    aloneWins: 1,
    crackOpportunities: 4,
    cracks: 3,
    schmearPlays: 4,
    earlyTrumpLeads: 4,
  });
  for (const id of ['solo-daredevil', 'cracker', 'schmearer', 'trump-bleeder']) {
    assert.ok(multi.archetypes.some((a) => a.id === id), `Expected archetype ${id}`);
  }

  // adaptPersonalityToPlayer scales by difficulty and isAdaptive
  const baseP = createDefaultPlayers(5, 'easy')[1].personality;
  assert.equal(adaptPersonalityToPlayer(baseP, undefined), baseP);
  assert.equal(adaptPersonalityToPlayer(baseP, empty), baseP);
  const adaptedEasy = adaptPersonalityToPlayer(baseP, { ...empty, handsObserved: 6, passStrongCount: 2 }, { isAdaptive: false });
  const adaptedFull = adaptPersonalityToPlayer(baseP, { ...empty, handsObserved: 6, passStrongCount: 2 }, { isAdaptive: true });
  assert.ok(adaptedFull.riskAppetite <= adaptedEasy.riskAppetite);

  // adaptOnlineBotPersonality across phases
  const players = createDefaultPlayers(5, 'hard');
  const state = startNewHand({ players, rules: DEFAULT_HOUSE_RULES, dealerSeat: 4 });
  const mem = { ...empty, handsObserved: 6, passStrongCount: 2, mauerWinsAsPartner: 1 };
  const memBySeat = { 0: mem };
  assert.equal(adaptOnlineBotPersonality(players[1].personality, state, 1, {}).difficulty, 'hard');
  for (const phase of ['picking', 'burying', 'calling', 'cracking', 'playing'] as const) {
    const out = adaptOnlineBotPersonality(
      players[1].personality,
      { ...state, phase, pickerSeat: 0, passedSeats: [0] },
      1,
      memBySeat,
    );
    assert.equal(out.difficulty, 'hard');
    assert.ok(out.riskAppetite >= 28 && out.riskAppetite <= 86);
  }

  // sanitizePlayerStyleMemory handles malformed, negative, NaN, and valid highlights
  assert.deepEqual(sanitizePlayerStyleMemory(null), empty);
  assert.deepEqual(sanitizePlayerStyleMemory([]), empty);
  const sanitized = sanitizePlayerStyleMemory({
    handsObserved: 5.9,
    picks: -3,
    thinPicks: Number.NaN,
    schmearPlays: 200000,
    lastHandHighlight: 'mauer-partner-win',
  });
  assert.equal(sanitized.handsObserved, 5);
  assert.equal(sanitized.picks, 0);
  assert.equal(sanitized.thinPicks, 0);
  assert.equal(sanitized.schmearPlays, 99999);
  assert.equal(sanitized.lastHandHighlight, 'mauer-partner-win');
  assert.equal(sanitizePlayerStyleMemory({ lastHandHighlight: 'bogus' }).lastHandHighlight, null);
});

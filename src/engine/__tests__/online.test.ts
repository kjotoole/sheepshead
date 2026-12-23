import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultPlayers } from '../ai';
import { getCard } from '../cards';
import {
  buildInviteUrl,
  extractInviteFromInput,
  formatRoomCodeDisplay,
  isValidInviteToken,
  isValidRoomCode,
  sanitizeOnlineGameState,
  validateClientGameAction,
} from '../online';
import { applyBury, applyCallDecision, applyPickDecision, DEFAULT_HOUSE_RULES, startNewHand } from '../rules';
import { getSafeReturnRoute } from '../profiles';
import { GameState } from '../types';

function makeDeterministicState(): GameState {
  const players = createDefaultPlayers(5);
  let seed = 42;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  return startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, playerCount: 5, allowUnknown: true },
    dealerSeat: 4,
    rng,
  });
}

test('sanitizeOnlineGameState strictly strips opponent hands, blind, buried, secret partner, and future secrets', () => {
  let state = makeDeterministicState();
  // Force seat 0 to pick and bury 2 cards
  state = applyPickDecision(state, 0, true);
  const pickerHand = state.hands[0];
  state = applyBury(state, 0, [pickerHand[0].id, pickerHand[1].id]);

  // Attach an unknown call with a secret underCardId to verify anti-leak
  const secretState: GameState = {
    ...state,
    phase: 'playing',
    pickerSeat: 0,
    partnerSeat: 2,
    partnerRevealed: false,
    goingAlone: false,
    calledCard: {
      suit: 'clubs',
      rank: 'A',
      cardId: 'A-clubs',
      isUnknown: true,
      underCardId: state.hands[0][0].id,
    },
    turnSeat: 1,
    lastHandResult: {
      isLeaster: false,
      isDoublerRedeal: false,
      pickerWon: true,
      pickerPoints: 65,
      defenderPoints: 55,
      buryPoints: 10,
      pickerTricks: 3,
      defenderTricks: 3,
      multiplier: 1,
      reasons: ['Secret'],
      seatDeltas: [2, -1, 1, -1, -1],
      leasterWinnerSeats: [],
      leasterSeatPoints: [],
      leasterSeatTricks: [],
    },
  };
  // Inject a fake secret field to confirm allowlist never spreads raw GameState
  (secretState as unknown as Record<string, unknown>)._serverSecretDeckSeed = 'SUPER_SECRET';

  // 1. Defender view (seat 1)
  const defenderView = sanitizeOnlineGameState(secretState, 1);
  assert.equal(defenderView.hands[1].length, secretState.hands[1].length);
  for (const s of [0, 2, 3, 4]) {
    assert.deepEqual(defenderView.hands[s], [], `seat ${s} hand must be empty for defender`);
    assert.equal(defenderView.handCounts[s], secretState.hands[s].length);
  }
  assert.deepEqual(defenderView.blind, []);
  assert.equal(defenderView.blindCount, secretState.blind.length);
  assert.deepEqual(defenderView.buried, []);
  assert.equal(defenderView.buriedCount, 2);
  assert.equal(defenderView.partnerSeat, null, 'partner must stay hidden from defender');
  assert.equal(defenderView.calledCard?.underCardId, undefined, 'underCardId must stay hidden from defender');
  assert.equal(defenderView.lastHandResult, null, 'lastHandResult must stay hidden mid-hand');
  assert.equal(
    (defenderView as unknown as Record<string, unknown>)._serverSecretDeckSeed,
    undefined,
    'unknown fields must never leak',
  );

  // 2. Picker view (seat 0): sees own buried & own underCardId, STILL does NOT know secret partnerSeat!
  const pickerView = sanitizeOnlineGameState(secretState, 0);
  assert.equal(pickerView.buried.length, 2);
  assert.equal(pickerView.calledCard?.underCardId, state.hands[0][0].id);
  assert.equal(pickerView.partnerSeat, null, 'picker must NOT know which seat holds called card before reveal');
  assert.deepEqual(pickerView.hands[2], []);

  // 3. Secret partner view (seat 2): sees own seat as partnerSeat, does NOT see buried or underCardId!
  const partnerView = sanitizeOnlineGameState(secretState, 2);
  assert.equal(partnerView.partnerSeat, 2);
  assert.deepEqual(partnerView.buried, []);
  assert.equal(partnerView.calledCard?.underCardId, undefined);

  // 4. Hand-over reveals buried, partner, and result to all seated players
  const handOverView = sanitizeOnlineGameState({ ...secretState, phase: 'hand-over' }, 3);
  assert.equal(handOverView.buried.length, 2);
  assert.equal(handOverView.partnerSeat, 2);
  assert.equal(handOverView.calledCard?.underCardId, state.hands[0][0].id);
  assert.ok(handOverView.lastHandResult);
  // Opponent hands still stay empty even at hand-over (played cards are in completedTricks)
  assert.deepEqual(handOverView.hands[0], []);
});

test('validateClientGameAction prevents seat spoofing, advance-trick, invalid cards, and prototype pollution', () => {
  assert.equal(validateClientGameAction({ type: 'advance-trick' }, 0).ok, false);
  assert.equal(validateClientGameAction({ type: 'start-next-hand' }, 0).ok, false);
  assert.equal(validateClientGameAction({ type: 'play-card', cardId: 'Q-clubs', seat: 2 }, 0).ok, false);
  assert.equal(validateClientGameAction({ type: 'play-card', cardId: '2-clubs' }, 0).ok, false);
  assert.equal(validateClientGameAction({ type: 'bury', cardIds: ['Q-clubs', 'Q-clubs'] }, 0).ok, false);
  assert.equal(
    validateClientGameAction(JSON.parse('{"type":"pick","pick":true,"__proto__":{"polluted":true}}'), 0).ok,
    false,
  );

  const okPlay = validateClientGameAction({ type: 'play-card', cardId: 'Q-clubs', seat: 1 }, 1);
  assert.equal(okPlay.ok, true);
  const okBury = validateClientGameAction({ type: 'bury', cardIds: [getCard('A-spades').id, getCard('10-hearts').id] }, 0);
  assert.equal(okBury.ok, true);
  const okUnknown = validateClientGameAction(
    {
      type: 'call',
      option: { type: 'call', suit: 'clubs', rank: 'A', isUnknown: true, underCardId: '7-hearts' },
    },
    0,
  );
  assert.equal(okUnknown.ok, true);
  if (okUnknown.ok && okUnknown.action.type === 'call' && okUnknown.action.option.type === 'call') {
    assert.equal(okUnknown.action.option.cardId, 'A-clubs');
    assert.equal(okUnknown.action.option.underCardId, '7-hearts');
  }
});

test('invite code/link helpers and OAuth safe return route for /join work properly', () => {
  const code = 'K7P4M9TX2R';
  const token = 'AbCdEfGhIjKlMnOpQrStUv';
  assert.equal(isValidRoomCode(code), true);
  assert.equal(isValidRoomCode('0000011111'), false);
  assert.equal(isValidInviteToken(token), true);
  assert.equal(formatRoomCodeDisplay(code), 'K7P4M-9TX2R');

  const url = buildInviteUrl('https://sheepshead.example.com', code, token);
  const parsed = extractInviteFromInput(url);
  assert.deepEqual(parsed, { code, inviteToken: token });
  assert.deepEqual(extractInviteFromInput('k7p4m-9tx2r'), { code, inviteToken: '' });

  // OAuth returnTo safety: allow /join with valid code & token, block open redirects & garbage
  assert.equal(getSafeReturnRoute(`/join?code=${code}&t=${token}`), `/join?code=${code}&t=${token}`);
  assert.equal(getSafeReturnRoute(`/join?code=${code}`), `/join?code=${code}`);
  assert.equal(getSafeReturnRoute('/join?code=BAD&t=evil'), '/profile');
  assert.equal(getSafeReturnRoute('https://evil.com/join?code=K7P4M9TX2R'), '/profile');

  // Verify applyCallDecision with standard call still works cleanly in sanitizer
  let st = makeDeterministicState();
  st = applyPickDecision(st, 0, true);
  const hand = st.hands[0];
  st = applyBury(st, 0, [hand[0].id, hand[1].id]);
  if (st.phase === 'calling') {
    st = applyCallDecision(st, 0, {
      type: 'alone',
      label: 'Go Alone',
      description: 'Solo',
    });
    const pub = sanitizeOnlineGameState(st, 2);
    assert.equal(pub.goingAlone, true);
    assert.equal(pub.pickerSeat, 0);
  }
});

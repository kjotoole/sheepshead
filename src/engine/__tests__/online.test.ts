import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultPlayers } from '../ai';
import { getCard } from '../cards';
import {
  buildInviteUrl,
  buildOnlineDisplayGameState,
  buildOnlineReplayFrames,
  buildOnlineViewerPrivate,
  extractInviteFromInput,
  formatRoomCodeDisplay,
  getReactionById,
  isValidCardId,
  isValidClientActionId,
  isValidInviteToken,
  isValidReactionId,
  isValidRoomCode,
  isValidTurnTimer,
  normalizeRoomCode,
  ONLINE_BOT_DELAY_MS,
  ONLINE_REACTIONS,
  ONLINE_ROOM_TTL_MS,
  ONLINE_TRICK_PAUSE_MS,
  OnlineActionEvent,
  ROOM_CODE_ALPHABET,
  sanitizeOnlineErrorForUi,
  sanitizeOnlineGameState,
  TURN_TIMER_OPTIONS,
  validateClientGameAction,
} from '../online';
import { getSafeReturnRoute } from '../profiles';
import {
  applyBury,
  applyCallDecision,
  applyPickDecision,
  applyPlayCard,
  DEFAULT_HOUSE_RULES,
  getLegalPlays,
  startNewHand,
} from '../rules';
import { Card, CardId, GameState } from '../types';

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

test('reactions catalog, lookup, and validation match exact definitions', () => {
  assert.deepEqual(ONLINE_REACTIONS, [
    { id: 'nice', label: 'Nice!' },
    { id: 'schmear', label: 'Schmear!' },
    { id: 'trump', label: 'Big trump!' },
    { id: 'ouch', label: 'Ouch!' },
    { id: 'oops', label: 'Oops' },
    { id: 'cheers', label: 'Cheers' },
    { id: 'hurry', label: 'Your turn' },
    { id: 'gg', label: 'Good hand' },
  ]);

  for (const r of ONLINE_REACTIONS) {
    assert.equal(isValidReactionId(r.id), true);
    assert.deepEqual(getReactionById(r.id), r);
  }
  assert.equal(isValidReactionId('unknown'), false);
  assert.equal(isValidReactionId(''), false);
  assert.equal(isValidReactionId(123), false);
  assert.equal(isValidReactionId(null), false);
  assert.equal(getReactionById('unknown'), undefined);
});

test('room code, invite token, action id, timer, and card id validators enforce strict bounds', () => {
  // Constants contract
  assert.deepEqual(TURN_TIMER_OPTIONS, [0, 30, 60, 120]);
  assert.equal(ONLINE_ROOM_TTL_MS, 24 * 60 * 60 * 1000);
  assert.equal(ROOM_CODE_ALPHABET, '23456789ABCDEFGHJKMNPQRSTUVWXYZ');

  // normalizeRoomCode
  assert.equal(normalizeRoomCode(null), '');
  assert.equal(normalizeRoomCode(42), '');
  assert.equal(normalizeRoomCode(' k7p4m-9tx2r! '), 'K7P4M9TX2R');
  assert.equal(normalizeRoomCode('a_b-c d'), 'ABCD');

  // formatRoomCodeDisplay
  assert.equal(formatRoomCodeDisplay('K7P4M9TX2R'), 'K7P4M-9TX2R');
  assert.equal(formatRoomCodeDisplay('k7p4m-9tx2r'), 'K7P4M-9TX2R');
  assert.equal(formatRoomCodeDisplay('SHORT'), 'SHORT');
  assert.equal(formatRoomCodeDisplay('K7P4M9TX2RX'), 'K7P4M9TX2RX');

  // isValidRoomCode (exact 10 chars from unambiguous alphabet)
  assert.equal(isValidRoomCode('K7P4M9TX2R'), true);
  assert.equal(isValidRoomCode('k7p4m-9tx2r'), true);
  assert.equal(isValidRoomCode('0000011111'), false);
  assert.equal(isValidRoomCode('K7P4M9TX2'), false);
  assert.equal(isValidRoomCode('K7P4M9TX2RA'), false);
  assert.equal(isValidRoomCode('AK7P4M9TX2R'), false);
  assert.equal(isValidRoomCode(1234567890), false);
  assert.equal(isValidRoomCode(null), false);

  // isValidInviteToken (16..64 chars [A-Za-z0-9_-], trimmed)
  const tok16 = 'AbCdEfGhIjKlMnOp';
  const tok64 = 'A'.repeat(64);
  assert.equal(isValidInviteToken(tok16), true);
  assert.equal(isValidInviteToken(`  ${tok16}  `), true);
  assert.equal(isValidInviteToken(tok64), true);
  assert.equal(isValidInviteToken('a_b-c1234567890Z'), true);
  assert.equal(isValidInviteToken('A'.repeat(15)), false);
  assert.equal(isValidInviteToken('A'.repeat(65)), false);
  assert.equal(isValidInviteToken(`!${tok16}`), false);
  assert.equal(isValidInviteToken(`${tok16}!`), false);
  assert.equal(isValidInviteToken('!'.repeat(16)), false);
  assert.equal(isValidInviteToken(1234567890123456), false);

  // isValidClientActionId (8..64 chars [A-Za-z0-9_-], trimmed)
  const aid8 = 'Ab12_-xy';
  const aid64 = 'Z'.repeat(64);
  assert.equal(isValidClientActionId(aid8), true);
  assert.equal(isValidClientActionId(` ${aid8} `), true);
  assert.equal(isValidClientActionId(aid64), true);
  assert.equal(isValidClientActionId('a'), false);
  assert.equal(isValidClientActionId('A'.repeat(7)), false);
  assert.equal(isValidClientActionId('A'.repeat(65)), false);
  assert.equal(isValidClientActionId(`!${aid8}`), false);
  assert.equal(isValidClientActionId(`${aid8}!`), false);
  assert.equal(isValidClientActionId('!'.repeat(12)), false);
  assert.equal(isValidClientActionId(99999999), false);

  // isValidTurnTimer
  assert.equal(isValidTurnTimer(0), true);
  assert.equal(isValidTurnTimer(30), true);
  assert.equal(isValidTurnTimer(60), true);
  assert.equal(isValidTurnTimer(120), true);
  assert.equal(isValidTurnTimer(15), false);
  assert.equal(isValidTurnTimer(45), false);
  assert.equal(isValidTurnTimer('60'), false);
  assert.equal(isValidTurnTimer(null), false);

  // isValidCardId
  assert.equal(isValidCardId('Q-clubs'), true);
  assert.equal(isValidCardId('7-diamonds'), true);
  assert.equal(isValidCardId('2-clubs'), false);
  assert.equal(isValidCardId(42), false);
  assert.equal(isValidCardId(null), false);
});

test('invite URL builder, parser, and OAuth safe return route for /join work properly', () => {
  const code = 'K7P4M9TX2R';
  const token = 'AbCdEfGhIjKlMnOpQrStUv';

  // buildInviteUrl strips trailing slashes (single and multiple) without touching internal path
  assert.equal(
    buildInviteUrl('https://sheepshead.example.com///', 'k7p4m-9tx2r', ` ${token} `),
    `https://sheepshead.example.com/join?code=${code}&t=${token}`,
  );
  assert.equal(
    buildInviteUrl('https://sheepshead.example.com/app/', code, token),
    `https://sheepshead.example.com/app/join?code=${code}&t=${token}`,
  );
  assert.equal(
    buildInviteUrl('https://sheepshead.example.com', code, token),
    `https://sheepshead.example.com/join?code=${code}&t=${token}`,
  );

  // extractInviteFromInput variants
  assert.equal(extractInviteFromInput('   '), null);
  assert.equal(extractInviteFromInput('not a valid code'), null);

  const httpsUrl = buildInviteUrl('https://sheepshead.example.com', code, token);
  assert.deepEqual(extractInviteFromInput(`  ${httpsUrl}  `), { code, inviteToken: token });
  assert.deepEqual(extractInviteFromInput(`http://localhost:8081/join?code=${code}&token=${token}`), {
    code,
    inviteToken: token,
  });
  assert.deepEqual(extractInviteFromInput(`  /join?code=${code}&t=${token}  `), {
    code,
    inviteToken: token,
  });
  assert.deepEqual(extractInviteFromInput(`/join?code=${code}&t=%20${token}%20`), {
    code,
    inviteToken: token,
  });
  assert.equal(extractInviteFromInput(`foo?code=${code}`), null);
  assert.deepEqual(extractInviteFromInput(`/join?code=${code}&t=short`), {
    code,
    inviteToken: '',
  });
  assert.deepEqual(extractInviteFromInput(`/join?code=${code}`), {
    code,
    inviteToken: '',
  });
  assert.deepEqual(extractInviteFromInput(`https://example.com/play?code=${code}`), {
    code,
    inviteToken: '',
  });
  assert.equal(extractInviteFromInput('https://example.com/join?code=BAD'), null);
  assert.equal(extractInviteFromInput('http://[invalid-url'), null);
  assert.equal(extractInviteFromInput('https://[invalid-url'), null);
  assert.equal(extractInviteFromInput('/join?notcode=1'), null);
  assert.equal(extractInviteFromInput(`code=INVALID ${code}`), null);
  assert.deepEqual(extractInviteFromInput('k7p4m-9tx2r'), { code, inviteToken: '' });

  // OAuth returnTo safety: allow /join with valid code & token, block open redirects & garbage
  assert.equal(getSafeReturnRoute(`/join?code=${code}&t=${token}`), `/join?code=${code}&t=${token}`);
  assert.equal(getSafeReturnRoute(`/join?code=${code}`), `/join?code=${code}`);
  assert.equal(getSafeReturnRoute('/join?code=BAD&t=evil'), '/profile');
  assert.equal(getSafeReturnRoute('https://evil.com/join?code=K7P4M9TX2R'), '/profile');
});

test('validateClientGameAction enforces strict schema, seat, depth, and call validation', () => {
  // Non-plain payloads and unsupported types
  assert.deepEqual(validateClientGameAction(null, 0), { ok: false, error: 'Invalid action payload' });
  assert.deepEqual(validateClientGameAction([], 0), { ok: false, error: 'Invalid action payload' });
  assert.deepEqual(validateClientGameAction('pick', 0), { ok: false, error: 'Invalid action payload' });
  assert.deepEqual(validateClientGameAction({ type: 'advance-trick' }, 0), {
    ok: false,
    error: 'Unsupported online action type',
  });
  assert.deepEqual(validateClientGameAction({ type: 'start-next-hand' }, 0), {
    ok: false,
    error: 'Unsupported online action type',
  });

  // Prototype pollution checks (top-level, nested object, nested array, depth limit > 8)
  assert.deepEqual(
    validateClientGameAction(JSON.parse('{"type":"pick","pick":true,"__proto__":{"polluted":true}}'), 0),
    { ok: false, error: 'Invalid action payload' },
  );
  assert.deepEqual(
    validateClientGameAction(JSON.parse('{"type":"pick","pick":true,"meta":{"constructor":{}}}'), 0),
    { ok: false, error: 'Invalid action payload' },
  );
  assert.deepEqual(
    validateClientGameAction(JSON.parse('{"type":"pick","pick":true,"meta":[{"ok":1},{"prototype":{}}]}'), 0),
    { ok: false, error: 'Invalid action payload' },
  );

  // Depth 8 is allowed; depth 9 is rejected (both object and array nesting)
  const deep8 = { type: 'pick', pick: true, d1: { d2: { d3: { d4: { d5: { d6: { d7: { d8: 1 } } } } } } } };
  const deep9 = { type: 'pick', pick: true, d1: { d2: { d3: { d4: { d5: { d6: { d7: { d8: { d9: 1 } } } } } } } } };
  const deepArr9 = { type: 'pick', pick: true, a: [[[[[[[[1]]]]]]]] };
  assert.equal(validateClientGameAction(deep8, 0).ok, true);
  assert.deepEqual(validateClientGameAction(deep9, 0), { ok: false, error: 'Invalid action payload' });
  assert.deepEqual(validateClientGameAction(deepArr9, 0), { ok: false, error: 'Invalid action payload' });

  // Seat validation
  assert.deepEqual(validateClientGameAction({ type: 'pick', pick: true, seat: 0 }), {
    ok: false,
    error: 'Action seat does not match your seat',
  });
  assert.deepEqual(validateClientGameAction({ type: 'pick', pick: true, seat: '0' }, 0), {
    ok: false,
    error: 'Action seat does not match your seat',
  });
  assert.deepEqual(validateClientGameAction({ type: 'play-card', cardId: 'Q-clubs', seat: 2 }, 0), {
    ok: false,
    error: 'Action seat does not match your seat',
  });
  assert.deepEqual(validateClientGameAction({ type: 'pick', pick: true, seat: 0 }, 0), {
    ok: true,
    action: { type: 'pick', pick: true },
  });

  // pick action
  assert.deepEqual(validateClientGameAction({ type: 'pick', pick: 'yes' }, 0), {
    ok: false,
    error: 'pick action requires boolean pick',
  });
  assert.deepEqual(validateClientGameAction({ type: 'pick', pick: false }, 0), {
    ok: true,
    action: { type: 'pick', pick: false },
  });

  // crack action
  assert.deepEqual(validateClientGameAction({ type: 'crack', crack: 1 }, 0), {
    ok: false,
    error: 'crack action requires boolean crack',
  });
  assert.deepEqual(validateClientGameAction({ type: 'crack', crack: true }, 0), {
    ok: true,
    action: { type: 'crack', crack: true },
  });
  assert.deepEqual(validateClientGameAction({ type: 'crack', crack: false }, 0), {
    ok: true,
    action: { type: 'crack', crack: false },
  });

  // play-card action
  assert.deepEqual(validateClientGameAction({ type: 'play-card', cardId: '2-clubs' }, 0), {
    ok: false,
    error: 'Invalid cardId',
  });
  assert.deepEqual(validateClientGameAction({ type: 'play-card', cardId: 'Q-clubs', seat: 1 }, 1), {
    ok: true,
    action: { type: 'play-card', cardId: 'Q-clubs' },
  });

  // bury action
  assert.deepEqual(validateClientGameAction({ type: 'bury', cardIds: 'Q-clubs' }, 0), {
    ok: false,
    error: 'bury action requires exactly 2 cardIds',
  });
  assert.deepEqual(validateClientGameAction({ type: 'bury', cardIds: ['Q-clubs'] }, 0), {
    ok: false,
    error: 'bury action requires exactly 2 cardIds',
  });
  assert.deepEqual(validateClientGameAction({ type: 'bury', cardIds: ['Q-clubs', 'J-clubs', '7-hearts'] }, 0), {
    ok: false,
    error: 'bury action requires exactly 2 cardIds',
  });
  assert.deepEqual(validateClientGameAction({ type: 'bury', cardIds: ['2-clubs', 'Q-clubs'] }, 0), {
    ok: false,
    error: 'bury action requires 2 distinct valid cardIds',
  });
  assert.deepEqual(validateClientGameAction({ type: 'bury', cardIds: ['Q-clubs', '2-clubs'] }, 0), {
    ok: false,
    error: 'bury action requires 2 distinct valid cardIds',
  });
  assert.deepEqual(validateClientGameAction({ type: 'bury', cardIds: ['Q-clubs', 'Q-clubs'] }, 0), {
    ok: false,
    error: 'bury action requires 2 distinct valid cardIds',
  });
  assert.deepEqual(
    validateClientGameAction({ type: 'bury', cardIds: [getCard('A-spades').id, getCard('10-hearts').id] }, 0),
    { ok: true, action: { type: 'bury', cardIds: ['A-spades', '10-hearts'] } },
  );

  // call action validation
  assert.deepEqual(validateClientGameAction({ type: 'call', option: null }, 0), {
    ok: false,
    error: 'call action requires an option object',
  });
  assert.deepEqual(validateClientGameAction({ type: 'call', option: { type: 'invalid' } }, 0), {
    ok: false,
    error: 'Invalid call option type',
  });
  assert.deepEqual(validateClientGameAction({ type: 'call', option: { type: 'alone' } }, 0), {
    ok: true,
    action: {
      type: 'call',
      option: {
        type: 'alone',
        label: 'Go Alone',
        description: 'Play 1 vs. 4 for double stakes.',
      },
    },
  });
  assert.equal(validateClientGameAction({ type: 'call', option: { type: 'call-jack-hearts' } }, 0).ok, false);
  assert.equal(validateClientGameAction({ type: 'call', option: { type: 'call-jack-diamonds' } }, 0).ok, false);

  // call: invalid suit/rank/cardId/underCardId
  assert.deepEqual(validateClientGameAction({ type: 'call', option: { type: 'call', suit: 123, rank: 'A' } }, 0), {
    ok: false,
    error: 'Invalid called card suit or rank',
  });
  assert.deepEqual(validateClientGameAction({ type: 'call', option: { type: 'call', suit: 'diamonds', rank: 'A' } }, 0), {
    ok: false,
    error: 'Invalid called card suit or rank',
  });
  assert.deepEqual(validateClientGameAction({ type: 'call', option: { type: 'call', suit: 'clubs', rank: 'K' } }, 0), {
    ok: false,
    error: 'Invalid called card suit or rank',
  });
  assert.deepEqual(
    validateClientGameAction({ type: 'call', option: { type: 'call', suit: 'clubs', rank: 'A', cardId: 'A-spades' } }, 0),
    { ok: false, error: 'Called cardId does not match suit and rank' },
  );
  assert.deepEqual(
    validateClientGameAction({ type: 'call', option: { type: 'call', suit: 'clubs', rank: 'A', isUnknown: true } }, 0),
    { ok: false, error: 'Unknown call requires a valid underCardId' },
  );
  assert.deepEqual(
    validateClientGameAction(
      { type: 'call', option: { type: 'call', suit: 'clubs', rank: 'A', isUnknown: true, underCardId: '2-clubs' } },
      0,
    ),
    { ok: false, error: 'Unknown call requires a valid underCardId' },
  );
  assert.deepEqual(
    validateClientGameAction(
      { type: 'call', option: { type: 'call', suit: 'clubs', rank: 'A', isUnknown: true, underCardId: 'Q-clubs' } },
      0,
    ),
    { ok: false, error: 'Unknown call Card Under must be a fail card' },
  );

  // call: all valid fail suits, A and 10, exact matching cardId, normal & unknown
  for (const suit of ['clubs', 'spades', 'hearts'] as const) {
    assert.deepEqual(
      validateClientGameAction(
        { type: 'call', option: { type: 'call', suit, rank: 'A', cardId: `A-${suit}` } },
        0,
      ),
      {
        ok: true,
        action: {
          type: 'call',
          option: { type: 'call', suit, rank: 'A', cardId: `A-${suit}`, label: 'Call A', description: '' },
        },
      },
    );
  }
  assert.deepEqual(
    validateClientGameAction(
      { type: 'call', option: { type: 'call', suit: 'hearts', rank: '10', isUnknown: false } },
      0,
    ),
    {
      ok: true,
      action: {
        type: 'call',
        option: { type: 'call', suit: 'hearts', rank: '10', cardId: '10-hearts', label: 'Call 10', description: '' },
      },
    },
  );
  assert.deepEqual(
    validateClientGameAction(
      {
        type: 'call',
        option: { type: 'call', suit: 'clubs', rank: 'A', isUnknown: true, underCardId: '7-hearts' },
      },
      0,
    ),
    {
      ok: true,
      action: {
        type: 'call',
        option: {
          type: 'call',
          suit: 'clubs',
          rank: 'A',
          cardId: 'A-clubs',
          label: 'Call A',
          description: '',
          isUnknown: true,
          underCardId: '7-hearts',
        },
      },
    },
  );
});

test('sanitizeOnlineGameState strictly strips opponent hands, blind, buried, secret partner, and clones public fields', () => {
  let state = makeDeterministicState();
  state = applyPickDecision(state, 0, true);
  const pickerHand = state.hands[0];
  state = applyBury(state, 0, [pickerHand[0].id, pickerHand[1].id]);

  const cardA = state.hands[0][0];
  const cardB = state.hands[1][0];
  const actionLog = Array.from({ length: 45 }, (_, i) => ({
    id: `log-${i}`,
    text: `Event ${i}`,
    ...(i % 2 === 0 ? { seat: i % 5 } : {}),
    ...(i % 3 === 0 ? { emphasis: 'highlight' as const } : {}),
  }));

  const playersWithExtras = state.players.map((p, idx) =>
    idx === 0
      ? {
          ...p,
          seatType: 'remote-human' as const,
          botId: 'fritz',
          avatarId: 'human-crown' as const,
          rating: 1450,
          connectionStatus: 'connected' as const,
        }
      : {
          ...p,
          seatType: undefined,
          botId: undefined,
          avatarId: undefined,
          rating: undefined,
          connectionStatus: undefined,
        },
  );

  const secretState: GameState = {
    ...state,
    players: playersWithExtras,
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
      underCardId: cardA.id,
    },
    turnSeat: 1,
    passedSeats: [3, 4],
    crackingQueue: [1, 2],
    trickPoints: [10, 20, 30, 0, 0],
    trickCounts: [1, 1, 1, 0, 0],
    scores: [2, -1, 1, -1, -1],
    currentTrick: {
      number: 2,
      leadSeat: 1,
      leadEffectiveSuit: 'clubs',
      plays: [{ seat: 1, card: cardB }],
      winnerSeat: null,
      points: cardB.points,
    },
    completedTricks: [
      {
        number: 1,
        leadSeat: 0,
        leadEffectiveSuit: 'trump',
        plays: [{ seat: 0, card: cardA }],
        winnerSeat: 0,
        points: cardA.points,
      },
    ],
    actionLog,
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
      reasons: ['Picker won'],
      seatDeltas: [2, -1, 1, -1, -1],
      leasterWinnerSeats: [1],
      leasterSeatPoints: [10, 20, 30, 40, 20],
      leasterSeatTricks: [1, 1, 2, 1, 1],
    },
  };
  (secretState as unknown as Record<string, unknown>)._serverSecretDeckSeed = 'SUPER_SECRET';

  // 1. Defender view (seat 1)
  const defenderView = sanitizeOnlineGameState(secretState, 1);
  assert.equal(defenderView.hands[1].length, secretState.hands[1].length);
  for (const s of [0, 2, 3, 4]) {
    assert.deepEqual(defenderView.hands[s], []);
    assert.equal(defenderView.handCounts[s], secretState.hands[s].length);
  }
  assert.deepEqual(defenderView.blind, []);
  assert.equal(defenderView.blindCount, secretState.blind.length);
  assert.deepEqual(defenderView.buried, []);
  assert.equal(defenderView.buriedCount, 2);
  assert.equal(defenderView.partnerSeat, null);
  assert.equal(defenderView.calledCard?.underCardId, undefined);
  assert.equal(defenderView.calledCard?.isUnknown, true);
  assert.equal(defenderView.lastHandResult, null);
  assert.equal((defenderView as unknown as Record<string, unknown>)._serverSecretDeckSeed, undefined);
  assert.deepEqual(defenderView.rules, secretState.rules);
  assert.notEqual(defenderView.rules, secretState.rules);

  // Public player config sanitizes private personality fields while preserving optional metadata
  assert.deepEqual(defenderView.players[0].personality, {
    preset: secretState.players[0].personality.preset,
    difficulty: secretState.players[0].personality.difficulty,
    riskAppetite: 50,
    goAloneTendency: 50,
    schmearAggression: 50,
    trumpAggression: 50,
  });
  assert.equal(defenderView.players[0].seatType, 'remote-human');
  assert.equal(defenderView.players[0].botId, 'fritz');
  assert.equal(defenderView.players[0].avatarId, 'human-crown');
  assert.equal(defenderView.players[0].rating, 1450);
  assert.equal(defenderView.players[0].connectionStatus, 'connected');
  assert.equal('seatType' in defenderView.players[1], false);
  assert.equal('botId' in defenderView.players[1], false);
  assert.equal('avatarId' in defenderView.players[1], false);
  assert.equal('rating' in defenderView.players[1], false);
  assert.equal('connectionStatus' in defenderView.players[1], false);

  // Cloned arrays/plays must be distinct references and preserve exact values
  assert.deepEqual(defenderView.passedSeats, [3, 4]);
  assert.notEqual(defenderView.passedSeats, secretState.passedSeats);
  assert.deepEqual(defenderView.crackingQueue, [1, 2]);
  assert.notEqual(defenderView.crackingQueue, secretState.crackingQueue);
  assert.deepEqual(defenderView.trickPoints, [10, 20, 30, 0, 0]);
  assert.deepEqual(defenderView.trickCounts, [1, 1, 1, 0, 0]);
  assert.deepEqual(defenderView.scores, [2, -1, 1, -1, -1]);
  assert.equal(defenderView.currentTrick.plays.length, 1);
  assert.deepEqual(defenderView.currentTrick.plays[0], { seat: 1, card: cardB });
  assert.equal('isCardUnder' in defenderView.currentTrick.plays[0], false);
  assert.equal(defenderView.completedTricks.length, 1);
  assert.deepEqual(defenderView.completedTricks[0].plays[0], { seat: 0, card: cardA });
  assert.equal('isCardUnder' in defenderView.completedTricks[0].plays[0], false);

  // Action log sliced to last 40 entries with exact optional properties
  assert.equal(defenderView.actionLog.length, 40);
  assert.equal(defenderView.actionLog[0].id, 'log-5');
  assert.equal(defenderView.actionLog[0].seat, undefined);
  assert.equal('seat' in defenderView.actionLog[0], false);
  assert.equal(defenderView.actionLog[1].seat, 1);
  assert.equal(defenderView.actionLog[1].emphasis, 'highlight');
  assert.equal('emphasis' in defenderView.actionLog[0], false);
  // seat: 0 must be preserved (i = 10 -> seat = 0)
  assert.equal(defenderView.actionLog[5].seat, 0);

  // 2. Picker view (seat 0): sees buried & underCardId, NOT partnerSeat
  const pickerView = sanitizeOnlineGameState(secretState, 0);
  assert.equal(pickerView.buried.length, 2);
  assert.equal(pickerView.calledCard?.underCardId, cardA.id);
  assert.equal(pickerView.partnerSeat, null);
  assert.deepEqual(pickerView.hands[2], []);

  // 3. Secret partner view (seat 2 and seat 0 boundary): sees partnerSeat, NOT buried or underCardId
  const partnerView = sanitizeOnlineGameState(secretState, 2);
  assert.equal(partnerView.partnerSeat, 2);
  assert.deepEqual(partnerView.buried, []);
  assert.equal(partnerView.calledCard?.underCardId, undefined);
  const partnerSeat0View = sanitizeOnlineGameState({ ...secretState, pickerSeat: 1, partnerSeat: 0 }, 0);
  assert.equal(partnerSeat0View.partnerSeat, 0);

  // 4. Out-of-bounds and non-integer viewer seats see NO private info
  for (const badViewer of [-1, 5, 1.5]) {
    const v = sanitizeOnlineGameState(secretState, badViewer);
    assert.deepEqual(v.hands, [[], [], [], [], []]);
    assert.deepEqual(v.buried, []);
    assert.equal(v.partnerSeat, null);
    assert.equal(v.calledCard?.underCardId, undefined);
  }

  // 5. partnerRevealed reveals partnerSeat without revealing buried/underCardId
  const revealedView = sanitizeOnlineGameState({ ...secretState, partnerRevealed: true }, 3);
  assert.equal(revealedView.partnerSeat, 2);
  assert.deepEqual(revealedView.buried, []);
  assert.equal(revealedView.calledCard?.underCardId, undefined);

  // 6. hasCardUnderBeenPlayed via completedTricks (mixed normal + under plays kills some->every)
  const completedUnderView = sanitizeOnlineGameState(
    {
      ...secretState,
      completedTricks: [
        {
          ...secretState.completedTricks[0],
          plays: [
            { seat: 1, card: cardB },
            { seat: 0, card: cardA, isCardUnder: true },
          ],
        },
      ],
    },
    3,
  );
  assert.equal(completedUnderView.calledCard?.underCardId, cardA.id);
  assert.equal(completedUnderView.completedTricks[0].plays[1].isCardUnder, true);

  // 7. hasCardUnderBeenPlayed via currentTrick (mixed normal + under plays kills some->every)
  const currentUnderView = sanitizeOnlineGameState(
    {
      ...secretState,
      currentTrick: {
        ...secretState.currentTrick,
        plays: [
          { seat: 0, card: cardA },
          { seat: 1, card: cardB, isCardUnder: true },
        ],
      },
    },
    3,
  );
  assert.equal(currentUnderView.calledCard?.underCardId, cardA.id);
  assert.equal(currentUnderView.currentTrick.plays[1].isCardUnder, true);

  // 8. Normal non-unknown calledCard omits isUnknown and underCardId
  const knownCallView = sanitizeOnlineGameState(
    {
      ...secretState,
      calledCard: { suit: 'clubs', rank: 'A', cardId: 'A-clubs' },
    },
    0,
  );
  assert.deepEqual(knownCallView.calledCard, { suit: 'clubs', rank: 'A', cardId: 'A-clubs' });
  assert.equal('isUnknown' in knownCallView.calledCard!, false);

  // 9. Hand-over reveals buried, partner, underCardId, and exact lastHandResult clone
  const handOverView = sanitizeOnlineGameState({ ...secretState, phase: 'hand-over' }, 3);
  assert.equal(handOverView.buried.length, 2);
  assert.equal(handOverView.partnerSeat, 2);
  assert.equal(handOverView.calledCard?.underCardId, cardA.id);
  assert.deepEqual(handOverView.lastHandResult, secretState.lastHandResult);
  assert.notEqual(handOverView.lastHandResult?.reasons, secretState.lastHandResult?.reasons);
  assert.notEqual(handOverView.lastHandResult?.seatDeltas, secretState.lastHandResult?.seatDeltas);
  assert.notEqual(handOverView.lastHandResult?.leasterWinnerSeats, secretState.lastHandResult?.leasterWinnerSeats);
  assert.notEqual(handOverView.lastHandResult?.leasterSeatPoints, secretState.lastHandResult?.leasterSeatPoints);
  assert.notEqual(handOverView.lastHandResult?.leasterSeatTricks, secretState.lastHandResult?.leasterSeatTricks);
  assert.deepEqual(handOverView.hands[0], []);

  // 10. Going alone in applyCallDecision sets goingAlone & exposes partnerSeat=null
  let st = makeDeterministicState();
  st = applyPickDecision(st, 0, true);
  const hand = st.hands[0];
  st = applyBury(st, 0, [hand[0].id, hand[1].id]);
  if (st.phase === 'calling') {
    st = applyCallDecision(st, 0, { type: 'alone', label: 'Go Alone', description: 'Solo' });
    const pub = sanitizeOnlineGameState(st, 2);
    assert.equal(pub.goingAlone, true);
    assert.equal(pub.pickerSeat, 0);
    assert.equal(pub.calledCard, null);
  }
});

test('buildOnlineViewerPrivate returns legal moves and call options strictly on viewer turn', () => {
  let state = makeDeterministicState();
  state = applyPickDecision(state, 0, true);
  const hand = state.hands[0];
  state = applyBury(state, 0, [hand[0].id, hand[1].id]);

  const sampleOptions = [
    { type: 'alone' as const, label: 'Go Alone', description: 'Solo' },
  ];

  // Calling turn: only picker who is also turnSeat gets callableOptions
  const callingState: GameState = { ...state, phase: 'calling', pickerSeat: 0, turnSeat: 0 };
  assert.deepEqual(buildOnlineViewerPrivate(callingState, 0, sampleOptions), {
    legalPlayIds: [],
    illegalPlayReasons: {},
    callableOptions: sampleOptions,
  });
  assert.deepEqual(buildOnlineViewerPrivate(callingState, 0), {
    legalPlayIds: [],
    illegalPlayReasons: {},
    callableOptions: [],
  });
  assert.deepEqual(buildOnlineViewerPrivate({ ...callingState, turnSeat: 1 }, 0, sampleOptions), {
    legalPlayIds: [],
    illegalPlayReasons: {},
    callableOptions: [],
  });
  assert.deepEqual(buildOnlineViewerPrivate({ ...callingState, pickerSeat: 1, turnSeat: 0 }, 0, sampleOptions), {
    legalPlayIds: [],
    illegalPlayReasons: {},
    callableOptions: [],
  });

  // Playing turn: only active turnSeat gets legal/illegal play metadata (never callableOptions even if pickerSeat === viewerSeat)
  const playingState: GameState = { ...state, phase: 'playing', pickerSeat: 2, turnSeat: 2 };
  const expectedLegal = getLegalPlays(playingState, 2).map((c) => c.id);
  const activePrivate = buildOnlineViewerPrivate(playingState, 2, sampleOptions);
  assert.deepEqual(activePrivate.legalPlayIds, expectedLegal);
  assert.deepEqual(activePrivate.callableOptions, []);

  assert.deepEqual(buildOnlineViewerPrivate(playingState, 1, sampleOptions), {
    legalPlayIds: [],
    illegalPlayReasons: {},
    callableOptions: [],
  });

  // Cracking turn: eligible defender, secret partner, goingAlone, picker recrack, and passed defender
  const crackingBase: GameState = {
    ...state,
    phase: 'cracking',
    pickerSeat: 0,
    partnerSeat: 2,
    goingAlone: false,
    passedSeats: [3],
    turnSeat: 1,
    crackingQueue: [1, 2, 4],
  };
  assert.deepEqual(buildOnlineViewerPrivate(crackingBase, 1), {
    legalPlayIds: [],
    illegalPlayReasons: {},
    callableOptions: [],
    canCrack: true,
  });
  assert.deepEqual(
    buildOnlineViewerPrivate({ ...crackingBase, turnSeat: 2 }, 2),
    {
      legalPlayIds: [],
      illegalPlayReasons: {},
      callableOptions: [],
      canCrack: false,
    },
  );
  assert.deepEqual(
    buildOnlineViewerPrivate({ ...crackingBase, turnSeat: 2, goingAlone: true }, 2),
    {
      legalPlayIds: [],
      illegalPlayReasons: {},
      callableOptions: [],
      canCrack: true,
    },
  );
  assert.deepEqual(
    buildOnlineViewerPrivate({ ...crackingBase, turnSeat: 0, crackedBySeat: 1 }, 0),
    {
      legalPlayIds: [],
      illegalPlayReasons: {},
      callableOptions: [],
      canCrack: true,
    },
  );
  assert.deepEqual(
    buildOnlineViewerPrivate({ ...crackingBase, turnSeat: 3 }, 3),
    {
      legalPlayIds: [],
      illegalPlayReasons: {},
      callableOptions: [],
      canCrack: false,
    },
  );
});

test('buildOnlineReplayFrames builds exact replay frames across fresh deals, plays, trick advances, and non-play events', () => {
  const queenClubs = getCard('Q-clubs'); // trumpOrder 14 (big trump >= 11)
  const sevenDiamonds = getCard('7-diamonds'); // trumpOrder 1 (not big trump)
  const aceHearts = getCard('A-hearts'); // fail, 11 pts
  const fakeNonTrumpHighOrder: Card = {
    id: 'A-clubs',
    suit: 'clubs',
    rank: 'A',
    isTrump: false,
    trumpOrder: 15,
    failOrder: 6,
    points: 11,
    effectiveSuit: 'clubs',
  };
  const trumpOrder11: Card = { ...getCard('Q-spades'), trumpOrder: 11 }; // boundary === 11 -> trumpSlam
  const trumpOrder10: Card = { ...getCard('J-clubs'), trumpOrder: 10 }; // boundary === 10 -> play

  // 1. Fresh hand start suppresses pre-bot beat and prepends deal frame
  const freshFrames = buildOnlineReplayFrames(
    [
      {
        seq: 1,
        handNumber: 1,
        phase: 'playing',
        type: 'play-card',
        seat: 1,
        card: queenClubs,
        trickNumber: 1,
        logText: 'Bot played Q♣',
        logEmphasis: 'highlight',
        delayMs: ONLINE_BOT_DELAY_MS,
      },
    ],
    { trickNumber: 1, plays: [], phase: 'unknown-phase', winnerSeat: null },
    0,
    { isFreshHandStart: true },
  );
  assert.equal(freshFrames.length, 2);
  assert.deepEqual(freshFrames[0], {
    trickNumber: 1,
    plays: [],
    phase: 'picking',
    winnerSeat: null,
    trickPoints: 0,
    activeSeat: null,
    partnerRevealed: false,
    logText: 'Dealing new hand…',
    logEmphasis: 'normal',
    durationMs: 500,
  });
  assert.equal(freshFrames[1].phase, 'playing');
  assert.equal(freshFrames[1].sound, 'trumpSlam');
  assert.equal(freshFrames[1].durationMs, ONLINE_BOT_DELAY_MS);
  assert.equal(freshFrames[1].trickPoints, 3);
  assert.equal(freshFrames[1].logText, 'Bot played Q♣');
  assert.equal(freshFrames[1].logEmphasis, 'highlight');

  // 2. Non-fresh play-card with elapsedMs clamping, dedup, isCardUnder, big/small trump, and trick-over
  const playFrames = buildOnlineReplayFrames(
    [
      // First bot play -> inserts pre-bot beat with elapsedMs = 100 -> 640 - 100 = 540
      {
        seq: 1,
        handNumber: 1,
        phase: 'playing',
        type: 'play-card',
        seat: 2,
        card: trumpOrder11,
        isCardUnder: true,
        delayMs: ONLINE_BOT_DELAY_MS,
      },
      // Duplicate exact play by same seat/card -> NOT duplicated in plays[]
      {
        seq: 2,
        handNumber: 1,
        phase: 'playing',
        type: 'play-card',
        seat: 2,
        card: trumpOrder11,
        delayMs: 0,
      },
      // Self play -> updates curPlays/curPoints, emits no frame
      {
        seq: 3,
        handNumber: 1,
        phase: 'playing',
        type: 'play-card',
        seat: 0,
        card: aceHearts,
        delayMs: 500,
      },
      // Bot play with trumpOrder 10 -> sound 'play'
      {
        seq: 4,
        handNumber: 1,
        phase: 'playing',
        type: 'play-card',
        seat: 3,
        card: trumpOrder10,
        delayMs: ONLINE_BOT_DELAY_MS,
      },
      // Bot play winning trick -> phase 'trick-over', explicit trickPoints overrides curPoints
      {
        seq: 5,
        handNumber: 1,
        phase: 'trick-over',
        type: 'play-card',
        seat: 4,
        card: fakeNonTrumpHighOrder,
        winnerSeat: 2,
        trickPoints: 99,
        logText: 'Trick won',
        delayMs: ONLINE_BOT_DELAY_MS,
      },
      // Advance trick immediately after trick-over -> durationMs 120, sound 'sweep'
      {
        seq: 6,
        handNumber: 1,
        phase: 'playing',
        type: 'advance-trick',
        trickNumber: 2,
        logText: 'Sweeping',
        delayMs: ONLINE_TRICK_PAUSE_MS,
      },
      // Next play on trick 3 -> resets curPlays & curWinner
      {
        seq: 7,
        handNumber: 1,
        phase: 'playing',
        type: 'play-card',
        seat: 1,
        card: sevenDiamonds,
        trickNumber: 3,
        delayMs: ONLINE_BOT_DELAY_MS,
      },
      // Advance trick NOT preceded by trick-over -> ONLINE_TRICK_PAUSE_MS
      {
        seq: 8,
        handNumber: 1,
        phase: 'playing',
        type: 'advance-trick',
        delayMs: ONLINE_TRICK_PAUSE_MS,
      },
    ],
    {
      trickNumber: 2,
      plays: [{ seat: 1, card: { ...sevenDiamonds, points: 4 } }],
      phase: 'playing',
      winnerSeat: null,
    },
    0,
    { elapsedMs: 100 },
  );

  // Frame 0: pre-bot beat
  assert.equal(playFrames[0].durationMs, ONLINE_BOT_DELAY_MS - 100);
  assert.equal(playFrames[0].phase, 'playing');
  assert.equal(playFrames[0].activeSeat, 2);
  assert.equal(playFrames[0].trickPoints, 4);
  assert.equal(playFrames[0].plays.length, 1);

  // Frame 1: bot seat 2 plays trumpOrder11 with isCardUnder
  assert.equal(playFrames[1].plays.length, 2);
  assert.equal(playFrames[1].plays[1].isCardUnder, true);
  assert.equal(playFrames[1].sound, 'trumpSlam');
  assert.equal(playFrames[1].durationMs, ONLINE_BOT_DELAY_MS);
  assert.equal(playFrames[1].trickPoints, 4 + trumpOrder11.points);

  // Frame 2: bot seat 3 plays trumpOrder10 (self play aceHearts included, duplicate NOT added!)
  assert.equal(playFrames[2].plays.length, 4);
  assert.equal(playFrames[2].sound, 'play');

  // Frame 3: bot seat 4 ends trick (non-trump even with trumpOrder 15 -> sound 'play')
  assert.equal(playFrames[3].phase, 'trick-over');
  assert.equal(playFrames[3].winnerSeat, 2);
  assert.equal(playFrames[3].trickPoints, 99);
  assert.equal(playFrames[3].durationMs, ONLINE_TRICK_PAUSE_MS);
  assert.equal(playFrames[3].sound, 'play');

  // Frame 4: sweep after trick-over -> 120ms
  assert.equal(playFrames[4].phase, 'trick-over');
  assert.equal(playFrames[4].durationMs, 120);
  assert.equal(playFrames[4].sound, 'sweep');
  assert.equal(playFrames[4].activeSeat, null);
  assert.equal(playFrames[4].trickNumber, 2);

  // Frame 5: new trick 3 resets plays
  assert.equal(playFrames[5].trickNumber, 3);
  assert.equal(playFrames[5].plays.length, 1);
  assert.equal(playFrames[5].winnerSeat, null);
  assert.equal(playFrames[5].sound, 'play');

  // Frame 6: sweep NOT preceded by trick-over -> ONLINE_TRICK_PAUSE_MS
  assert.equal(playFrames[6].durationMs, ONLINE_TRICK_PAUSE_MS);
  assert.equal(playFrames[6].sound, 'sweep');

  // 3. elapsedMs clamp floor (200ms) and base phase 'trick-over' -> sweep 120ms
  const clampedFrames = buildOnlineReplayFrames(
    [
      {
        seq: 1,
        handNumber: 1,
        phase: 'playing',
        type: 'play-card',
        seat: 1,
        card: sevenDiamonds,
        delayMs: 100,
      },
    ],
    { trickNumber: 1, plays: [], phase: 'playing', winnerSeat: null },
    0,
    { elapsedMs: 600 },
  );
  assert.equal(clampedFrames[0].durationMs, 200);

  const defaultDelayFrames = buildOnlineReplayFrames(
    [
      {
        seq: 1,
        handNumber: 1,
        phase: 'trick-over',
        type: 'play-card',
        seat: 1,
        card: sevenDiamonds,
        delayMs: 100,
      },
    ],
    { trickNumber: 1, plays: [], phase: 'playing', winnerSeat: null },
    0,
  );
  assert.equal(defaultDelayFrames[0].durationMs, ONLINE_BOT_DELAY_MS);
  assert.equal(defaultDelayFrames[1].winnerSeat, null);

  // Base phase 'trick-over' followed by advance-trick uses 120ms sweep
  const baseTrickOverFrames = buildOnlineReplayFrames(
    [
      { seq: 1, handNumber: 1, phase: 'playing', type: 'advance-trick', delayMs: 100 },
      { seq: 2, handNumber: 1, phase: 'playing', type: 'advance-trick', delayMs: 100 }, // curPlays empty -> skipped
    ],
    {
      trickNumber: 1,
      plays: [{ seat: 0, card: queenClubs }],
      phase: 'trick-over',
      winnerSeat: 0,
    },
    0,
  );
  assert.equal(baseTrickOverFrames.length, 1);
  assert.equal(baseTrickOverFrames[0].durationMs, 120);
  assert.equal(baseTrickOverFrames[0].trickNumber, 1);

  // 4. Non-play events preserve exact basePhase when ev.phase is 'playing' (kills all initial curPhase mutants)
  for (const basePhase of ['picking', 'burying', 'calling', 'cracking', 'playing'] as const) {
    const f = buildOnlineReplayFrames(
      [
        { seq: 1, handNumber: 1, phase: 'playing', type: 'pass', seat: 1, delayMs: 250 },
      ],
      { trickNumber: 1, plays: [], phase: basePhase, winnerSeat: null },
      0,
    );
    assert.equal(f[0].phase, basePhase);
  }
  // Unknown base phase defaults to 'playing'
  const unknownBaseFrame = buildOnlineReplayFrames(
    [{ seq: 1, handNumber: 1, phase: 'playing', type: 'pass', seat: 1, delayMs: 100 }],
    { trickNumber: 1, plays: [], phase: 'unknown-phase', winnerSeat: null },
    0,
  );
  assert.equal(unknownBaseFrame[0].phase, 'playing');

  // isFreshHandStart resets lastFrameWasTrickOver to false (verified by following advance-trick using ONLINE_TRICK_PAUSE_MS)
  const freshResetFrames = buildOnlineReplayFrames(
    [
      { seq: 1, handNumber: 1, phase: 'playing', type: 'play-card', seat: 0, card: queenClubs, delayMs: 0 },
      { seq: 2, handNumber: 1, phase: 'playing', type: 'advance-trick', delayMs: 100 },
    ],
    { trickNumber: 1, plays: [], phase: 'trick-over', winnerSeat: 0 },
    0,
    { isFreshHandStart: true },
  );
  assert.equal(freshResetFrames[1].durationMs, ONLINE_TRICK_PAUSE_MS);

  // trick-over play followed by silent playing play resets curPhase='playing' and curWinner=null
  const resetAfterTrickOver = buildOnlineReplayFrames(
    [
      { seq: 1, handNumber: 1, phase: 'trick-over', type: 'play-card', seat: 0, card: queenClubs, winnerSeat: 0, delayMs: 0 },
      { seq: 2, handNumber: 1, phase: 'playing', type: 'play-card', seat: 0, card: sevenDiamonds, delayMs: 0 },
      { seq: 3, handNumber: 1, phase: 'playing', type: 'pass', seat: 1, delayMs: 100 },
    ],
    { trickNumber: 1, plays: [], phase: 'playing', winnerSeat: null },
    0,
  );
  assert.equal(resetAfterTrickOver[0].phase, 'playing');
  assert.equal(resetAfterTrickOver[0].winnerSeat, null);

  // advance-trick resets curPhase='playing' and lastFrameWasTrickOver=false
  const advanceResetFrames = buildOnlineReplayFrames(
    [
      { seq: 1, handNumber: 1, phase: 'playing', type: 'advance-trick', delayMs: 0 },
      { seq: 2, handNumber: 1, phase: 'playing', type: 'play-card', seat: 0, card: sevenDiamonds, delayMs: 0 },
      { seq: 3, handNumber: 1, phase: 'playing', type: 'advance-trick', delayMs: 100 },
    ],
    { trickNumber: 1, plays: [{ seat: 0, card: queenClubs }], phase: 'trick-over', winnerSeat: 0 },
    0,
  );
  assert.equal(advanceResetFrames[0].phase, 'trick-over');
  assert.equal(advanceResetFrames[0].durationMs, ONLINE_TRICK_PAUSE_MS);

  const advancePhaseResetFrames = buildOnlineReplayFrames(
    [
      { seq: 1, handNumber: 1, phase: 'playing', type: 'advance-trick', delayMs: 0 },
      { seq: 2, handNumber: 1, phase: 'playing', type: 'pass', seat: 1, delayMs: 100 },
    ],
    { trickNumber: 1, plays: [{ seat: 0, card: queenClubs }], phase: 'trick-over', winnerSeat: 0 },
    0,
  );
  assert.equal(advancePhaseResetFrames[0].phase, 'playing');

  // base.phase = 'playing' with non-play event stays 'playing' (kills base.phase === 'trick-over' -> true)
  const basePlayingPass = buildOnlineReplayFrames(
    [{ seq: 1, handNumber: 1, phase: 'playing', type: 'pass', seat: 1, delayMs: 100 }],
    { trickNumber: 1, plays: [{ seat: 0, card: queenClubs }], phase: 'playing', winnerSeat: null },
    0,
  );
  assert.equal(basePlayingPass[0].phase, 'playing');
  const basePlayingAdvance = buildOnlineReplayFrames(
    [{ seq: 1, handNumber: 1, phase: 'playing', type: 'advance-trick', delayMs: 100 }],
    { trickNumber: 1, plays: [{ seat: 0, card: queenClubs }], phase: 'playing', winnerSeat: null },
    0,
  );
  assert.equal(basePlayingAdvance[0].durationMs, ONLINE_TRICK_PAUSE_MS);

  const nonPlayEvents: OnlineActionEvent[] = [
    { seq: 1, handNumber: 1, phase: 'picking', type: 'pick', seat: 0, delayMs: 300 }, // self -> skip
    { seq: 2, handNumber: 1, phase: 'picking', type: 'pick', seat: 1, delayMs: 0 }, // delay 0 -> skip
    { seq: 3, handNumber: 1, phase: 'picking', type: 'pick', seat: 1, trickNumber: 2, logText: 'Pick', delayMs: 300 },
    { seq: 4, handNumber: 1, phase: 'burying', type: 'bury', seat: 1, logEmphasis: 'normal', delayMs: 400 },
    { seq: 5, handNumber: 1, phase: 'calling', type: 'call', delayMs: 350 }, // seat omitted -> null
    { seq: 6, handNumber: 1, phase: 'cracking', type: 'crack', seat: 2, delayMs: 300 },
    { seq: 7, handNumber: 1, phase: 'playing', type: 'no-crack', seat: 3, delayMs: 200 }, // keeps curPhase 'cracking'
    { seq: 8, handNumber: 1, phase: 'playing', type: 'advance-trick', delayMs: 300 }, // resets lastFrameWasTrickOver
  ];
  const nonPlayFrames = buildOnlineReplayFrames(
    nonPlayEvents,
    { trickNumber: 1, plays: [{ seat: 0, card: queenClubs }], phase: 'trick-over', winnerSeat: 0 },
    0,
  );
  assert.equal(nonPlayFrames.length, 6);
  assert.equal(nonPlayFrames[0].phase, 'picking');
  assert.equal(nonPlayFrames[0].trickNumber, 2);
  assert.equal(nonPlayFrames[0].sound, 'select');
  assert.equal(nonPlayFrames[0].activeSeat, 1);
  assert.equal(nonPlayFrames[1].phase, 'burying');
  assert.equal(nonPlayFrames[1].sound, 'bury');
  assert.equal(nonPlayFrames[2].phase, 'calling');
  assert.equal(nonPlayFrames[2].activeSeat, null);
  assert.equal(nonPlayFrames[3].phase, 'cracking');
  assert.equal(nonPlayFrames[4].phase, 'cracking'); // unchanged from previous
  assert.equal(nonPlayFrames[4].sound, 'select');
  // Since nonPlayFrames[4] reset lastFrameWasTrickOver to false, advance-trick uses ONLINE_TRICK_PAUSE_MS
  assert.equal(nonPlayFrames[5].durationMs, ONLINE_TRICK_PAUSE_MS);
  assert.equal(nonPlayFrames[5].sound, 'sweep');
  assert.equal(nonPlayFrames[5].trickNumber, 1);

  // Defensive fallback: undefined card inside plays array computes 0 points cleanly in both reduce loops
  const safePtsFrames = buildOnlineReplayFrames(
    [
      { seq: 1, handNumber: 1, phase: 'playing', type: 'pass', seat: 1, delayMs: 100 },
      { seq: 2, handNumber: 1, phase: 'playing', type: 'play-card', seat: 1, card: sevenDiamonds, delayMs: 100 },
    ],
    { trickNumber: 1, plays: [{ seat: 0, card: undefined as unknown as Card }], phase: 'playing', winnerSeat: null },
    0,
  );
  assert.equal(safePtsFrames[0].trickPoints, 0);
  assert.equal(safePtsFrames[1].trickPoints, 0);
  assert.equal(safePtsFrames[2].trickPoints, 0);

  // Same seat different card is NOT deduplicated
  const diffCardFrames = buildOnlineReplayFrames(
    [
      { seq: 1, handNumber: 1, phase: 'playing', type: 'play-card', seat: 1, card: queenClubs, delayMs: 0 },
      { seq: 2, handNumber: 1, phase: 'playing', type: 'play-card', seat: 1, card: sevenDiamonds, delayMs: 200 },
    ],
    { trickNumber: 1, plays: [], phase: 'playing', winnerSeat: null },
    0,
  );
  assert.equal(diffCardFrames[1].plays.length, 2);

  // Advance trick with delayMs 0 emits no sweep frame but still increments trick number
  const silentAdvanceFrames = buildOnlineReplayFrames(
    [
      { seq: 1, handNumber: 1, phase: 'playing', type: 'advance-trick', delayMs: 0 },
      { seq: 2, handNumber: 1, phase: 'playing', type: 'pass', seat: 1, delayMs: 100 },
    ],
    { trickNumber: 2, plays: [{ seat: 0, card: queenClubs }], phase: 'playing', winnerSeat: null },
    0,
  );
  assert.equal(silentAdvanceFrames.length, 1);
  assert.equal(silentAdvanceFrames[0].trickNumber, 3);
  assert.deepEqual(silentAdvanceFrames[0].plays, []);

  // play-card with a different trickNumber resets plays, winner, phase, and lastFrameWasTrickOver
  const trickJumpFrames = buildOnlineReplayFrames(
    [
      {
        seq: 1,
        handNumber: 1,
        phase: 'playing',
        type: 'play-card',
        seat: 1,
        card: sevenDiamonds,
        trickNumber: 4,
        delayMs: 0,
      },
      {
        seq: 2,
        handNumber: 1,
        phase: 'playing',
        type: 'pass',
        seat: 2,
        delayMs: 100,
      },
      {
        seq: 3,
        handNumber: 1,
        phase: 'playing',
        type: 'advance-trick',
        delayMs: ONLINE_TRICK_PAUSE_MS,
      },
    ],
    {
      trickNumber: 2,
      plays: [{ seat: 0, card: queenClubs }],
      phase: 'trick-over',
      winnerSeat: 0,
    },
    0,
  );
  assert.equal(trickJumpFrames.length, 2);
  assert.equal(trickJumpFrames[0].phase, 'playing');
  assert.equal(trickJumpFrames[1].trickNumber, 4);
  assert.equal(trickJumpFrames[1].plays.length, 1);
  assert.equal(trickJumpFrames[1].plays[0].card.id, sevenDiamonds.id);
  assert.equal(trickJumpFrames[1].winnerSeat, null);
  assert.equal(trickJumpFrames[1].durationMs, ONLINE_TRICK_PAUSE_MS);
  assert.equal(trickJumpFrames[1].sound, 'sweep');

  // play-card with undefined card falls through to non-play event branch
  const cardlessPlayFrames = buildOnlineReplayFrames(
    [{ seq: 1, handNumber: 1, phase: 'playing', type: 'play-card', seat: 1, delayMs: 120 }],
    { trickNumber: 1, plays: [], phase: 'playing', winnerSeat: null },
    0,
  );
  assert.equal(cardlessPlayFrames.length, 1);
  assert.equal(cardlessPlayFrames[0].sound, 'select');
  assert.equal(cardlessPlayFrames[0].durationMs, 120);

  // play-card with non-number seat falls through to non-play event branch
  const seatlessPlayFrames = buildOnlineReplayFrames(
    [{ seq: 1, handNumber: 1, phase: 'playing', type: 'play-card', card: queenClubs, delayMs: 120 }],
    { trickNumber: 1, plays: [], phase: 'playing', winnerSeat: null },
    0,
  );
  assert.equal(seatlessPlayFrames.length, 1);
  assert.equal(seatlessPlayFrames[0].sound, 'select');
  assert.equal(seatlessPlayFrames[0].activeSeat, null);
});

test('buildOnlineReplayFrames tracks partnerRevealed strictly per frame without premature leaks', () => {
  const queenClubs = getCard('Q-clubs');
  const aceClubs = getCard('A-clubs');
  const sevenClubs = getCard('7-clubs');

  // 1. Multi-trick bot chain: Trick 2 (unrevealed) -> advance-trick -> Trick 3 lead -> Trick 3 Ace play (revealed)
  const chainEvents: OnlineActionEvent[] = [
    { seq: 1, handNumber: 1, phase: 'trick-over', type: 'play-card', seat: 1, card: queenClubs, trickNumber: 2, winnerSeat: 1, delayMs: ONLINE_BOT_DELAY_MS },
    { seq: 2, handNumber: 1, phase: 'playing', type: 'advance-trick', trickNumber: 2, delayMs: ONLINE_TRICK_PAUSE_MS },
    { seq: 3, handNumber: 1, phase: 'playing', type: 'play-card', seat: 1, card: sevenClubs, trickNumber: 3, delayMs: ONLINE_BOT_DELAY_MS },
    { seq: 4, handNumber: 1, phase: 'playing', type: 'play-card', seat: 2, card: aceClubs, trickNumber: 3, partnerRevealed: true, delayMs: ONLINE_BOT_DELAY_MS },
    { seq: 5, handNumber: 1, phase: 'playing', type: 'play-card', seat: 3, card: getCard('10-clubs'), trickNumber: 3, delayMs: ONLINE_BOT_DELAY_MS },
  ];
  const frames = buildOnlineReplayFrames(
    chainEvents,
    { trickNumber: 2, plays: [], phase: 'playing', winnerSeat: null, partnerRevealed: false },
    0,
  );
  // Frame 0: pre-bot beat before Trick 2 play -> false
  assert.equal(frames[0].partnerRevealed, false);
  // Frame 1: Trick 2 final play -> false
  assert.equal(frames[1].partnerRevealed, false);
  // Frame 2: advance-trick sweep of Trick 2 -> false
  assert.equal(frames[2].partnerRevealed, false);
  // Frame 3: Trick 3 lead (before Ace) -> false
  assert.equal(frames[3].partnerRevealed, false);
  // Frame 4: Trick 3 Ace play -> true!
  assert.equal(frames[4].partnerRevealed, true);
  // Frame 5: Trick 3 play after Ace -> true!
  assert.equal(frames[5].partnerRevealed, true);

  // 2. Pre-bot beat immediately before a bot's Ace play stays partnerRevealed: false
  const preBeatFrames = buildOnlineReplayFrames(
    [
      { seq: 1, handNumber: 1, phase: 'playing', type: 'play-card', seat: 2, card: aceClubs, trickNumber: 3, partnerRevealed: true, delayMs: ONLINE_BOT_DELAY_MS },
    ],
    { trickNumber: 3, plays: [{ seat: 1, card: sevenClubs }], phase: 'playing', winnerSeat: null, partnerRevealed: false },
    0,
  );
  assert.equal(preBeatFrames.length, 2);
  assert.equal(preBeatFrames[0].partnerRevealed, false);
  assert.equal(preBeatFrames[1].partnerRevealed, true);

  // 3. base.partnerRevealed: true preserves true; isFreshHandStart resets to false
  const alreadyRevealedFrames = buildOnlineReplayFrames(
    [{ seq: 1, handNumber: 1, phase: 'playing', type: 'play-card', seat: 1, card: sevenClubs, trickNumber: 4, delayMs: ONLINE_BOT_DELAY_MS }],
    { trickNumber: 4, plays: [], phase: 'playing', winnerSeat: null, partnerRevealed: true },
    0,
  );
  assert.equal(alreadyRevealedFrames[0].partnerRevealed, true);
  assert.equal(alreadyRevealedFrames[1].partnerRevealed, true);

  const freshHandFrames = buildOnlineReplayFrames(
    [{ seq: 1, handNumber: 2, phase: 'picking', type: 'pass', seat: 1, delayMs: 300 }],
    { trickNumber: 1, plays: [], phase: 'picking', winnerSeat: null, partnerRevealed: true },
    0,
    { isFreshHandStart: true },
  );
  assert.equal(freshHandFrames[0].partnerRevealed, false);
  assert.equal(freshHandFrames[1].partnerRevealed, false);

  // 4. advance-trick carrying partnerRevealed: true (final trick -> hand-over) keeps sweep frame false, updates after
  const finalSweepFrames = buildOnlineReplayFrames(
    [
      { seq: 1, handNumber: 1, phase: 'playing', type: 'advance-trick', trickNumber: 6, partnerRevealed: true, delayMs: ONLINE_TRICK_PAUSE_MS },
      { seq: 2, handNumber: 1, phase: 'playing', type: 'pass', seat: 1, delayMs: 200 },
    ],
    { trickNumber: 6, plays: [{ seat: 0, card: queenClubs }], phase: 'trick-over', winnerSeat: 0, partnerRevealed: false },
    0,
  );
  assert.equal(finalSweepFrames[0].partnerRevealed, false);
  assert.equal(finalSweepFrames[1].partnerRevealed, true);

  // 5. Self/delayMs=0 Ace play still updates partnerRevealed for subsequent frames
  const selfRevealFrames = buildOnlineReplayFrames(
    [
      { seq: 1, handNumber: 1, phase: 'playing', type: 'play-card', seat: 0, card: aceClubs, trickNumber: 3, partnerRevealed: true, delayMs: 0 },
      { seq: 2, handNumber: 1, phase: 'playing', type: 'play-card', seat: 1, card: sevenClubs, trickNumber: 3, delayMs: ONLINE_BOT_DELAY_MS },
    ],
    { trickNumber: 3, plays: [], phase: 'playing', winnerSeat: null, partnerRevealed: false },
    0,
  );
  assert.equal(selfRevealFrames[0].partnerRevealed, true);

  // 6. Non-play event carrying partnerRevealed: true propagates partnerRevealed: true
  const nonPlayRevealFrames = buildOnlineReplayFrames(
    [{ seq: 1, handNumber: 1, phase: 'playing', type: 'pass', seat: 1, partnerRevealed: true, delayMs: 200 }],
    { trickNumber: 1, plays: [], phase: 'playing', winnerSeat: null, partnerRevealed: false },
    0,
  );
  assert.equal(nonPlayRevealFrames[0].partnerRevealed, true);
});

test('buildOnlineDisplayGameState masks future partner reveal, contract, and completedTricks during replay', () => {
  const baseState = makeDeterministicState();
  const sanitized = sanitizeOnlineGameState(
    {
      ...baseState,
      phase: 'hand-over',
      pickerSeat: 0,
      partnerSeat: 2,
      partnerRevealed: true,
      goingAlone: false,
      isLeaster: false,
      calledCard: { suit: 'clubs', rank: 'A', cardId: 'A-clubs' },
      calledPartnerCardId: 'A-clubs',
      crackedBySeat: 1,
      recracked: true,
      completedTricks: [
        { number: 1, leadSeat: 0, leadEffectiveSuit: 'clubs', plays: [], winnerSeat: 0, points: 10 },
        { number: 2, leadSeat: 0, leadEffectiveSuit: 'clubs', plays: [], winnerSeat: 2, points: 20 },
      ],
    },
    3,
  );

  // 1. Returns exact reference when replayFrame is null
  assert.equal(buildOnlineDisplayGameState(sanitized, null, 3), sanitized);

  // 2. Defender & Picker see partnerSeat: null & partnerRevealed: false when frame is unrevealed
  const unrevealedPlaying = {
    trickNumber: 2,
    plays: [],
    phase: 'playing' as const,
    winnerSeat: null,
    trickPoints: 0,
    activeSeat: 1,
    partnerRevealed: false,
    durationMs: 640,
  };
  const defView = buildOnlineDisplayGameState(sanitized, unrevealedPlaying, 3);
  assert.equal(defView.partnerSeat, null);
  assert.equal(defView.partnerRevealed, false);
  assert.equal(defView.phase, 'playing');
  assert.equal(defView.turnSeat, 1);
  assert.deepEqual(defView.completedTricks.map((t) => t.number), [1]);
  assert.equal(defView.pickerSeat, 0);
  assert.equal(defView.calledPartnerCardId, 'A-clubs');
  assert.equal(defView.crackedBySeat, 1);
  assert.equal(defView.recracked, true);

  const pickerView = buildOnlineDisplayGameState(sanitized, unrevealedPlaying, 0);
  assert.equal(pickerView.partnerSeat, null);
  assert.equal(pickerView.partnerRevealed, false);

  // 3. Secret partner viewer still sees own partnerSeat during playing (with partnerRevealed: false)
  const partnerView = buildOnlineDisplayGameState(sanitized, unrevealedPlaying, 2);
  assert.equal(partnerView.partnerSeat, 2);
  assert.equal(partnerView.partnerRevealed, false);

  // 4. Revealed playing frame exposes partnerSeat & partnerRevealed: true
  const revealedView = buildOnlineDisplayGameState(
    sanitized,
    { ...unrevealedPlaying, partnerRevealed: true, activeSeat: null },
    3,
  );
  assert.equal(revealedView.partnerSeat, 2);
  assert.equal(revealedView.partnerRevealed, true);
  assert.equal(revealedView.turnSeat, sanitized.turnSeat);

  // 5. Picking frame masks pickerSeat, partnerSeat, goingAlone, isLeaster, call & crack fields
  const pickingView = buildOnlineDisplayGameState(
    sanitized,
    { ...unrevealedPlaying, phase: 'picking', trickNumber: 1, partnerRevealed: true },
    2,
  );
  assert.equal(pickingView.pickerSeat, null);
  assert.equal(pickingView.partnerSeat, null);
  assert.equal(pickingView.partnerRevealed, false);
  assert.equal(pickingView.goingAlone, false);
  assert.equal(pickingView.isLeaster, false);
  assert.equal(pickingView.calledCard, null);
  assert.equal(pickingView.calledPartnerCardId, null);
  assert.equal(pickingView.crackedBySeat, null);
  assert.equal(pickingView.recracked, false);
  assert.deepEqual(pickingView.completedTricks, []);

  // 6. Calling frame keeps pickerSeat but masks call/partner/crack fields
  const callingView = buildOnlineDisplayGameState(
    sanitized,
    { ...unrevealedPlaying, phase: 'calling', trickNumber: 1, partnerRevealed: true },
    2,
  );
  assert.equal(callingView.pickerSeat, 0);
  assert.equal(callingView.partnerSeat, null);
  assert.equal(callingView.partnerRevealed, false);
  assert.equal(callingView.calledCard, null);
  assert.equal(callingView.calledPartnerCardId, null);
  assert.equal(callingView.crackedBySeat, null);
  assert.equal(callingView.recracked, false);
});

test('sanitizeOnlineErrorForUi hides protocol jargon and keeps friendly messages', () => {
  const fb = 'Something went wrong. Please try again.';
  assert.equal(sanitizeOnlineErrorForUi(undefined, fb), fb);
  assert.equal(sanitizeOnlineErrorForUi('   ', fb), fb);
  assert.equal(sanitizeOnlineErrorForUi('Invalid action payload', fb), fb);
  assert.equal(sanitizeOnlineErrorForUi('Invalid cardId', fb), fb);
  assert.equal(sanitizeOnlineErrorForUi('Request failed (500)', fb), fb);
  assert.equal(sanitizeOnlineErrorForUi('Unknown call requires a valid underCardId', fb), fb);
  assert.equal(sanitizeOnlineErrorForUi('Online server URL is not configured.', fb), fb);
  assert.equal(sanitizeOnlineErrorForUi('Room not found or expired', fb), 'Room not found or expired');
  assert.equal(
    sanitizeOnlineErrorForUi('Only the host can remove players', fb),
    'Only the host can remove players',
  );
  assert.equal(
    sanitizeOnlineErrorForUi('You are not seated at this table', fb),
    'You are not seated at this table',
  );
});

test('sanitizeOnlineGameState hides silent J♦ solo from defenders until revealed or hand-over', () => {
  const players = createDefaultPlayers(5, 'hard');
  const hands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'Q-hearts', 'Q-diamonds', 'J-clubs', 'J-diamonds'],
    ['A-hearts', '9-hearts', '10-spades', '9-clubs', '8-clubs', '7-spades'],
    ['A-spades', 'K-clubs', '7-clubs', '9-diamonds', '8-diamonds', '7-hearts'],
    ['8-hearts', 'A-clubs', 'J-hearts', '9-spades', 'J-spades', 'K-spades'],
    ['K-hearts', '10-clubs', '10-diamonds', 'K-diamonds', '8-spades', 'A-diamonds'],
  ];
  let state = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, partnerRule: 'jack-of-diamonds', allowCracking: false },
    dealerSeat: 4,
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: (['7-diamonds', '10-hearts'] as CardId[]).map(getCard),
    },
  });
  state = applyPickDecision(state, 0, true);
  state = applyBury(state, 0, ['7-diamonds', '10-hearts']);
  assert.equal(state.goingAlone, true);
  assert.equal(state.partnerRevealed, false);

  // Picker sees goingAlone: true; Defenders see goingAlone: false
  assert.equal(sanitizeOnlineGameState(state, 0).goingAlone, true);
  for (let s = 1; s < 5; s++) {
    const view = sanitizeOnlineGameState(state, s);
    assert.equal(view.goingAlone, false);
    assert.equal(view.partnerSeat, null);
    assert.equal(view.calledPartnerCardId, 'J-diamonds');
  }

  // Once Picker plays J♦, everyone sees goingAlone: true
  const revealed = applyPlayCard(state, 0, 'J-diamonds');
  for (let s = 0; s < 5; s++) {
    assert.equal(sanitizeOnlineGameState(revealed, s).goingAlone, true);
    assert.equal(sanitizeOnlineGameState(revealed, s).partnerRevealed, true);
  }

  // At hand-over (even if unrevealed/buried), everyone sees goingAlone: true
  const handOverState: GameState = { ...state, phase: 'hand-over', partnerRevealed: true };
  for (let s = 0; s < 5; s++) {
    assert.equal(sanitizeOnlineGameState(handOverState, s).goingAlone, true);
  }
});

test('online mutation guards: validation, invite parsing, viewer bounds, and replay edge cases', () => {
  // Non-string guards
  assert.equal(isValidReactionId(null as unknown as string), false);
  assert.equal(isValidReactionId(123 as unknown as string), false);
  assert.equal(isValidCardId(null as unknown as string), false);
  assert.equal(isValidCardId(123 as unknown as string), false);
  assert.equal(isValidRoomCode(null as unknown as string), false);
  assert.equal(isValidRoomCode(123 as unknown as string), false);

  // extractInviteFromInput edge cases
  assert.equal(extractInviteFromInput(''), null);
  assert.equal(extractInviteFromInput('   '), null);
  assert.deepEqual(
    extractInviteFromInput('http://example.com/join?code=ABCDEFGHJK&t=tok_1234567890123456789012345678'),
    { code: 'ABCDEFGHJK', inviteToken: 'tok_1234567890123456789012345678' },
  );
  assert.deepEqual(
    extractInviteFromInput('https://example.com/join?code=ABCDEFGHJK&token=tok_1234567890123456789012345678'),
    { code: 'ABCDEFGHJK', inviteToken: 'tok_1234567890123456789012345678' },
  );
  assert.deepEqual(
    extractInviteFromInput('/join?code=ABCDEFGHJK'),
    { code: 'ABCDEFGHJK', inviteToken: '' },
  );
  assert.equal(
    extractInviteFromInput('https://example.com/join?t=tok_1234567890'),
    null,
  );
  assert.deepEqual(
    extractInviteFromInput('ABCDEFGHJK'),
    { code: 'ABCDEFGHJK', inviteToken: '' },
  );

  // validateClientGameAction seat / type guards
  assert.equal(validateClientGameAction({ type: 'pick', seat: 0, pick: true }, undefined).ok, false);
  assert.equal(validateClientGameAction({ type: 'pick', seat: '0', pick: true }, 0).ok, false);
  assert.equal(validateClientGameAction({ type: 'pick', seat: 1, pick: true }, 0).ok, false);
  assert.equal(
    validateClientGameAction(
      { type: 'call', seat: 0, option: { suit: 123, rank: 'A', cardId: 'A-clubs' } },
      0,
    ).ok,
    false,
  );

  // sanitizeOnlineGameState out-of-bounds / non-integer viewerSeat
  const players = createDefaultPlayers(5, 'hard');
  const baseState = startNewHand({ players, rules: DEFAULT_HOUSE_RULES, dealerSeat: 4 });
  for (const invalidSeat of [-1, 5, 1.5]) {
    const view = sanitizeOnlineGameState(baseState, invalidSeat);
    assert.ok(view.hands.every((h) => h.length === 0));
    assert.equal(view.buried.length, 0);
    assert.equal(view.partnerSeat, null);
  }

  // buildOnlineReplayFrames: isFreshHandStart suppresses duplicate pre-bot beat
  const botPlayEvent: OnlineActionEvent = {
    seq: 1,
    handNumber: 1,
    phase: 'playing',
    seat: 1,
    type: 'play-card',
    card: getCard('A-clubs'),
    trickNumber: 1,
    delayMs: ONLINE_BOT_DELAY_MS,
  };
  const freshFrames = buildOnlineReplayFrames(
    [botPlayEvent],
    {
      phase: 'picking',
      trickNumber: 1,
      plays: [],
      winnerSeat: null,
      partnerRevealed: false,
    },
    0,
    { isFreshHandStart: true },
  );
  assert.equal(freshFrames.length, 2);
  assert.equal(freshFrames[0].logText, 'Dealing new hand…');
  assert.equal(freshFrames[1].plays.length, 1);

  // Two consecutive bot play-card events insert pre-bot beat only once
  const botPlayEvent2: OnlineActionEvent = {
    ...botPlayEvent,
    seq: 2,
    seat: 2,
    card: getCard('9-clubs'),
  };
  const consecutiveFrames = buildOnlineReplayFrames(
    [botPlayEvent, botPlayEvent2],
    {
      phase: 'playing',
      trickNumber: 1,
      plays: [],
      winnerSeat: null,
      partnerRevealed: false,
    },
    0,
  );
  assert.equal(consecutiveFrames.length, 3);
  assert.equal(consecutiveFrames[0].plays.length, 0); // single pre-bot beat
  assert.equal(consecutiveFrames[1].plays.length, 1);
  assert.equal(consecutiveFrames[2].plays.length, 2);

  // play-card event missing card or with non-number seat is ignored
  const malformedFrames = buildOnlineReplayFrames(
    [
      { seq: 1, handNumber: 1, phase: 'playing', seat: 1, type: 'play-card', delayMs: 0 },
      { seq: 2, handNumber: 1, phase: 'playing', seat: '1' as unknown as number, type: 'play-card', card: getCard('A-clubs'), delayMs: 0 },
    ],
    {
      phase: 'playing',
      trickNumber: 1,
      plays: [],
      winnerSeat: null,
      partnerRevealed: false,
    },
    0,
  );
  assert.equal(malformedFrames.length, 0);

  // Multi-trick transition from trick-over resets phase to 'playing'
  const nextTrickFrames = buildOnlineReplayFrames(
    [
      {
        ...botPlayEvent,
        trickNumber: 2,
        delayMs: ONLINE_BOT_DELAY_MS,
      },
    ],
    {
      phase: 'trick-over',
      trickNumber: 1,
      plays: [{ seat: 0, card: getCard('7-clubs') }],
      winnerSeat: 0,
      partnerRevealed: false,
    },
    0,
  );
  assert.equal(nextTrickFrames.length, 2);
  assert.equal(nextTrickFrames[1].trickNumber, 2);
  assert.equal(nextTrickFrames[1].phase, 'playing');
  assert.equal(nextTrickFrames[1].plays.length, 1);
});

test('buildOnlineDisplayGameState syncs handCounts to cards visible in each replay frame', () => {
  // 5-player state where server has already advanced through multiple bot plays
  const players5 = createDefaultPlayers(5, 'hard');
  const base5 = sanitizeOnlineGameState(
    startNewHand({ players: players5, rules: { ...DEFAULT_HOUSE_RULES, playerCount: 5 }, dealerSeat: 4 }),
    0,
  );
  const progressed5 = {
    ...base5,
    pickerSeat: 2,
    handCounts: [3, 3, 2, 2, 2],
  };

  // null replayFrame preserves server handCounts unchanged
  assert.equal(buildOnlineDisplayGameState(progressed5, null, 0), progressed5);
  assert.deepEqual(buildOnlineDisplayGameState(progressed5, null, 0).handCounts, [3, 3, 2, 2, 2]);

  const baseFrame = {
    trickNumber: 1,
    plays: [] as { seat: number; card: Card }[],
    phase: 'picking' as const,
    winnerSeat: null,
    trickPoints: 0,
    activeSeat: 0,
    partnerRevealed: false,
    durationMs: 640,
  };

  // picking / calling / cracking return initialHandSize (6) for all 5 seats
  for (const phase of ['picking', 'calling', 'cracking'] as const) {
    assert.deepEqual(
      buildOnlineDisplayGameState(progressed5, { ...baseFrame, phase }, 0).handCounts,
      [6, 6, 6, 6, 6],
    );
  }

  // burying: just picked blind (sound !== 'bury') gives pickerSeat +2 cards
  assert.deepEqual(
    buildOnlineDisplayGameState(
      progressed5,
      { ...baseFrame, phase: 'burying', sound: 'select' },
      0,
    ).handCounts,
    [6, 6, 8, 6, 6],
  );
  // burying: sound === 'bury' gives all seats initialHandSize
  assert.deepEqual(
    buildOnlineDisplayGameState(
      progressed5,
      { ...baseFrame, phase: 'burying', sound: 'bury' },
      0,
    ).handCounts,
    [6, 6, 6, 6, 6],
  );
  // burying with pickerSeat: null gives all seats initialHandSize
  assert.deepEqual(
    buildOnlineDisplayGameState(
      { ...progressed5, pickerSeat: null },
      { ...baseFrame, phase: 'burying', sound: 'select' },
      0,
    ).handCounts,
    [6, 6, 6, 6, 6],
  );

  // playing trick 1: pre-bot beat (empty plays) keeps everyone at 6
  assert.deepEqual(
    buildOnlineDisplayGameState(
      progressed5,
      { ...baseFrame, phase: 'playing', trickNumber: 1, plays: [] },
      0,
    ).handCounts,
    [6, 6, 6, 6, 6],
  );

  // playing trick 1: incremental plays decrement ONLY seats shown in replayFrame.plays
  assert.deepEqual(
    buildOnlineDisplayGameState(
      progressed5,
      {
        ...baseFrame,
        phase: 'playing',
        trickNumber: 1,
        plays: [{ seat: 3, card: getCard('A-clubs') }],
      },
      0,
    ).handCounts,
    [6, 6, 6, 5, 6],
  );
  assert.deepEqual(
    buildOnlineDisplayGameState(
      progressed5,
      {
        ...baseFrame,
        phase: 'playing',
        trickNumber: 1,
        plays: [
          { seat: 3, card: getCard('A-clubs') },
          { seat: 4, card: getCard('9-clubs') },
        ],
      },
      0,
    ).handCounts,
    [6, 6, 6, 5, 5],
  );

  // playing trick 2: pre-bot beat shows 5 each, single play decrements only that seat to 4
  assert.deepEqual(
    buildOnlineDisplayGameState(
      progressed5,
      { ...baseFrame, phase: 'playing', trickNumber: 2, plays: [] },
      0,
    ).handCounts,
    [5, 5, 5, 5, 5],
  );
  assert.deepEqual(
    buildOnlineDisplayGameState(
      progressed5,
      {
        ...baseFrame,
        phase: 'playing',
        trickNumber: 2,
        plays: [{ seat: 2, card: getCard('Q-clubs') }],
      },
      0,
    ).handCounts,
    [5, 5, 4, 5, 5],
  );

  // trick-over on trick 6 decrements all playing seats to 0
  assert.deepEqual(
    buildOnlineDisplayGameState(
      progressed5,
      {
        ...baseFrame,
        phase: 'trick-over',
        trickNumber: 6,
        plays: [
          { seat: 0, card: getCard('7-clubs') },
          { seat: 1, card: getCard('8-clubs') },
          { seat: 2, card: getCard('9-clubs') },
          { seat: 3, card: getCard('10-clubs') },
          { seat: 4, card: getCard('K-clubs') },
        ],
        winnerSeat: 4,
      },
      0,
    ).handCounts,
    [0, 0, 0, 0, 0],
  );

  // Clamping guards: trickNumber 0 clamps playedBeforeTrick to 0; > initialHandSize clamps to 0
  assert.deepEqual(
    buildOnlineDisplayGameState(
      progressed5,
      { ...baseFrame, phase: 'playing', trickNumber: 0, plays: [] },
      0,
    ).handCounts,
    [6, 6, 6, 6, 6],
  );
  assert.deepEqual(
    buildOnlineDisplayGameState(
      progressed5,
      { ...baseFrame, phase: 'playing', trickNumber: 9, plays: [{ seat: 0, card: getCard('7-clubs') }] },
      0,
    ).handCounts,
    [0, 0, 0, 0, 0],
  );

  // 3-player game uses initialHandSize = 10
  const players3 = createDefaultPlayers(3, 'hard');
  const base3 = sanitizeOnlineGameState(
    startNewHand({ players: players3, rules: { ...DEFAULT_HOUSE_RULES, playerCount: 3 }, dealerSeat: 2 }),
    0,
  );
  const progressed3 = { ...base3, pickerSeat: 1, handCounts: [6, 6, 5] };

  assert.deepEqual(
    buildOnlineDisplayGameState(progressed3, { ...baseFrame, phase: 'picking' }, 0).handCounts,
    [10, 10, 10],
  );
  assert.deepEqual(
    buildOnlineDisplayGameState(
      progressed3,
      { ...baseFrame, phase: 'burying', sound: 'select' },
      0,
    ).handCounts,
    [10, 12, 10],
  );
  assert.deepEqual(
    buildOnlineDisplayGameState(
      progressed3,
      { ...baseFrame, phase: 'burying', sound: 'bury' },
      0,
    ).handCounts,
    [10, 10, 10],
  );
  assert.deepEqual(
    buildOnlineDisplayGameState(
      progressed3,
      {
        ...baseFrame,
        phase: 'playing',
        trickNumber: 3,
        plays: [{ seat: 1, card: getCard('A-spades') }],
      },
      0,
    ).handCounts,
    [8, 7, 8],
  );
  assert.deepEqual(
    buildOnlineDisplayGameState(
      progressed3,
      {
        ...baseFrame,
        phase: 'trick-over',
        trickNumber: 10,
        plays: [
          { seat: 0, card: getCard('7-spades') },
          { seat: 1, card: getCard('8-spades') },
          { seat: 2, card: getCard('9-spades') },
        ],
        winnerSeat: 2,
      },
      0,
    ).handCounts,
    [0, 0, 0],
  );
});

test('buildOnlineDisplayGameState rewinds scores, trickPoints, trickCounts, currentTrick, doublerMultiplier, blindCount, buried, and lastHandResult', () => {
  const players5 = createDefaultPlayers(5, 'hard');
  const base5 = sanitizeOnlineGameState(
    startNewHand({
      players: players5,
      rules: { ...DEFAULT_HOUSE_RULES, playerCount: 5 },
      dealerSeat: 4,
    }),
    0,
  );
  const handOverResult = {
    isLeaster: false,
    isDoublerRedeal: false,
    pickerWon: true,
    pickerPoints: 92,
    defenderPoints: 28,
    buryPoints: 10,
    pickerTricks: 5,
    defenderTricks: 1,
    multiplier: 4,
    reasons: ['Picker won (Schneider)', 'Doubler stakes (2x)'],
    seatDeltas: [16, -4, -4, -4, -4],
    leasterWinnerSeats: [],
    leasterSeatPoints: [],
    leasterSeatTricks: [],
  };
  const handOverState = {
    ...base5,
    phase: 'hand-over' as const,
    dealerSeat: 4,
    pickerSeat: 0,
    partnerSeat: 1,
    partnerRevealed: true,
    goingAlone: false,
    isLeaster: false,
    doublerMultiplier: 1,
    scores: [16, -4, -4, -4, -4],
    buried: [getCard('A-diamonds'), getCard('10-diamonds')],
    buriedCount: 2,
    blindCount: 0,
    trickPoints: [60, 22, 28, 0, 0],
    trickCounts: [4, 1, 1, 0, 0],
    completedTricks: [
      { number: 1, leadSeat: 0, leadEffectiveSuit: 'clubs' as const, plays: [], winnerSeat: 0, points: 20 },
      { number: 2, leadSeat: 0, leadEffectiveSuit: 'spades' as const, plays: [], winnerSeat: 2, points: 28 },
      { number: 3, leadSeat: 2, leadEffectiveSuit: 'hearts' as const, plays: [], winnerSeat: 1, points: 22 },
      { number: 4, leadSeat: 1, leadEffectiveSuit: 'trump' as const, plays: [], winnerSeat: 0, points: 10 },
      { number: 5, leadSeat: 0, leadEffectiveSuit: 'trump' as const, plays: [], winnerSeat: 0, points: 15 },
      { number: 6, leadSeat: 0, leadEffectiveSuit: 'trump' as const, plays: [], winnerSeat: 0, points: 15 },
    ],
    currentTrick: {
      number: 6,
      leadSeat: 0,
      leadEffectiveSuit: 'trump' as const,
      plays: [],
      winnerSeat: 0,
      points: 15,
    },
    lastHandResult: handOverResult,
  };

  // null replayFrame returns authoritative hand-over state unchanged (exact reference)
  assert.equal(buildOnlineDisplayGameState(handOverState, null, 0), handOverState);
  assert.deepEqual(buildOnlineDisplayGameState(handOverState, null, 0).scores, [16, -4, -4, -4, -4]);

  const baseFrame = {
    trickNumber: 2,
    plays: [] as { seat: number; card: Card }[],
    phase: 'playing' as const,
    winnerSeat: null as number | null,
    trickPoints: 0,
    activeSeat: 0 as number | null,
    partnerRevealed: false,
    durationMs: 640,
  };

  // During Trick 2 in-progress replay: scores are rewound to [0,0,0,0,0], lastHandResult is null,
  // doublerMultiplier is rewound to 2, and ONLY Trick 1 is counted in trickPoints/trickCounts.
  const duringTrick2 = buildOnlineDisplayGameState(handOverState, baseFrame, 0);
  assert.deepEqual(duringTrick2.scores, [0, 0, 0, 0, 0]);
  assert.equal(duringTrick2.lastHandResult, null);
  assert.equal(duringTrick2.doublerMultiplier, 2);
  assert.deepEqual(duringTrick2.trickPoints, [20, 0, 0, 0, 0]);
  assert.deepEqual(duringTrick2.trickCounts, [1, 0, 0, 0, 0]);
  assert.equal(duringTrick2.currentTrick.number, 2);
  assert.equal(duringTrick2.currentTrick.leadSeat, 0);
  assert.equal(duringTrick2.currentTrick.leadEffectiveSuit, null);
  assert.deepEqual(duringTrick2.currentTrick.plays, []);
  assert.equal(duringTrick2.currentTrick.winnerSeat, null);
  assert.equal(duringTrick2.currentTrick.points, 0);
  assert.equal(duringTrick2.blindCount, 0);
  assert.equal(duringTrick2.buriedCount, 2);
  assert.equal(duringTrick2.buried.length, 2);

  // Does not mutate source state arrays
  assert.deepEqual(handOverState.scores, [16, -4, -4, -4, -4]);
  assert.deepEqual(handOverState.trickPoints, [60, 22, 28, 0, 0]);
  assert.deepEqual(handOverState.trickCounts, [4, 1, 1, 0, 0]);

  // Non-zero prior scores: subtracts only current hand's seatDeltas
  const priorScoreState = {
    ...handOverState,
    scores: [20, -5, -5, -5, -5],
  };
  assert.deepEqual(
    buildOnlineDisplayGameState(priorScoreState, baseFrame, 0).scores,
    [4, -1, -1, -1, -1],
  );

  // Missing seatDelta index falls back to 0 rather than NaN
  const shortDeltaState = {
    ...handOverState,
    lastHandResult: { ...handOverResult, seatDeltas: [16, -4] },
  };
  assert.deepEqual(
    buildOnlineDisplayGameState(shortDeltaState, baseFrame, 0).scores,
    [0, 0, -4, -4, -4],
  );

  // Non-hand-over state preserves scores AND doublerMultiplier unchanged even with replayFrame
  const playingState = { ...handOverState, phase: 'playing' as const, scores: [8, -2, -2, -2, -2] };
  const playingReplayView = buildOnlineDisplayGameState(playingState, baseFrame, 0);
  assert.deepEqual(playingReplayView.scores, [8, -2, -2, -2, -2]);
  assert.equal(playingReplayView.doublerMultiplier, 1);

  // Even if a playing frame carries a non-null winnerSeat/trickPoints, do NOT credit until trick-over
  const playingWithWinnerView = buildOnlineDisplayGameState(
    handOverState,
    { ...baseFrame, phase: 'playing', trickNumber: 2, winnerSeat: 2, trickPoints: 28 },
    0,
  );
  assert.deepEqual(playingWithWinnerView.trickPoints, [20, 0, 0, 0, 0]);
  assert.deepEqual(playingWithWinnerView.trickCounts, [1, 0, 0, 0, 0]);

  // During Trick 2 trick-over: scores stay rewound, Trick 1 + Trick 2 are counted, Tricks 3-6 are NOT
  const trick2Plays = [
    { seat: 3, card: getCard('Q-clubs') },
    { seat: 4, card: getCard('J-spades') },
  ];
  const trick2Over = buildOnlineDisplayGameState(
    handOverState,
    {
      ...baseFrame,
      phase: 'trick-over',
      trickNumber: 2,
      plays: trick2Plays,
      winnerSeat: 2,
      trickPoints: 28,
    },
    0,
  );
  assert.deepEqual(trick2Over.scores, [0, 0, 0, 0, 0]);
  assert.deepEqual(trick2Over.trickPoints, [20, 0, 28, 0, 0]);
  assert.deepEqual(trick2Over.trickCounts, [1, 0, 1, 0, 0]);
  assert.equal(trick2Over.currentTrick.leadSeat, 3);
  assert.equal(trick2Over.currentTrick.leadEffectiveSuit, 'trump');
  assert.equal(trick2Over.currentTrick.plays, trick2Plays);
  assert.equal(trick2Over.currentTrick.winnerSeat, 2);
  assert.equal(trick2Over.currentTrick.points, 28);

  // During Trick 6 trick-over (final trick visible, before hand-over modal): scores stay [0,0,0,0,0]
  const trick6Over = buildOnlineDisplayGameState(
    handOverState,
    {
      ...baseFrame,
      phase: 'trick-over',
      trickNumber: 6,
      plays: [{ seat: 0, card: getCard('A-hearts') }],
      winnerSeat: 0,
      trickPoints: 15,
    },
    0,
  );
  assert.deepEqual(trick6Over.scores, [0, 0, 0, 0, 0]);
  assert.deepEqual(trick6Over.trickPoints, [60, 22, 28, 0, 0]);
  assert.deepEqual(trick6Over.trickCounts, [4, 1, 1, 0, 0]);

  // Invalid / out-of-range winnerSeat values do not crash or mutate trick arrays
  const invalidWinnerState = {
    ...handOverState,
    completedTricks: [
      { number: 1, leadSeat: 0, leadEffectiveSuit: 'clubs' as const, plays: [], winnerSeat: null, points: 10 },
      { number: 2, leadSeat: 0, leadEffectiveSuit: 'clubs' as const, plays: [], winnerSeat: -1, points: 10 },
      { number: 3, leadSeat: 0, leadEffectiveSuit: 'clubs' as const, plays: [], winnerSeat: 5, points: 10 },
    ],
  };
  for (const badWinner of [null, -1, 5]) {
    const view = buildOnlineDisplayGameState(
      invalidWinnerState,
      { ...baseFrame, phase: 'trick-over', trickNumber: 4, winnerSeat: badWinner, trickPoints: 12 },
      0,
    );
    assert.deepEqual(view.trickPoints, [0, 0, 0, 0, 0]);
    assert.deepEqual(view.trickCounts, [0, 0, 0, 0, 0]);
  }
  // Exact boundary seats 0 and seatCount - 1 (4) are credited properly
  const boundaryWinnerView = buildOnlineDisplayGameState(
    {
      ...handOverState,
      completedTricks: [
        { number: 1, leadSeat: 0, leadEffectiveSuit: 'clubs' as const, plays: [], winnerSeat: 0, points: 11 },
      ],
    },
    { ...baseFrame, phase: 'trick-over', trickNumber: 2, winnerSeat: 4, trickPoints: 13 },
    0,
  );
  assert.deepEqual(boundaryWinnerView.trickPoints, [11, 0, 0, 0, 13]);
  assert.deepEqual(boundaryWinnerView.trickCounts, [1, 0, 0, 0, 1]);

  // currentTrick.leadSeat fallback chain when plays is empty:
  // 1) matched completedTrick (distinct leadSeat !== previous trick winnerSeat)
  const distinctLeadState = {
    ...handOverState,
    completedTricks: [
      { number: 1, leadSeat: 0, leadEffectiveSuit: 'clubs' as const, plays: [], winnerSeat: 0, points: 20 },
      { number: 2, leadSeat: 0, leadEffectiveSuit: 'spades' as const, plays: [], winnerSeat: 2, points: 28 },
      { number: 3, leadSeat: 1, leadEffectiveSuit: 'hearts' as const, plays: [], winnerSeat: 1, points: 22 },
    ],
  };
  assert.equal(
    buildOnlineDisplayGameState(distinctLeadState, { ...baseFrame, trickNumber: 3, plays: [] }, 0)
      .currentTrick.leadSeat,
    1,
  );
  // 2) matched state.currentTrick (when not in completedTricks)
  const unmatchedCurrentState = {
    ...handOverState,
    completedTricks: [
      { number: 1, leadSeat: 0, leadEffectiveSuit: 'clubs' as const, plays: [], winnerSeat: 3, points: 10 },
    ],
    currentTrick: {
      number: 2,
      leadSeat: 4,
      leadEffectiveSuit: 'clubs' as const,
      plays: [],
      winnerSeat: null,
      points: 0,
    },
  };
  assert.equal(
    buildOnlineDisplayGameState(unmatchedCurrentState, { ...baseFrame, trickNumber: 2, plays: [] }, 0)
      .currentTrick.leadSeat,
    4,
  );
  // 3) previous completed trick's winnerSeat when neither matched
  assert.equal(
    buildOnlineDisplayGameState(unmatchedCurrentState, { ...baseFrame, trickNumber: 5, plays: [] }, 0)
      .currentTrick.leadSeat,
    3,
  );
  // 4) (dealerSeat + 1) % playerCount when no completedTricks or previous winnerSeat is null
  assert.equal(
    buildOnlineDisplayGameState(
      { ...unmatchedCurrentState, dealerSeat: 2, completedTricks: [] },
      { ...baseFrame, trickNumber: 5, plays: [] },
      0,
    ).currentTrick.leadSeat,
    3,
  );
  assert.equal(
    buildOnlineDisplayGameState(
      {
        ...unmatchedCurrentState,
        dealerSeat: 2,
        completedTricks: [
          { number: 1, leadSeat: 0, leadEffectiveSuit: 'clubs' as const, plays: [], winnerSeat: null, points: 10 },
        ],
      },
      { ...baseFrame, trickNumber: 5, plays: [] },
      0,
    ).currentTrick.leadSeat,
    3,
  );

  // Doubler stakes regex handles multi-digit multipliers and ignores non-exact matches
  const multiDigitDoublerView = buildOnlineDisplayGameState(
    {
      ...handOverState,
      doublerMultiplier: 1,
      lastHandResult: {
        ...handOverResult,
        reasons: ['Note: Doubler stakes (8x) ignored', 'Doubler stakes (16x) note', 'Doubler stakes (16x)'],
      },
    },
    baseFrame,
    0,
  );
  assert.equal(multiDigitDoublerView.doublerMultiplier, 16);
  const nonExactDoublerView = buildOnlineDisplayGameState(
    {
      ...handOverState,
      doublerMultiplier: 1,
      lastHandResult: {
        ...handOverResult,
        reasons: ['Note: Doubler stakes (8x)', 'Doubler stakes (4x) extra'],
      },
    },
    baseFrame,
    0,
  );
  assert.equal(nonExactDoublerView.doublerMultiplier, 1);

  // Doubler redeal rollback: 2x -> 1x, 4x -> 2x, 1x -> 1x
  for (const [afterMult, expectedBefore] of [
    [2, 1],
    [4, 2],
    [1, 1],
  ] as const) {
    const redealState = {
      ...handOverState,
      doublerMultiplier: afterMult,
      scores: [4, -1, -1, -1, -1],
      lastHandResult: {
        ...handOverResult,
        isDoublerRedeal: true,
        reasons: ['All passed — Doubler redeal'],
        seatDeltas: [0, 0, 0, 0, 0],
      },
    };
    const view = buildOnlineDisplayGameState(
      redealState,
      { ...baseFrame, phase: 'picking', trickNumber: 1, plays: [] },
      0,
    );
    assert.equal(view.doublerMultiplier, expectedBefore);
    assert.deepEqual(view.scores, [4, -1, -1, -1, -1]);
  }

  // Normal hand-over without Doubler stakes reason preserves doublerMultiplier
  const noDoublerReasonView = buildOnlineDisplayGameState(
    {
      ...handOverState,
      doublerMultiplier: 1,
      lastHandResult: { ...handOverResult, reasons: ['Picker won'] },
    },
    baseFrame,
    0,
  );
  assert.equal(noDoublerReasonView.doublerMultiplier, 1);

  // blindCount, buried, buriedCount, and trickPoints/counts across pre-play phases
  for (const prePhase of ['picking', 'calling', 'cracking'] as const) {
    const view = buildOnlineDisplayGameState(
      handOverState,
      { ...baseFrame, phase: prePhase, trickNumber: 1, plays: [] },
      0,
    );
    assert.deepEqual(view.trickPoints, [0, 0, 0, 0, 0]);
    assert.deepEqual(view.trickCounts, [0, 0, 0, 0, 0]);
    if (prePhase === 'picking') {
      assert.equal(view.blindCount, 2);
      assert.deepEqual(view.buried, []);
      assert.equal(view.buriedCount, 0);
    } else {
      assert.equal(view.blindCount, 0);
      assert.equal(view.buried.length, 2);
      assert.equal(view.buriedCount, 2);
    }
  }
  const buryBeforeDone = buildOnlineDisplayGameState(
    handOverState,
    { ...baseFrame, phase: 'burying', trickNumber: 1, plays: [], sound: 'select' },
    0,
  );
  assert.equal(buryBeforeDone.blindCount, 0);
  assert.deepEqual(buryBeforeDone.buried, []);
  assert.equal(buryBeforeDone.buriedCount, 0);

  const buryDone = buildOnlineDisplayGameState(
    handOverState,
    { ...baseFrame, phase: 'burying', trickNumber: 1, plays: [], sound: 'bury' },
    0,
  );
  assert.equal(buryDone.blindCount, 0);
  assert.equal(buryDone.buried.length, 2);
  assert.equal(buryDone.buriedCount, 2);

  // Leaster keeps blindCount = 2 and buriedCount = 0 after picking
  const leasterState = { ...handOverState, isLeaster: true, buried: [], buriedCount: 0, blindCount: 2 };
  const leasterView = buildOnlineDisplayGameState(leasterState, baseFrame, 0);
  assert.equal(leasterView.blindCount, 2);
  assert.equal(leasterView.buriedCount, 0);
  assert.deepEqual(leasterView.buried, []);
});

test('validateClientGameAction and sanitizeOnlineGameState handle blitz and misdeal fields', () => {
  const validHigh = validateClientGameAction({ type: 'pick', pick: true, blitz: 'high-queens' });
  assert.equal(validHigh.ok, true);
  if (validHigh.ok) {
    assert.deepEqual(validHigh.action, { type: 'pick', pick: true, blitz: 'high-queens' });
  }

  const validLow = validateClientGameAction({ type: 'pick', pick: true, blitz: 'low-queens' });
  assert.equal(validLow.ok, true);

  const passWithBlitz = validateClientGameAction({ type: 'pick', pick: false, blitz: 'high-queens' });
  assert.equal(passWithBlitz.ok, false);
  if (!passWithBlitz.ok) assert.ok(/pass/i.test(passWithBlitz.error));

  const bogusBlitz = validateClientGameAction({ type: 'pick', pick: true, blitz: 'bogus' });
  assert.equal(bogusBlitz.ok, false);
  if (!bogusBlitz.ok) assert.ok(/invalid blitz/i.test(bogusBlitz.error));

  const players = createDefaultPlayers(5, 'hard');
  const rawState = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, blitzRule: 'both-queens', allowNoAceNoFaceNoTrump: true },
    dealerSeat: 4,
    customDeal: {
      hands: [
        (['Q-clubs', 'Q-spades', 'A-diamonds', '10-diamonds', '9-clubs', '7-hearts'] as CardId[]).map(getCard),
        (['Q-hearts', 'Q-diamonds', 'J-clubs', 'J-spades', '9-spades', '8-hearts'] as CardId[]).map(getCard),
        (['J-hearts', 'J-diamonds', 'K-diamonds', '9-diamonds', '8-diamonds', '7-diamonds'] as CardId[]).map(getCard),
        (['A-clubs', '10-clubs', 'K-clubs', '8-clubs', '7-clubs', 'A-spades'] as CardId[]).map(getCard),
        (['10-spades', 'K-spades', '8-spades', '7-spades', 'A-hearts', '10-hearts'] as CardId[]).map(getCard),
      ],
      blind: (['K-hearts', '9-hearts'] as CardId[]).map(getCard),
    },
  });
  const blitzed = applyPickDecision(rawState, 0, true, 'high-queens');
  const sanitized = sanitizeOnlineGameState(blitzed, 2);
  assert.equal(sanitized.rules.blitzRule, 'both-queens');
  assert.equal(sanitized.rules.allowNoAceNoFaceNoTrump, true);
  assert.equal(sanitized.blitzedBySeat, 0);
  assert.equal(sanitized.blitzType, 'high-queens');
  assert.deepEqual(sanitized.blitzCards, ['Q-clubs', 'Q-spades']);

  const misdealState = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allowNoAceNoFaceNoTrump: true },
    dealerSeat: 4,
    customDeal: {
      hands: [
        (['Q-clubs', 'Q-spades', 'Q-hearts', 'Q-diamonds', 'J-clubs', 'J-spades'] as CardId[]).map(getCard),
        (['7-clubs', '8-clubs', '9-clubs', '10-clubs', '7-spades', '8-hearts'] as CardId[]).map(getCard),
        (['J-hearts', 'J-diamonds', 'A-diamonds', '10-diamonds', 'K-diamonds', '9-diamonds'] as CardId[]).map(getCard),
        (['8-diamonds', '7-diamonds', 'A-clubs', 'K-clubs', 'A-spades', '10-spades'] as CardId[]).map(getCard),
        (['K-spades', '9-spades', '8-spades', 'A-hearts', '10-hearts', 'K-hearts'] as CardId[]).map(getCard),
      ],
      blind: (['9-hearts', '7-hearts'] as CardId[]).map(getCard),
    },
  });
  const sanitizedMisdeal = sanitizeOnlineGameState(misdealState, 0);
  assert.equal(sanitizedMisdeal.lastHandResult?.isMisdealRedeal, true);
  assert.equal(sanitizedMisdeal.lastHandResult?.misdealBySeat, 1);
});

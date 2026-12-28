import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultPlayers } from '../ai';
import { getCard } from '../cards';
import {
  applyBury,
  applyCallDecision,
  applyPickDecision,
  applyPlayCard,
  DEFAULT_HOUSE_RULES,
  getCallableOptions,
  startNewHand,
} from '../rules';
import {
  canMarkSeatAsSuspect,
  canUsePartnerSuspects,
  getSeatRoleIndicator,
  togglePartnerSuspect,
} from '../tableRoles';
import { CardId, GameState } from '../types';

function makeCalledAcePlayingState(opts?: {
  pickerSeat?: number;
  partnerRule?: 'called-ace' | 'jack-of-diamonds';
  goingAlone?: boolean;
}) {
  const players = createDefaultPlayers(5, 'medium');
  const pickerSeat = opts?.pickerSeat ?? 0;
  const partnerRule = opts?.partnerRule ?? 'called-ace';

  // Deterministic deal where seat 2 holds A-hearts and J-diamonds
  const hands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'J-clubs', 'A-diamonds', '7-hearts', '8-clubs'],
    ['Q-hearts', 'J-spades', '10-clubs', 'K-clubs', '9-clubs', '7-clubs'],
    ['Q-diamonds', 'J-diamonds', 'A-hearts', '10-hearts', 'K-hearts', '9-hearts'],
    ['J-hearts', '10-diamonds', 'K-diamonds', 'A-spades', '10-spades', 'K-spades'],
    ['9-diamonds', '8-diamonds', '9-spades', '8-spades', '7-spades', '8-hearts'],
  ];
  const blind: CardId[] = ['7-diamonds', 'A-clubs'];

  let state = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, partnerRule },
    dealerSeat: 4,
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: blind.map(getCard),
    },
  });

  for (let i = 0; i < pickerSeat; i++) {
    state = applyPickDecision(state, state.turnSeat, false);
  }
  state = applyPickDecision(state, pickerSeat, true);
  state = applyBury(state, pickerSeat, ['7-diamonds', 'A-clubs']);

  if (state.phase === 'calling') {
    const options = getCallableOptions(state.hands[pickerSeat], state.rules, state.buried);
    if (opts?.goingAlone) {
      const alone = options.find((o) => o.type === 'alone')!;
      state = applyCallDecision(state, pickerSeat, alone);
    } else {
      const callOpt = options.find((o) => o.type === 'call') ?? options[0];
      state = applyCallDecision(state, pickerSeat, callOpt);
    }
  }

  return state;
}

test('getSeatRoleIndicator resolves picker during partner and going-alone play, and null in picking/leaster', () => {
  const players = createDefaultPlayers(5, 'medium');
  const pickingState = startNewHand({
    players,
    rules: DEFAULT_HOUSE_RULES,
    dealerSeat: 4,
  });

  assert.equal(getSeatRoleIndicator(pickingState, 0, 0), null);
  assert.equal(getSeatRoleIndicator(pickingState, 0, 1), null);
  assert.equal(canUsePartnerSuspects(pickingState, 0), false);

  // All pass -> Leaster
  let leasterState = pickingState;
  for (let i = 0; i < 5; i++) {
    leasterState = applyPickDecision(leasterState, leasterState.turnSeat, false);
  }
  assert.equal(leasterState.isLeaster, true);
  assert.equal(getSeatRoleIndicator(leasterState, 0, 0), null);
  assert.equal(canUsePartnerSuspects(leasterState, 0), false);

  // 5-player partner hand
  const partnerHand = makeCalledAcePlayingState({ pickerSeat: 0, goingAlone: false });
  assert.equal(getSeatRoleIndicator(partnerHand, 0, 0), 'picker');
  assert.equal(getSeatRoleIndicator(partnerHand, 1, 0), 'picker');

  // 5-player going alone
  const aloneHand = makeCalledAcePlayingState({ pickerSeat: 0, goingAlone: true });
  assert.equal(getSeatRoleIndicator(aloneHand, 1, 0), 'picker');
  assert.equal(getSeatRoleIndicator(aloneHand, 1, 2), null);
  assert.equal(canUsePartnerSuspects(aloneHand, 1), false);

  // 3-player mode
  const players3 = createDefaultPlayers(3, 'medium');
  let state3 = startNewHand({
    players: players3,
    rules: { ...DEFAULT_HOUSE_RULES, playerCount: 3 },
    dealerSeat: 2,
  });
  state3 = applyPickDecision(state3, 0, true);
  state3 = applyBury(state3, 0, [state3.hands[0][0].id, state3.hands[0][1].id]);
  assert.equal(getSeatRoleIndicator(state3, 1, 0), 'picker');
  assert.equal(getSeatRoleIndicator(state3, 1, 2), null);
  assert.equal(canUsePartnerSuspects(state3, 1), false);
});

test('partner indicator protects secret partner identity before reveal and shows after reveal', () => {
  const state = makeCalledAcePlayingState({ pickerSeat: 0, partnerRule: 'called-ace' });
  const partnerSeat = state.partnerSeat!;
  assert.equal(partnerSeat, 2);
  assert.equal(state.partnerRevealed, false);

  // Non-partner viewers (picker seat 0 and defender seat 1) cannot see the secret partner before reveal
  assert.equal(getSeatRoleIndicator(state, 0, partnerSeat), null);
  assert.equal(getSeatRoleIndicator(state, 1, partnerSeat), null);

  // The secret partner knows they are the partner
  assert.equal(getSeatRoleIndicator(state, partnerSeat, partnerSeat), 'partner');

  // Reveal the partner by leading/playing the called card or revealing state
  const revealedState = { ...state, partnerRevealed: true };
  assert.equal(getSeatRoleIndicator(revealedState, 0, partnerSeat), 'partner');
  assert.equal(getSeatRoleIndicator(revealedState, 1, partnerSeat), 'partner');
  assert.equal(canUsePartnerSuspects(revealedState, 0), false);
  assert.equal(canUsePartnerSuspects(revealedState, 1), false);

  // Hand-over also shows partner to everyone
  const handOverState = { ...state, phase: 'hand-over' as const };
  assert.equal(getSeatRoleIndicator(handOverState, 1, partnerSeat), 'partner');
});

test('partner suspect marking works in Called Ace and J♦ modes and enforces constraints', () => {
  const calledAceState = makeCalledAcePlayingState({ pickerSeat: 0, partnerRule: 'called-ace' });
  const partnerSeat = calledAceState.partnerSeat!; // seat 2

  // Picker (seat 0) and other defender (seat 1) can mark suspects
  assert.equal(canUsePartnerSuspects(calledAceState, 0), true);
  assert.equal(canUsePartnerSuspects(calledAceState, 1), true);

  // Secret partner (seat 2) already knows, so suspect marking is disabled for them
  assert.equal(canUsePartnerSuspects(calledAceState, partnerSeat), false);
  assert.equal(canMarkSeatAsSuspect(calledAceState, partnerSeat, 1), false);

  // Cannot mark self or picker
  assert.equal(canMarkSeatAsSuspect(calledAceState, 1, 1), false);
  assert.equal(canMarkSeatAsSuspect(calledAceState, 1, 0), false);
  assert.equal(canMarkSeatAsSuspect(calledAceState, 0, 0), false);

  // Can mark eligible opponents (including multiple suspects)
  assert.equal(canMarkSeatAsSuspect(calledAceState, 0, 2), true);
  assert.equal(canMarkSeatAsSuspect(calledAceState, 0, 3), true);

  let suspects = togglePartnerSuspect([], calledAceState, 0, 2);
  assert.deepEqual(suspects, [2]);
  suspects = togglePartnerSuspect(suspects, calledAceState, 0, 3);
  assert.deepEqual(suspects, [2, 3]);

  // Invalid target is ignored
  const unchanged = togglePartnerSuspect(suspects, calledAceState, 0, 0);
  assert.deepEqual(unchanged, [2, 3]);

  // Before reveal, marked seats resolve to 'suspect'
  assert.equal(getSeatRoleIndicator(calledAceState, 0, 2, suspects), 'suspect');
  assert.equal(getSeatRoleIndicator(calledAceState, 0, 3, suspects), 'suspect');
  assert.equal(getSeatRoleIndicator(calledAceState, 0, 4, suspects), null);

  // Toggling off removes suspect mark
  suspects = togglePartnerSuspect(suspects, calledAceState, 0, 2);
  assert.deepEqual(suspects, [3]);
  assert.equal(getSeatRoleIndicator(calledAceState, 0, 2, suspects), null);

  // Once partner is revealed, true partner shows 'partner' and false suspects clear to null
  const afterReveal = { ...calledAceState, partnerRevealed: true };
  assert.equal(getSeatRoleIndicator(afterReveal, 0, 2, [2, 3]), 'partner');
  assert.equal(getSeatRoleIndicator(afterReveal, 0, 3, [2, 3]), null);

  // Jack of Diamonds mode also supports partner suspect marking before reveal
  const jdState = makeCalledAcePlayingState({ pickerSeat: 0, partnerRule: 'jack-of-diamonds' });
  assert.equal(jdState.partnerSeat, 2);
  assert.equal(jdState.partnerRevealed, false);
  assert.equal(canUsePartnerSuspects(jdState, 0), true);
  assert.equal(canMarkSeatAsSuspect(jdState, 0, 2), true);
  assert.equal(getSeatRoleIndicator(jdState, 0, 2, [2]), 'suspect');

  // Playing the called Ace in trick play reveals partner and transitions indicator from suspect -> partner
  let playState = applyPlayCard(calledAceState, 0, '7-hearts');
  playState = applyPlayCard(playState, 1, 'Q-hearts');
  assert.equal(getSeatRoleIndicator(playState, 0, 2, [2]), 'suspect');
  playState = applyPlayCard(playState, 2, 'A-hearts');
  assert.equal(playState.partnerRevealed, true);
  assert.equal(getSeatRoleIndicator(playState, 0, 2, [2]), 'partner');
  assert.equal(canUsePartnerSuspects(playState, 0), false);
});

test('canUsePartnerSuspects stays open for defenders during silent J♦ solo before reveal', () => {
  const silentJDSolo: GameState = {
    ...makeCalledAcePlayingState({ pickerSeat: 0, partnerRule: 'jack-of-diamonds' }),
    goingAlone: true,
    partnerSeat: null,
    partnerRevealed: false,
    calledCard: null,
    calledPartnerCardId: 'J-diamonds',
  };
  assert.equal(canUsePartnerSuspects(silentJDSolo, 0), false); // Picker knows they are alone
  assert.equal(canUsePartnerSuspects(silentJDSolo, 1), true); // Defender does not know yet
  assert.equal(canMarkSeatAsSuspect(silentJDSolo, 1, 2), true);
  assert.equal(canMarkSeatAsSuspect(silentJDSolo, 1, 0), false); // Cannot mark picker

  const revealed = { ...silentJDSolo, partnerRevealed: true };
  assert.equal(canUsePartnerSuspects(revealed, 1), false);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultPlayers } from '../ai';
import { LocalMatchTransport } from '../matchController';
import { applyBury, applyPickDecision, DEFAULT_HOUSE_RULES, startNewHand } from '../rules';
import { getCard } from '../cards';
import type { CardId } from '../types';

test('LocalMatchTransport restore constructor clamps viewerSeat and preserves state', () => {
  const players = createDefaultPlayers(5, 'hard');
  const rules = { ...DEFAULT_HOUSE_RULES, playerCount: 5 as const };
  const initialState = startNewHand({ players, rules, dealerSeat: 4 });

  const valid = new LocalMatchTransport(
    { mode: 'solo-bots', players, rules, localSeats: [0] },
    undefined,
    { state: initialState, viewerSeat: 2 },
  );
  assert.equal(valid.getViewerSeat(), 2);
  assert.equal(valid.getState(), initialState);

  const outOfBounds = new LocalMatchTransport(
    { mode: 'solo-bots', players, rules, localSeats: [1] },
    undefined,
    { state: initialState, viewerSeat: 99 },
  );
  assert.equal(outOfBounds.getViewerSeat(), 1);

  const negative = new LocalMatchTransport(
    { mode: 'solo-bots', players, rules, localSeats: [] },
    undefined,
    { state: initialState, viewerSeat: -1 },
  );
  assert.equal(negative.getViewerSeat(), 0);
});

test('LocalMatchTransport syncConfig skips unchanged, emits changes, and ignores structural playerCount mismatch', () => {
  const players = createDefaultPlayers(5, 'hard');
  const rules = { ...DEFAULT_HOUSE_RULES, playerCount: 5 as const };
  const transport = new LocalMatchTransport(
    { mode: 'solo-bots', players, rules, localSeats: [0] },
    4,
  );

  let emissions = 0;
  const unsubscribe = transport.subscribe(() => {
    emissions += 1;
  });

  // Unchanged config does not emit
  transport.syncConfig(
    players.map((p) => ({ ...p, personality: { ...p.personality } })),
    { ...rules },
  );
  assert.equal(emissions, 0);

  // Changed name emits and updates state
  const renamed = players.map((p, i) => (i === 0 ? { ...p, name: 'Updated' } : p));
  transport.syncConfig(renamed, rules);
  assert.equal(emissions, 1);
  assert.equal(transport.getState().players[0].name, 'Updated');

  // Changed rule emits and updates state
  const updatedRules = { ...rules, schneiderBonus: !rules.schneiderBonus };
  transport.syncConfig(renamed, updatedRules);
  assert.equal(emissions, 2);
  assert.equal(transport.getState().rules.schneiderBonus, updatedRules.schneiderBonus);

  // Structural mismatch (3P while hand has 5 seats) refuses mid-hand mutation
  const players3 = createDefaultPlayers(3, 'hard');
  const rules3 = { ...DEFAULT_HOUSE_RULES, playerCount: 3 as const };
  transport.syncConfig(players3, rules3);
  assert.equal(emissions, 2);
  assert.equal(transport.getState().rules.playerCount, 5);
  assert.equal(transport.getState().hands.length, 5);

  unsubscribe();
  transport.resetMatch(2);
  assert.equal(emissions, 2);
  assert.equal(transport.getState().dealerSeat, 2);

  // Random dealer reset + dispose clears all listeners
  let postResetEmissions = 0;
  transport.subscribe(() => {
    postResetEmissions += 1;
  });
  transport.dispose();
  transport.resetMatch();
  assert.equal(postResetEmissions, 0);
});

test('LocalMatchTransport skipOfflinePartnerCrackIfNeeded auto-declines crack for human partner', () => {
  const players = createDefaultPlayers(5, 'hard');
  const rules = {
    ...DEFAULT_HOUSE_RULES,
    playerCount: 5 as const,
    partnerRule: 'called-ace' as const,
    allowCracking: true,
  };
  const hands: CardId[][] = [
    ['Q-clubs', 'Q-spades', 'Q-hearts', 'J-clubs', 'J-spades', 'A-hearts'],
    ['A-clubs', '9-clubs', '10-clubs', 'K-clubs', '8-clubs', '7-clubs'],
    ['A-spades', 'K-spades', '9-spades', '8-spades', '7-spades', '10-spades'],
    ['Q-diamonds', 'J-hearts', 'J-diamonds', '9-hearts', '8-hearts', '7-hearts'],
    ['K-hearts', '10-hearts', '10-diamonds', 'K-diamonds', '9-diamonds', '8-diamonds'],
  ];
  let state = startNewHand({
    players,
    rules,
    dealerSeat: 4,
    customDeal: {
      hands: hands.map((h) => h.map(getCard)),
      blind: (['7-diamonds', 'A-diamonds'] as CardId[]).map(getCard),
    },
  });
  // Seat 0 is human (viewerSeat=0); seat 1 picks and calls A♥ (held by seat 0).
  state = applyPickDecision(state, 0, false);
  state = applyPickDecision(state, 1, true);
  state = applyBury(state, 1, ['7-diamonds', '8-clubs']);
  // Advance cracking turn directly to seat 0 (the secret partner)
  const partnerTurnState = {
    ...state,
    phase: 'cracking' as const,
    turnSeat: 0,
    pickerSeat: 1,
    partnerSeat: 0,
    goingAlone: false,
    calledPartnerCardId: 'A-hearts' as const,
    crackedBySeat: null,
    recracked: false,
  };

  const transport = new LocalMatchTransport(
    { mode: 'solo-bots', players, rules, localSeats: [0] },
    undefined,
    { state: partnerTurnState, viewerSeat: 0 },
  );
  // Secret partner (viewerSeat=0) should have crack auto-declined so cracking does not wait on seat 0
  assert.ok(
    transport.getState().phase !== 'cracking' || transport.getState().turnSeat !== 0,
  );
});

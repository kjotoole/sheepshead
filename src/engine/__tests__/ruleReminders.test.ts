import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultPlayers } from '../ai';
import {
  getRuleReminderContent,
  makeHandReminderKey,
  resolveActiveRuleReminder,
  RULE_REMINDER_IDS,
  RuleReminderId,
  sanitizeRuleReminderIds,
} from '../ruleReminders';
import {
  applyPickDecision,
  DEFAULT_HOUSE_RULES,
  startNewHand,
} from '../rules';
import { getCard } from '../cards';
import { validatePersistedSettings } from '../settingsValidation';
import { CardId, GameState } from '../types';

function makeBaseState(overrides: Partial<GameState> = {}): GameState {
  const players = createDefaultPlayers(5, 'medium');
  const base = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES },
    handNumber: 1,
    dealerSeat: 0,
  });
  return {
    ...base,
    ...overrides,
  };
}

test('resolveActiveRuleReminder triggers doubler at picking start only when multiplier > 1 and no passes yet', () => {
  const state = makeBaseState({ doublerMultiplier: 2, phase: 'picking', passedSeats: [] });
  assert.equal(
    resolveActiveRuleReminder({
      state,
      viewerSeat: 0,
      disabledReminders: new Set(),
      dismissedForHand: new Set(),
    }),
    'doubler',
  );
  // Not after someone passed
  assert.equal(
    resolveActiveRuleReminder({
      state: { ...state, passedSeats: [1] },
      viewerSeat: 0,
      disabledReminders: new Set(),
      dismissedForHand: new Set(),
    }),
    null,
  );
  // Disabled suppresses it
  assert.equal(
    resolveActiveRuleReminder({
      state,
      viewerSeat: 0,
      disabledReminders: new Set<RuleReminderId>(['doubler']),
      dismissedForHand: new Set(),
    }),
    null,
  );
  // Content reflects exact multiplier
  const content = getRuleReminderContent('doubler', { ...state, doublerMultiplier: 4 });
  assert.ok(/4× DOUBLER/.test(content.kicker));
  assert.ok(/4×/.test(content.title));
});

test('resolveActiveRuleReminder handles leaster and respects hand dismissal and play progress', () => {
  const players = createDefaultPlayers(5, 'medium');
  let leaster = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allPassRule: 'leasters' },
    handNumber: 4,
    dealerSeat: 0,
  });
  for (let i = 0; i < 5; i++) {
    leaster = applyPickDecision(leaster, leaster.turnSeat, false);
  }
  assert.equal(leaster.isLeaster, true);
  assert.equal(
    resolveActiveRuleReminder({
      state: leaster,
      viewerSeat: 0,
      disabledReminders: new Set(),
      dismissedForHand: new Set(),
    }),
    'leaster',
  );
  assert.equal(
    resolveActiveRuleReminder({
      state: leaster,
      viewerSeat: 0,
      disabledReminders: new Set(),
      dismissedForHand: new Set([makeHandReminderKey(4, 'leaster')]),
    }),
    null,
  );
  // Mid-hand resumed Leaster (1 card played) does NOT pop up
  const midPlay: GameState = {
    ...leaster,
    currentTrick: {
      ...leaster.currentTrick,
      plays: [{ seat: leaster.turnSeat, card: leaster.hands[leaster.turnSeat][0] }],
    },
  };
  assert.equal(
    resolveActiveRuleReminder({
      state: midPlay,
      viewerSeat: 0,
      disabledReminders: new Set(),
      dismissedForHand: new Set(),
    }),
    null,
  );
  // Plural blind cards use "go"; singular blind card uses "goes"
  const pluralContent = getRuleReminderContent('leaster', leaster);
  assert.ok(pluralContent.rules.some((r) => r.text.includes('2 cards go to the winner')));
  const singularContent = getRuleReminderContent('leaster', {
    ...leaster,
    blind: leaster.blind.slice(0, 1),
  });
  assert.ok(singularContent.rules.some((r) => r.text.includes('1 card goes to the winner')));
});

test('resolveActiveRuleReminder handles crack and recrack in both decision and playing phases', () => {
  // Human Defender decision to Crack
  const crackDecision = makeBaseState({
    phase: 'cracking',
    pickerSeat: 2,
    turnSeat: 0,
    crackedBySeat: null,
  });
  assert.equal(
    resolveActiveRuleReminder({
      state: crackDecision,
      viewerSeat: 0,
      disabledReminders: new Set(),
      dismissedForHand: new Set(),
    }),
    'crack',
  );
  const crackDecisionContent = getRuleReminderContent('crack', crackDecision);
  assert.ok(/Cracking Rules/.test(crackDecisionContent.title));

  // Defender who already passed does NOT get the crack reminder
  const passedDefenderCrack: GameState = {
    ...crackDecision,
    passedSeats: [0],
  };
  assert.equal(
    resolveActiveRuleReminder({
      state: passedDefenderCrack,
      viewerSeat: 0,
      disabledReminders: new Set(),
      dismissedForHand: new Set(),
    }),
    null,
  );

  // Human Picker decision to Recrack after a bot cracked
  const recrackDecision = makeBaseState({
    phase: 'cracking',
    pickerSeat: 0,
    turnSeat: 0,
    crackedBySeat: 2,
  });
  assert.equal(
    resolveActiveRuleReminder({
      state: recrackDecision,
      viewerSeat: 0,
      disabledReminders: new Set(),
      dismissedForHand: new Set(),
    }),
    'recrack',
  );
  const recrackDecisionContent = getRuleReminderContent('recrack', recrackDecision);
  assert.ok(/Recrack\?/.test(recrackDecisionContent.title));

  // In-play cracked (accepted, no recrack)
  const crackedPlay = makeBaseState({
    phase: 'playing',
    pickerSeat: 2,
    crackedBySeat: 1,
    recracked: false,
  });
  assert.equal(
    resolveActiveRuleReminder({
      state: crackedPlay,
      viewerSeat: 0,
      disabledReminders: new Set(),
      dismissedForHand: new Set(),
    }),
    'crack',
  );
  assert.ok(/2×/.test(getRuleReminderContent('crack', crackedPlay).title));

  // In-play recracked takes priority over crack and going-alone
  const recrackedPlay = makeBaseState({
    phase: 'playing',
    pickerSeat: 2,
    crackedBySeat: 1,
    recracked: true,
    goingAlone: true,
    doublerMultiplier: 2,
  });
  assert.equal(
    resolveActiveRuleReminder({
      state: recrackedPlay,
      viewerSeat: 0,
      disabledReminders: new Set(),
      dismissedForHand: new Set(),
    }),
    'recrack',
  );
  const recrackedContent = getRuleReminderContent('recrack', recrackedPlay);
  assert.ok(/8×/.test(recrackedContent.title)); // 4x * 2x doubler
});

test('resolveActiveRuleReminder handles going-alone (and silent J♦ solo) and call-ten in 5P mode', () => {
  const soloState = makeBaseState({
    phase: 'playing',
    pickerSeat: 1,
    goingAlone: true,
  });
  assert.equal(
    resolveActiveRuleReminder({
      state: soloState,
      viewerSeat: 0,
      disabledReminders: new Set(),
      dismissedForHand: new Set(),
    }),
    'going-alone',
  );
  assert.ok(/1 VS\. 4/.test(getRuleReminderContent('going-alone', soloState).kicker));

  // 3P mode never triggers 5P going-alone reminder
  const threePlayer = makeBaseState({
    rules: { ...DEFAULT_HOUSE_RULES, playerCount: 3 },
    phase: 'playing',
    pickerSeat: 1,
    goingAlone: true,
  });
  assert.equal(
    resolveActiveRuleReminder({
      state: threePlayer,
      viewerSeat: 0,
      disabledReminders: new Set(),
      dismissedForHand: new Set(),
    }),
    null,
  );

  // Called 10 with name ending in 's' checks possessive grammar
  const playersWithS = createDefaultPlayers(5, 'medium').map((p, i) =>
    i === 1 ? { ...p, name: 'Lukas' } : p,
  );
  const callTenState = makeBaseState({
    players: playersWithS,
    phase: 'playing',
    pickerSeat: 1,
    goingAlone: false,
    calledCard: { suit: 'clubs', rank: '10', cardId: '10-clubs' },
    calledPartnerCardId: '10-clubs',
  });
  assert.equal(
    resolveActiveRuleReminder({
      state: callTenState,
      viewerSeat: 0,
      disabledReminders: new Set(),
      dismissedForHand: new Set(),
    }),
    'call-ten',
  );
  const callTenContent = getRuleReminderContent('call-ten', callTenState);
  assert.ok(/10♣/.test(callTenContent.intro));
  assert.ok(/Lukas' hidden partner/.test(callTenContent.rules[1].text));
  assert.ok(!/Lukas's/.test(callTenContent.rules[1].text));

  // Silent J♦ solo: Picker sees secret solo reminder; Defenders do NOT get spoiled
  const secretJDSolo = makeBaseState({
    rules: { ...DEFAULT_HOUSE_RULES, partnerRule: 'jack-of-diamonds' },
    phase: 'playing',
    pickerSeat: 0,
    goingAlone: true,
    partnerRevealed: false,
    calledCard: null,
    calledPartnerCardId: 'J-diamonds',
  });
  assert.equal(
    resolveActiveRuleReminder({
      state: secretJDSolo,
      viewerSeat: 0,
      disabledReminders: new Set(),
      dismissedForHand: new Set(),
    }),
    'going-alone',
  );
  assert.equal(
    resolveActiveRuleReminder({
      state: secretJDSolo,
      viewerSeat: 1,
      disabledReminders: new Set(),
      dismissedForHand: new Set(),
    }),
    null,
  );
  const secretContent = getRuleReminderContent('going-alone', secretJDSolo, 0);
  assert.ok(/Secretly Going Alone/.test(secretContent.title));
  assert.ok(/J♦/.test(secretContent.intro));
});

test('sanitizeRuleReminderIds and validatePersistedSettings migrate legacy showLeasterRules and sanitize IDs', () => {
  assert.deepEqual(
    sanitizeRuleReminderIds(['doubler', 'bogus', 42, 'doubler', 'crack']),
    ['doubler', 'crack'],
  );

  // Legacy showLeasterRules: false migrates cleanly into disabledRuleReminders
  const legacyOff = validatePersistedSettings({ showLeasterRules: false });
  assert.ok(legacyOff);
  assert.deepEqual(legacyOff.disabledRuleReminders, ['leaster']);

  // disabledRuleReminders filters invalid IDs and keeps valid entries
  const listOff = validatePersistedSettings({
    disabledRuleReminders: ['leaster', 'recrack', 'not-real'],
  });
  assert.ok(listOff);
  assert.deepEqual(listOff.disabledRuleReminders, ['leaster', 'recrack']);

  // All IDs in RULE_REMINDER_IDS are valid
  assert.deepEqual(sanitizeRuleReminderIds([...RULE_REMINDER_IDS]), [...RULE_REMINDER_IDS]);
});

test('resolveActiveRuleReminder triggers call-unknown at start of trick 1', () => {
  const unknownState = makeBaseState({
    phase: 'playing',
    pickerSeat: 0,
    goingAlone: false,
    calledCard: {
      suit: 'hearts',
      rank: 'A',
      cardId: 'A-hearts',
      isUnknown: true,
      underCardId: '7-diamonds',
    },
    calledPartnerCardId: 'A-hearts',
  });
  assert.equal(
    resolveActiveRuleReminder({
      state: unknownState,
      viewerSeat: 0,
      disabledReminders: new Set(),
      dismissedForHand: new Set(),
    }),
    'call-unknown',
  );
  const content = getRuleReminderContent('call-unknown', unknownState);
  assert.ok(/Unknown/.test(content.title));
  assert.ok(/7♦/.test(content.rules[0].text));
  assert.ok(!/7♦/.test(getRuleReminderContent('call-unknown', { ...unknownState, pickerSeat: 2 }).rules[0].text));
});

test('resolveActiveRuleReminder and getRuleReminderContent handle blitz during picking and playing', () => {
  const players = createDefaultPlayers(5, 'hard');
  const blitzState = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, blitzRule: 'both-queens' },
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

  assert.equal(
    resolveActiveRuleReminder({
      state: blitzState,
      viewerSeat: 0,
      disabledReminders: new Set(),
      dismissedForHand: new Set(),
    }),
    'blitz',
  );
  const pickContent = getRuleReminderContent('blitz', blitzState, 0);
  assert.ok(/Blitz/i.test(pickContent.title));
  assert.ok(/High Queens/.test(pickContent.intro));
  assert.ok(/Black Queens/.test(pickContent.intro));

  const playingBlitzed = makeBaseState({
    phase: 'playing',
    pickerSeat: 1,
    blitzedBySeat: 1,
    blitzType: 'low-queens',
    blitzCards: ['Q-hearts', 'Q-diamonds'],
    completedTricks: [],
  });
  assert.equal(
    resolveActiveRuleReminder({
      state: playingBlitzed,
      viewerSeat: 0,
      disabledReminders: new Set(),
      dismissedForHand: new Set(),
    }),
    'blitz',
  );
  const playContent = getRuleReminderContent('blitz', playingBlitzed, 0);
  assert.ok(/Low Queens/.test(playContent.intro));
  assert.ok(/Red Queens/.test(playContent.intro));
});

test('resolveActiveRuleReminder and getRuleReminderContent handle no-ace-no-face-no-trump misdeal', () => {
  const players = createDefaultPlayers(5, 'hard');
  const misdealState = startNewHand({
    players,
    rules: { ...DEFAULT_HOUSE_RULES, allowNoAceNoFaceNoTrump: true },
    dealerSeat: 4,
    doublerMultiplier: 2,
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

  assert.equal(
    resolveActiveRuleReminder({
      state: misdealState,
      viewerSeat: 0,
      disabledReminders: new Set(),
      dismissedForHand: new Set(),
    }),
    'no-ace-no-face-no-trump',
  );
  const content = getRuleReminderContent('no-ace-no-face-no-trump', misdealState, 0);
  assert.equal(content.title, 'No Ace, No Face, No Trump');
  assert.ok(/2× DOUBLER/i.test(content.kicker));
  assert.ok(/fail 7, 8, 9, or 10/.test(content.intro));
  assert.ok(/2× Doubler multiplier carries/.test(content.rules[2].text));
  assert.ok(RULE_REMINDER_IDS.includes('no-ace-no-face-no-trump'));
});

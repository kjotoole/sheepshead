import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultPlayers } from '../ai';
import {
  createSecureRng,
  MASTER_DECK,
  secureRandomInt,
  shuffleDeck,
} from '../cards';
import { LocalMatchTransport } from '../matchController';
import {
  ACTIVE_MATCH_SCHEMA_VERSION,
  ActiveMatchSnapshot,
  isValidActiveMatchSnapshot,
} from '../matchSession';
import { DEFAULT_HOUSE_RULES } from '../rules';
import {
  MAX_PLAYER_NAME_LENGTH,
  sanitizePlayerName,
  sanitizePlayerNameInput,
  validatePersistedSettings,
} from '../settingsValidation';

function makeValidSnapshot(): ActiveMatchSnapshot {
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
  return {
    version: ACTIVE_MATCH_SCHEMA_VERSION,
    matchId: 'match-security-test-1',
    mode: 'solo-bots',
    localSeats: [0],
    viewerSeat: 0,
    confirmedSeat: 0,
    state: transport.getState(),
    handReviewEntries: [],
    lastMoveReview: null,
    suspectsState: { handNumber: 1, byViewer: {} },
    ratingChange: null,
    savedAt: 1700000000000,
  };
}

test('sanitizePlayerName strips control chars, bidi overrides, collapses whitespace, and caps length', () => {
  assert.equal(sanitizePlayerName('  Alice\u202E\u0007   Smith  '), 'Alice Smith');
  assert.equal(sanitizePlayerName('\u200B\uFEFF   ', 'Fallback'), 'Fallback');
  assert.equal(sanitizePlayerName('ABCDEFGHIJKLMNOPQRSTUVWXYZ'), 'ABCDEFGHIJKLMNOP');
  assert.equal(sanitizePlayerName('ABCDEFGHIJKLMNOPQRSTUVWXYZ').length, MAX_PLAYER_NAME_LENGTH);
  assert.equal(sanitizePlayerName(12345, 'Default'), 'Default');
  // Input variant preserves in-progress spaces while stripping unsafe chars
  assert.equal(sanitizePlayerNameInput('Bob \u202E'), 'Bob ');
});

test('validatePersistedSettings rejects malformed root and hardens tampered fields', () => {
  assert.equal(validatePersistedSettings(null), null);
  assert.equal(validatePersistedSettings('bad'), null);
  assert.equal(validatePersistedSettings([]), null);

  const tampered = JSON.parse(
    `{
      "__proto__": {"polluted": true},
      "rules": {
        "playerCount": 999,
        "partnerRule": "invalid",
        "allPassRule": "invalid",
        "allowCracking": "yes"
      },
      "humanRating": 99999,
      "humanAvatarId": "xss-avatar",
      "deckStyle": "unknown-deck",
      "deckColorMode": "neon",
      "coachMode": "cheat",
      "animationSpeed": "instant-crash",
      "soundVolume": null,
      "completedLessons": ["deck-points", "deck-points", "hacked-lesson", 42]
    }`,
  );

  const validated = validatePersistedSettings(tampered);
  assert.ok(validated);
  assert.equal(validated.rules.playerCount, 5);
  assert.equal(validated.rules.partnerRule, 'called-ace');
  assert.equal(validated.rules.allPassRule, 'leasters');
  assert.equal(validated.rules.allowCracking, false);
  assert.equal(validated.humanRating, 2600);
  assert.equal(validated.humanAvatarId, 'human-classic');
  assert.equal(validated.deckStyle, 'classic');
  assert.equal(validated.deckColorMode, '4-color');
  assert.equal(validated.coachMode, 'coach');
  assert.equal(validated.animationSpeed, 'normal');
  assert.equal(validated.soundVolume, 80);
  assert.equal(validated.showTrumpBadges, true);
  assert.equal(validated.showPointBadges, true);
  assert.deepEqual(validated.disabledRuleReminders, []);
  assert.deepEqual(validated.completedLessons, ['basics-tricks-and-points']);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);

  const explicitOff = validatePersistedSettings({ showPointBadges: false, showLeasterRules: false });
  assert.ok(explicitOff);
  assert.equal(explicitOff.showPointBadges, false);
  assert.deepEqual(explicitOff.disabledRuleReminders, ['leaster']);

  const tamperedBadge = validatePersistedSettings({ showPointBadges: 'yes', showLeasterRules: 'no' });
  assert.ok(tamperedBadge);
  assert.equal(tamperedBadge.showPointBadges, true);
  assert.deepEqual(tamperedBadge.disabledRuleReminders, []);

  const bumpOn = validatePersistedSettings({ rules: { doubleOnTheBump: true } });
  assert.ok(bumpOn);
  assert.equal(bumpOn.rules.doubleOnTheBump, true);

  const tamperedBump = validatePersistedSettings({ rules: { doubleOnTheBump: 'yes' } });
  assert.ok(tamperedBump);
  assert.equal(tamperedBump.rules.doubleOnTheBump, false);

  assert.equal(validated.themeMode, 'system');
  const lightTheme = validatePersistedSettings({ themeMode: 'light' });
  assert.ok(lightTheme);
  assert.equal(lightTheme.themeMode, 'light');
  const darkTheme = validatePersistedSettings({ themeMode: 'dark' });
  assert.ok(darkTheme);
  assert.equal(darkTheme.themeMode, 'dark');
  const systemTheme = validatePersistedSettings({ themeMode: 'system' });
  assert.ok(systemTheme);
  assert.equal(systemTheme.themeMode, 'system');
  const invalidTheme = validatePersistedSettings({ themeMode: 'sepia' });
  assert.ok(invalidTheme);
  assert.equal(invalidTheme.themeMode, 'system');
});

test('isValidActiveMatchSnapshot rejects tampered cards, seats, multipliers, and prototype pollution', () => {
  const valid = makeValidSnapshot();
  assert.equal(isValidActiveMatchSnapshot(valid), true);

  // Bad matchId
  assert.equal(isValidActiveMatchSnapshot({ ...valid, matchId: '../escape' }), false);
  assert.equal(isValidActiveMatchSnapshot({ ...valid, matchId: 'a'.repeat(120) }), false);

  // Bad doubler multiplier & negative savedAt
  assert.equal(
    isValidActiveMatchSnapshot({ ...valid, state: { ...valid.state, doublerMultiplier: 99 } }),
    false,
  );
  assert.equal(isValidActiveMatchSnapshot({ ...valid, savedAt: -5 }), false);

  // Tampered card id inside hand
  const badHands = valid.state.hands.map((h, i) =>
    i === 0 ? [{ ...h[0], id: 'X-joker' as never }, ...h.slice(1)] : h,
  );
  assert.equal(
    isValidActiveMatchSnapshot({ ...valid, state: { ...valid.state, hands: badHands } }),
    false,
  );

  // Prototype pollution key in suspectsState.byViewer
  const evilByViewer = JSON.parse('{"__proto__": [0], "0": [1]}');
  assert.equal(
    isValidActiveMatchSnapshot({
      ...valid,
      suspectsState: { handNumber: 1, byViewer: evilByViewer },
    }),
    false,
  );

  // Oversized handReviewEntries
  const hugeReviews = Array.from({ length: 60 }, (_, i) => ({
    id: `r-${i}`,
    seat: 0,
    phase: 'playing' as const,
    trickNumber: 1,
    playerActionLabel: 'Play',
    bestActionLabel: 'Play',
    classification: 'best' as const,
    accuracyScore: 100,
    coachComment: 'ok',
  }));
  assert.equal(isValidActiveMatchSnapshot({ ...valid, handReviewEntries: hugeReviews }), false);

  // Sanitizes control characters in player names
  const dirtyPlayers = valid.state.players.map((p, i) =>
    i === 0 ? { ...p, name: 'Bob\u202E\u0007' } : p,
  );
  const dirtySnap = { ...valid, state: { ...valid.state, players: dirtyPlayers } };
  assert.equal(isValidActiveMatchSnapshot(dirtySnap), true);
  assert.equal(dirtySnap.state.players[0].name, 'Bob');

  // Forged card attributes (points/trumpOrder mismatch vs canonical card)
  const forgedHands = valid.state.hands.map((h, i) =>
    i === 0 ? [{ ...h[0], points: 500 }, ...h.slice(1)] : h,
  );
  assert.equal(
    isValidActiveMatchSnapshot({ ...valid, state: { ...valid.state, hands: forgedHands } }),
    false,
  );

  // Duplicate card across hands/blind
  const dupBlind = [valid.state.hands[0][0], valid.state.blind[1]];
  assert.equal(
    isValidActiveMatchSnapshot({ ...valid, state: { ...valid.state, blind: dupBlind } }),
    false,
  );

  // Malformed lastMoveReview
  assert.equal(
    isValidActiveMatchSnapshot({ ...valid, lastMoveReview: { id: 123 } as never }),
    false,
  );
});

test('createSecureRng, secureRandomInt, and shuffleDeck preserve all 32 cards in bounds', () => {
  const rng = createSecureRng();
  for (let i = 0; i < 50; i++) {
    const v = rng();
    assert.ok(v >= 0 && v < 1, `RNG out of range: ${v}`);
    const n = secureRandomInt(5);
    assert.ok(Number.isInteger(n) && n >= 0 && n < 5, `secureRandomInt out of range: ${n}`);
  }
  const shuffled = shuffleDeck(MASTER_DECK);
  assert.equal(shuffled.length, 32);
  assert.equal(new Set(shuffled.map((c) => c.id)).size, 32);
  let threw = false;
  try {
    secureRandomInt(0);
  } catch {
    threw = true;
  }
  assert.equal(threw, true);
});

test('validatePersistedSettings sanitizes blitzRule and allowNoAceNoFaceNoTrump', () => {
  const valid = validatePersistedSettings({
    rules: {
      ...DEFAULT_HOUSE_RULES,
      blitzRule: 'both-queens',
      allowNoAceNoFaceNoTrump: true,
    },
  });
  assert.ok(valid);
  assert.equal(valid!.rules.blitzRule, 'both-queens');
  assert.equal(valid!.rules.allowNoAceNoFaceNoTrump, true);

  const tampered = validatePersistedSettings({
    rules: {
      ...DEFAULT_HOUSE_RULES,
      blitzRule: 'invalid-mode',
      allowNoAceNoFaceNoTrump: 'yes',
    },
  });
  assert.ok(tampered);
  assert.equal(tampered!.rules.blitzRule, 'none');
  assert.equal(tampered!.rules.allowNoAceNoFaceNoTrump, false);
});

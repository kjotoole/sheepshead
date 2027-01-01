import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultPlayers } from '../ai';
import { DEFAULT_HOUSE_RULES } from '../rules';
import {
  MAX_PLAYER_NAME_LENGTH,
  sanitizeHouseRules,
  sanitizePersonality,
  sanitizePlayerConfig,
  sanitizePlayerName,
  sanitizePlayerNameInput,
  SETTINGS_SCHEMA_VERSION,
  validatePersistedSettings,
} from '../settingsValidation';

test('sanitizePlayerName and sanitizePlayerNameInput strip unsafe chars and clamp length', () => {
  assert.equal(sanitizePlayerName(123, 'Fallback'), 'Fallback');
  assert.equal(sanitizePlayerName('   \u200B  ', 'Fallback'), 'Fallback');
  assert.equal(sanitizePlayerName('Alice\u202E  Smith'), 'Alice Smith');
  assert.equal(sanitizePlayerName('A'.repeat(40)).length, MAX_PLAYER_NAME_LENGTH);

  // Live input preserves internal spaces while stripping control/bidi chars and clamping
  assert.equal(sanitizePlayerNameInput('Alice\u0000  B'), 'Alice  B');
  assert.equal(sanitizePlayerNameInput('B'.repeat(40)).length, MAX_PLAYER_NAME_LENGTH);
});

test('sanitizePersonality maps legacy presets, clamps stats, and handles forceHardDifficulty', () => {
  const base = createDefaultPlayers(5, 'medium')[1].personality;

  assert.equal(sanitizePersonality(null, base).difficulty, base.difficulty);
  assert.equal(sanitizePersonality(null, base, true).difficulty, 'hard');

  const mapped = sanitizePersonality(
    {
      preset: 'maverick',
      difficulty: 'easy',
      riskAppetite: 999,
      goAloneTendency: -50,
      schmearAggression: Number.NaN,
      trumpAggression: 42.6,
      earlyPassTightness: 99,
    },
    base,
  );
  assert.equal(mapped.preset, 'aggressive');
  assert.equal(mapped.difficulty, 'easy');
  assert.equal(mapped.riskAppetite, 100);
  assert.equal(mapped.goAloneTendency, 0);
  assert.equal(mapped.schmearAggression, base.schmearAggression);
  assert.equal(mapped.trumpAggression, 43);
  assert.equal(mapped.earlyPassTightness, 30);

  assert.equal(sanitizePersonality({ preset: 'bold' }, base).preset, 'trump-enforcer');
  assert.equal(sanitizePersonality({ preset: 'cautious' }, base).preset, 'partner-first');
  assert.equal(sanitizePersonality({ preset: 'rock' }, base).preset, 'mauerer');
  assert.equal(sanitizePersonality({ preset: 'unknown-preset', difficulty: 'insane' }, base).preset, base.preset);
  assert.equal(sanitizePersonality({ difficulty: 'easy' }, base, true).difficulty, 'hard');
});

test('sanitizeHouseRules validates enums and falls back cleanly on non-objects', () => {
  assert.deepEqual(sanitizeHouseRules(null, DEFAULT_HOUSE_RULES), DEFAULT_HOUSE_RULES);
  const res = sanitizeHouseRules(
    {
      playerCount: 3,
      partnerRule: 'jack-of-diamonds',
      allPassRule: 'leasters',
      allowCracking: false,
      allowCallTen: false,
      allowUnknown: false,
      schneiderBonus: false,
      noTrickerBonus: false,
      doubleOnTheBump: false,
    },
    DEFAULT_HOUSE_RULES,
  );
  assert.equal(res.playerCount, 3);
  assert.equal(res.partnerRule, 'jack-of-diamonds');
  assert.equal(res.allPassRule, 'leasters');
  assert.equal(res.allowCracking, false);
  assert.equal(res.doubleOnTheBump, false);

  const fallback = sanitizeHouseRules(
    { playerCount: 4, partnerRule: 'invalid', allPassRule: 'invalid', allowCracking: 'yes' },
    DEFAULT_HOUSE_RULES,
  );
  assert.equal(fallback.playerCount, DEFAULT_HOUSE_RULES.playerCount);
  assert.equal(fallback.partnerRule, DEFAULT_HOUSE_RULES.partnerRule);
  assert.equal(fallback.allPassRule, DEFAULT_HOUSE_RULES.allPassRule);
  assert.equal(fallback.allowCracking, DEFAULT_HOUSE_RULES.allowCracking);
});

test('sanitizePlayerConfig enforces bot metadata, strips unsafe chars, and rejects bad ids', () => {
  const defaults = createDefaultPlayers(5, 'hard');
  const nonObj = sanitizePlayerConfig('bad', 2, defaults[2]);
  assert.equal(nonObj.seat, 2);
  assert.equal(nonObj.id, defaults[2].id);

  // Known bot overrides name/region/bio/personality
  const matchedBot = sanitizePlayerConfig(
    { isHuman: false, botId: 'loren', name: 'Spoofed', id: 'bad id with spaces!' },
    1,
    defaults[1],
  );
  assert.equal(matchedBot.botId, 'loren');
  assert.equal(matchedBot.id, defaults[1].id);
  assert.equal(matchedBot.personality.difficulty, 'hard');

  // Custom human with unsafe chars and valid id
  const customHuman = sanitizePlayerConfig(
    {
      isHuman: true,
      id: 'human_1',
      name: 'Sam\u200B',
      avatarId: 'human-crown',
      avatar: 'S\u0000',
      rating: 1450,
      region: 'WI\u0007',
      bio: 'Hello\u202E',
    },
    0,
    defaults[0],
  );
  assert.equal(customHuman.id, 'human_1');
  assert.equal(customHuman.name, 'Sam');
  assert.equal(customHuman.avatarId, 'human-crown');
  assert.equal(customHuman.rating, 1450);
  assert.equal(customHuman.region, 'WI');
  assert.equal(customHuman.bio, 'Hello');
});

test('validatePersistedSettings handles null, schema v1 migration, leaster flag, coachMode, and lessons', () => {
  assert.equal(validatePersistedSettings(null), null);
  assert.equal(validatePersistedSettings([]), null);

  // Schema v1 ignores autoAdvanceTricks: false and migrates to true
  const v1 = validatePersistedSettings({
    settingsVersion: 1,
    autoAdvanceTricks: false,
    showTips: false,
    showLeasterRules: false,
    completedLessons: ['deck-points', 'deck-points', 'invalid-lesson', 42],
    deckStyle: 'jumbo',
    deckColorMode: '2-color',
    themeMode: 'dark',
    animationSpeed: 'fast',
    soundVolume: 150,
  });
  assert.ok(v1);
  assert.equal(v1.settingsVersion, SETTINGS_SCHEMA_VERSION);
  assert.equal(v1.autoAdvanceTricks, true);
  assert.equal(v1.coachMode, 'challenge');
  assert.ok(v1.disabledRuleReminders.includes('leaster'));
  assert.deepEqual(v1.completedLessons, ['basics-tricks-and-points']);
  assert.equal(v1.deckStyle, 'jumbo');
  assert.equal(v1.deckColorMode, '2-color');
  assert.equal(v1.themeMode, 'dark');
  assert.equal(v1.animationSpeed, 'fast');
  assert.equal(v1.soundVolume, 100);

  // Schema v2 respects explicit autoAdvanceTricks: false and prefers explicit coachMode over legacy showTips
  const v2 = validatePersistedSettings({
    settingsVersion: SETTINGS_SCHEMA_VERSION,
    autoAdvanceTricks: false,
    coachMode: 'coach',
    showTips: false,
  });
  assert.ok(v2);
  assert.equal(v2.autoAdvanceTricks, false);
  assert.equal(v2.coachMode, 'coach');
});

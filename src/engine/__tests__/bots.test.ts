import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BOT_CATALOG,
  createOnlineExpertPlayer,
  createRandomSoloPlayers,
  FALLBACK_BOT_ALTERNATE_NAMES,
  pickOnlineExpertBot,
  pickRandomBot,
  resolveBotDisplayName,
} from '../bots';

function makeSequenceRng(values: readonly number[]): () => number {
  let idx = 0;
  return () => {
    const v = values[idx % values.length];
    idx += 1;
    return v;
  };
}

test('pickRandomBot selects from all 7 bots and safely clamps edge rng values', () => {
  assert.equal(BOT_CATALOG.length, 7);
  assert.equal(pickRandomBot(() => -0.5).id, BOT_CATALOG[0].id);
  assert.equal(pickRandomBot(() => Number.NaN).id, BOT_CATALOG[0].id);
  assert.equal(pickRandomBot(() => Number.POSITIVE_INFINITY).id, BOT_CATALOG[0].id);
  assert.equal(pickRandomBot(() => 0).id, BOT_CATALOG[0].id);
  assert.equal(pickRandomBot(() => 0.99999999).id, BOT_CATALOG[6].id);
  assert.equal(pickRandomBot(() => 1.5).id, BOT_CATALOG[6].id);
  assert.equal(pickRandomBot(() => 3 / 7 + 0.01).id, BOT_CATALOG[3].id);
});

test('resolveBotDisplayName uses primary name then alternates (7x4=28+ unique names) and fallback numbering', () => {
  const karl = BOT_CATALOG[0];
  const used = new Set<string>();

  const first = resolveBotDisplayName(karl, used);
  used.add(first.toLowerCase());
  const second = resolveBotDisplayName(karl, used);
  used.add(second.toLowerCase());
  const third = resolveBotDisplayName(karl, used);
  used.add(third.toLowerCase());
  const fourth = resolveBotDisplayName(karl, used);
  used.add(fourth.toLowerCase());

  assert.deepEqual([first, second, third, fourth], ['Karl', 'Kurt', 'Hans', 'Fritz']);

  // Verify every bot provides at least 3 alternate names (4+ total each = 28+ unique names across 7 bots)
  const allNames = new Set<string>();
  for (const bot of BOT_CATALOG) {
    assert.ok(bot.alternateNames.length >= 3, `${bot.id} must have >= 3 alternate names`);
    allNames.add(bot.name.toLowerCase());
    for (const alt of bot.alternateNames.slice(0, 3)) {
      allNames.add(alt.toLowerCase());
    }
  }
  assert.equal(allNames.size, 28);

  // Exhaust primary, alternateNames, and FALLBACK_BOT_ALTERNATE_NAMES -> numeric fallback
  const exhausted = new Set<string>([
    karl.name.toLowerCase(),
    ...karl.alternateNames.map((n) => n.toLowerCase()),
    ...FALLBACK_BOT_ALTERNATE_NAMES.map((n) => n.toLowerCase()),
  ]);
  assert.equal(resolveBotDisplayName(karl, exhausted), 'Karl (1)');
  exhausted.add('karl (1)');
  assert.equal(resolveBotDisplayName(karl, exhausted), 'Karl (2)');
});

test('createRandomSoloPlayers samples with replacement and assigns alternate names for duplicate archetypes', () => {
  // Always pick Balanced (index 0) for all 4 bot seats in a 5-player game
  const players5 = createRandomSoloPlayers({
    playerCount: 5,
    humanPlayer: { name: 'Karl', avatarId: 'human-cap', rating: 1400 },
    rng: () => 0,
  });

  assert.equal(players5.length, 5);
  assert.equal(players5[0].isHuman, true);
  assert.equal(players5[0].name, 'Karl');
  assert.equal(players5[0].avatarId, 'human-cap');
  assert.equal(players5[0].rating, 1400);

  // Human took "Karl", so the 4 Balanced bots use alternates Kurt, Hans, Fritz, Walter
  assert.deepEqual(
    players5.slice(1).map((p) => p.name),
    ['Kurt', 'Hans', 'Fritz', 'Walter'],
  );
  for (const bot of players5.slice(1)) {
    assert.equal(bot.isHuman, false);
    assert.equal(bot.botId, 'karl');
    assert.equal(bot.personality.difficulty, 'hard');
    assert.equal(bot.playStyleLabel, 'Balanced');
  }

  // 3-player game with mixed order
  const players3 = createRandomSoloPlayers({
    playerCount: 3,
    rng: makeSequenceRng([2 / 7 + 0.01, 2 / 7 + 0.01]),
  });
  assert.equal(players3.length, 3);
  assert.equal(players3[0].name, 'You');
  assert.deepEqual(
    players3.slice(1).map((p) => p.name),
    ['Otto', 'Oskar'],
  );
});

test('pickOnlineExpertBot samples with replacement via rng and deterministic seed fallback', () => {
  const usedIds = new Set<string>(['karl']);
  const usedNames = new Set<string>(['karl']);

  // With rng returning 0, Balanced (Karl) can still be picked even though it is in usedIds/usedNames
  const repeated = pickOnlineExpertBot(1, usedIds, usedNames, 'ROOM123456', () => 0);
  assert.equal(repeated.id, 'karl');
  const displayName = resolveBotDisplayName(repeated, usedNames);
  assert.equal(displayName, 'Kurt');
  const cfg = createOnlineExpertPlayer(1, repeated, 'ROOM123456');
  assert.equal(cfg.personality.difficulty, 'hard');
  assert.equal(cfg.playStyleLabel, 'Balanced');

  // Out-of-bounds / NaN rng safely clamps to catalog bounds
  assert.equal(pickOnlineExpertBot(0, new Set(), new Set(), 'SEED', () => Number.NaN).id, BOT_CATALOG[0].id);
  assert.equal(pickOnlineExpertBot(0, new Set(), new Set(), 'SEED', () => 2).id, BOT_CATALOG[6].id);

  // Deterministic seed fallback without rng produces stable valid catalog entries
  const detA = pickOnlineExpertBot(2, new Set(), new Set(), 'SEED-A');
  const detB = pickOnlineExpertBot(2, new Set(), new Set(), 'SEED-A');
  assert.equal(detA.id, detB.id);
  assert.ok(BOT_CATALOG.some((b) => b.id === detA.id));
});

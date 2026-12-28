import assert from 'node:assert/strict';
import test from 'node:test';

import { BOT_CATALOG } from '../bots';
import { disambiguateNames, disambiguatePlayers } from '../playerNames';

test('unique names are untouched', () => {
  assert.deepEqual(disambiguateNames(['A', 'B', 'C']), ['A', 'B', 'C']);
});

test('duplicates are numbered in seat order, case-insensitively', () => {
  assert.deepEqual(disambiguateNames(['Sam', 'Ann', 'sam ', 'Sam']), [
    'Sam (1)',
    'Ann',
    'sam (2)',
    'Sam (3)',
  ]);
});

test('first "You" stays second-person', () => {
  assert.deepEqual(disambiguateNames(['You', 'Bo', 'you']), ['You', 'Bo', 'you (2)']);
});

test('suffix collisions are avoided', () => {
  const out = disambiguateNames(['Sam', 'Sam', 'Sam (1)']);
  assert.equal(new Set(out.map((s) => s.toLowerCase())).size, 3);
});

test('duplicate bots receive alternate heritage names instead of (1) and (2)', () => {
  const players = [
    { name: 'You', isHuman: true, seatType: 'local-human' as const },
    { name: 'Otto', isHuman: false, seatType: 'bot' as const, botId: 'otto' },
    { name: 'Otto', isHuman: false, seatType: 'bot' as const, botId: 'otto' },
    { name: 'Otto', isHuman: false, seatType: 'bot' as const, botId: 'otto' },
    { name: 'Otto', isHuman: false, seatType: 'bot' as const, botId: 'otto' },
  ];
  const out = disambiguatePlayers(players);
  assert.deepEqual(
    out.map((p) => p.name),
    ['You', 'Otto', 'Oskar', 'Ernst', 'Herman'],
  );
});

test('human name colliding with bot keeps human name and renames bot to alternate', () => {
  const players = [
    { name: 'Oskar', isHuman: true, seatType: 'local-human' as const },
    { name: 'Otto', isHuman: false, seatType: 'bot' as const, botId: 'otto' },
    { name: 'Otto', isHuman: false, seatType: 'bot' as const, botId: 'otto' },
  ];
  const out = disambiguatePlayers(players);
  assert.deepEqual(
    out.map((p) => p.name),
    ['Oskar', 'Otto', 'Ernst'],
  );
});

test('duplicate human players still receive (1) and (2)', () => {
  const players = [
    { name: 'Sam', isHuman: true, seatType: 'remote-human' as const },
    { name: 'Sam', isHuman: true, seatType: 'remote-human' as const },
    { name: 'Otto', isHuman: false, seatType: 'bot' as const, botId: 'otto' },
  ];
  const out = disambiguatePlayers(players);
  assert.deepEqual(
    out.map((p) => p.name),
    ['Sam (1)', 'Sam (2)', 'Otto'],
  );
});

test('BOT_CATALOG primary and alternate names are unique and <= 8 chars', () => {
  const seen = new Set<string>();
  for (const bot of BOT_CATALOG) {
    assert.ok(bot.name.length <= 8, `${bot.id} primary name too long: ${bot.name}`);
    const pk = bot.name.toLowerCase();
    assert.ok(!seen.has(pk), `Duplicate name in BOT_CATALOG: ${bot.name}`);
    seen.add(pk);
    assert.ok(bot.alternateNames.length >= 4, `${bot.id} needs >= 4 alternate names`);
    for (const alt of bot.alternateNames) {
      assert.ok(alt.length <= 8, `${bot.id} alt name too long: ${alt}`);
      const ak = alt.toLowerCase();
      assert.ok(!seen.has(ak), `Duplicate alt name in BOT_CATALOG: ${alt}`);
      seen.add(ak);
    }
  }
});

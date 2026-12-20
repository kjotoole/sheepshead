import assert from 'node:assert/strict';
import test from 'node:test';

import { disambiguateNames } from '../playerNames';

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

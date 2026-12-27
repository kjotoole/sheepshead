import assert from 'node:assert/strict';
import test from 'node:test';
import { formatAccessibleSuitText, hasSuitSymbol, parseSuitText } from '../suitText';

test('hasSuitSymbol detects all four suit symbols and rejects plain text', () => {
  assert.equal(hasSuitSymbol('Partner: A♣'), true);
  assert.equal(hasSuitSymbol('Q♠'), true);
  assert.equal(hasSuitSymbol('10♥'), true);
  assert.equal(hasSuitSymbol('J♦'), true);
  assert.equal(hasSuitSymbol('♣️'), true);
  assert.equal(hasSuitSymbol('No suits here'), false);
  assert.equal(hasSuitSymbol(''), false);
  assert.equal(hasSuitSymbol(null), false);
  assert.equal(hasSuitSymbol(undefined), false);
});

test('parseSuitText parses card codes, named suits, standalone suits, and strips variation selectors', () => {
  assert.deepEqual(parseSuitText('Plain text only'), [
    { type: 'text', text: 'Plain text only' },
  ]);

  assert.deepEqual(parseSuitText(''), []);

  assert.deepEqual(parseSuitText('Partner: A♣'), [
    { type: 'text', text: 'Partner: ' },
    { type: 'suit', suit: 'clubs', rank: 'A' },
  ]);

  assert.deepEqual(parseSuitText('Tim calls A♣️ (Clubs).'), [
    { type: 'text', text: 'Tim calls ' },
    { type: 'suit', suit: 'clubs', rank: 'A' },
    { type: 'text', text: ' (Clubs).' },
  ]);

  assert.deepEqual(parseSuitText('Q♣ > Q♠ > Q♥ > Q♦'), [
    { type: 'suit', suit: 'clubs', rank: 'Q' },
    { type: 'text', text: ' > ' },
    { type: 'suit', suit: 'spades', rank: 'Q' },
    { type: 'text', text: ' > ' },
    { type: 'suit', suit: 'hearts', rank: 'Q' },
    { type: 'text', text: ' > ' },
    { type: 'suit', suit: 'diamonds', rank: 'Q' },
  ]);

  assert.deepEqual(parseSuitText('10♥ and ♣ Clubs and ♦'), [
    { type: 'suit', suit: 'hearts', rank: '10' },
    { type: 'text', text: ' and ' },
    { type: 'suit', suit: 'clubs', suitName: 'Clubs' },
    { type: 'text', text: ' and ' },
    { type: 'suit', suit: 'diamonds' },
  ]);

  assert.deepEqual(parseSuitText('7♦ beats A♣'), [
    { type: 'suit', suit: 'diamonds', rank: '7' },
    { type: 'text', text: ' beats ' },
    { type: 'suit', suit: 'clubs', rank: 'A' },
  ]);
});

test('formatAccessibleSuitText expands card codes and avoids duplicate suit names', () => {
  assert.equal(formatAccessibleSuitText('Call A♣'), 'Call Ace of Clubs');
  assert.equal(formatAccessibleSuitText('10♥ · K♠ · Q♦ · J♦ · 9♣'), '10 of Hearts · King of Spades · Queen of Diamonds · Jack of Diamonds · 9 of Clubs');
  assert.equal(formatAccessibleSuitText('Led ♣ Clubs'), 'Led Clubs');
  assert.equal(formatAccessibleSuitText('Suit: ♦'), 'Suit: Diamonds');
  assert.equal(formatAccessibleSuitText('Partner: A♣️ (Unknown)'), 'Partner: Ace of Clubs (Unknown)');
  assert.equal(formatAccessibleSuitText('Go Alone'), 'Go Alone');
});

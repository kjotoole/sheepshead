import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_MODAL_ACTION_ROW_MIN_WIDTH,
  shouldStackModalActions,
} from '../modalLayout';

test('exports default minimum row width breakpoint', () => {
  assert.equal(DEFAULT_MODAL_ACTION_ROW_MIN_WIDTH, 440);
});

test('stacks on invalid, zero, or negative viewport widths', () => {
  assert.equal(shouldStackModalActions(Number.NaN), true);
  assert.equal(shouldStackModalActions(Number.POSITIVE_INFINITY), true);
  assert.equal(shouldStackModalActions(Number.NEGATIVE_INFINITY), true);
  assert.equal(shouldStackModalActions(0), true);
  assert.equal(shouldStackModalActions(-360), true);
});

test('stacks strictly below the default breakpoint and rows at or above it', () => {
  assert.equal(shouldStackModalActions(320), true);
  assert.equal(shouldStackModalActions(360), true);
  assert.equal(shouldStackModalActions(412), true);
  assert.equal(shouldStackModalActions(439), true);
  assert.equal(shouldStackModalActions(439.99), true);
  assert.equal(shouldStackModalActions(440), false);
  assert.equal(shouldStackModalActions(441), false);
  assert.equal(shouldStackModalActions(1280), false);
});

test('respects a custom positive finite minRowWidth breakpoint', () => {
  assert.equal(shouldStackModalActions(399, 400), true);
  assert.equal(shouldStackModalActions(400, 400), false);
  assert.equal(shouldStackModalActions(401, 400), false);
  assert.equal(shouldStackModalActions(500, 520), true);
  assert.equal(shouldStackModalActions(520, 520), false);
});

test('falls back to DEFAULT_MODAL_ACTION_ROW_MIN_WIDTH when minRowWidth is invalid', () => {
  assert.equal(shouldStackModalActions(439, 0), true);
  assert.equal(shouldStackModalActions(440, 0), false);
  assert.equal(shouldStackModalActions(439, -100), true);
  assert.equal(shouldStackModalActions(440, -100), false);
  assert.equal(shouldStackModalActions(439, Number.NaN), true);
  assert.equal(shouldStackModalActions(440, Number.NaN), false);
  assert.equal(shouldStackModalActions(439, Number.POSITIVE_INFINITY), true);
  assert.equal(shouldStackModalActions(440, Number.POSITIVE_INFINITY), false);
});

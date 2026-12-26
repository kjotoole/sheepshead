import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDealBurstSchedule,
  buildShuffleDealSchedule,
  computePerceptualGain,
  computePlaybackRate,
  MAX_NATURAL_PITCH_JITTER,
  pickNextVariantIndex,
  SHUFFLE_TO_DEAL_DELAY_MS,
} from '../soundLogic';

test('computePerceptualGain applies smooth perceptual curve, clamping, and subtle jitter', () => {
  assert.equal(computePerceptualGain(0, 1, 0), 0);
  assert.equal(computePerceptualGain(1, 1, 0), 1);
  const half = computePerceptualGain(0.5, 1, 0);
  assert.ok(half > 0.35 && half < 0.43, `Expected ~0.392 perceptual half gain, got ${half}`);
  assert.equal(computePerceptualGain(-0.5, 1, 0), 0);
  assert.equal(computePerceptualGain(2.0, 2.0, 0), 1);
  assert.equal(computePerceptualGain(Number.NaN, 1, 0), 0);

  const low = computePerceptualGain(0.8, 0.9, 0.05, () => 0);
  const high = computePerceptualGain(0.8, 0.9, 0.05, () => 1);
  assert.ok(low < high, 'Gain jitter should move gain symmetrically');
});

test('pickNextVariantIndex avoids immediate repeats across all multi-variant sounds', () => {
  assert.equal(pickNextVariantIndex(1, 0, () => 0.9), 0);
  for (const count of [2, 3, 4]) {
    for (let last = 0; last < count; last++) {
      for (const r of [0, 0.25, 0.5, 0.75, 0.999]) {
        const next = pickNextVariantIndex(count, last, () => r);
        assert.ok(next >= 0 && next < count);
        assert.notEqual(next, last, `Repeated variant ${last} for count=${count}`);
      }
    }
  }
  const initial = pickNextVariantIndex(3, undefined, () => 0.4);
  assert.equal(initial, 1);
});

test('computePlaybackRate clamps jitter strictly within natural foley bounds', () => {
  assert.equal(computePlaybackRate(0), 1);
  assert.equal(computePlaybackRate(-0.1), 1);
  const minRate = computePlaybackRate(0.25, () => 0);
  const maxRate = computePlaybackRate(0.25, () => 1);
  assert.ok(Math.abs(minRate - (1 - MAX_NATURAL_PITCH_JITTER)) < 1e-9);
  assert.ok(Math.abs(maxRate - (1 + MAX_NATURAL_PITCH_JITTER)) < 1e-9);
});

test('buildShuffleDealSchedule and buildDealBurstSchedule produce monotonic, bounded steps', () => {
  const deal = buildShuffleDealSchedule(6, () => 0.5);
  assert.equal(deal.length, 6);
  assert.equal(deal[0].delayMs, SHUFFLE_TO_DEAL_DELAY_MS);
  for (let i = 1; i < deal.length; i++) {
    const gap = deal[i].delayMs - deal[i - 1].delayMs;
    assert.ok(gap >= 66 && gap <= 74, `Unexpected inter-card gap ${gap}ms`);
  }
  assert.equal(buildShuffleDealSchedule(1).length, 2);
  assert.equal(buildShuffleDealSchedule(20).length, 10);

  const burst = buildDealBurstSchedule(2, 95, () => 0.5);
  assert.equal(burst.length, 2);
  assert.equal(burst[0].delayMs, 0);
  assert.equal(burst[1].delayMs, 95);
});

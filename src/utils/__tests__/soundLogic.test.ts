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
  assert.equal(computePerceptualGain(0.0001, 1, 0), 0);
  assert.equal(computePerceptualGain(1, 1, 0), 1);
  const half = computePerceptualGain(0.5, 1, 0);
  assert.ok(half > 0.35 && half < 0.43, `Expected ~0.392 perceptual half gain, got ${half}`);
  assert.equal(computePerceptualGain(-0.5, 1, 0), 0);
  assert.equal(computePerceptualGain(2.0, 2.0, 0), 1);
  assert.equal(computePerceptualGain(Number.NaN, 1, 0), 0);
  assert.equal(computePerceptualGain(Number.POSITIVE_INFINITY, 1, 0), 0);
  assert.equal(computePerceptualGain(0.5, Number.NaN, 0), half);
  assert.equal(computePerceptualGain(0.5, -2, 0), 0);
  assert.equal(computePerceptualGain(0.5, 1, Number.NaN), half);
  assert.equal(computePerceptualGain(0.5, 1, -0.1), half);

  const low = computePerceptualGain(0.8, 0.9, 0.05, () => 0);
  const mid = computePerceptualGain(0.8, 0.9, 0.05, () => 0.5);
  const high = computePerceptualGain(0.8, 0.9, 0.05, () => 1);
  assert.ok(low < high, 'Gain jitter should move gain symmetrically');
  assert.ok(Math.abs(low - Math.pow(0.8 * 0.9 * 0.95, 1.35)) < 1e-12);
  assert.ok(Math.abs(mid - Math.pow(0.8 * 0.9, 1.35)) < 1e-12);
  assert.ok(Math.abs(high - Math.pow(0.8 * 0.9 * 1.05, 1.35)) < 1e-12);

  // Jitter is clamped strictly to 0.25 max so randomization cannot mute or blast
  const cappedLow = computePerceptualGain(0.8, 1, 0.9, () => 0);
  const exactLow = computePerceptualGain(0.8, 1, 0.25, () => 0);
  const cappedHigh = computePerceptualGain(0.8, 1, 0.9, () => 1);
  const exactHigh = computePerceptualGain(0.8, 1, 0.25, () => 1);
  assert.equal(cappedLow, exactLow);
  assert.equal(cappedHigh, exactHigh);
});

test('pickNextVariantIndex avoids immediate repeats across all multi-variant sounds', () => {
  assert.equal(pickNextVariantIndex(0, 0, () => 0.9), 0);
  assert.equal(pickNextVariantIndex(-3, 1, () => 0.5), 0);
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
  assert.equal(pickNextVariantIndex(3, undefined, () => 0.4), 1);
  assert.equal(pickNextVariantIndex(3, undefined, () => 1.5), 2);
  assert.equal(pickNextVariantIndex(3, -1, () => 0), 0);
  assert.equal(pickNextVariantIndex(3, -1, () => 0.5), 1);
  assert.equal(pickNextVariantIndex(3, 3, () => 0.5), 1);
  assert.equal(pickNextVariantIndex(3, 3, () => 0.99), 2);
  assert.equal(pickNextVariantIndex(4, 0, () => 0), 1);
  assert.equal(pickNextVariantIndex(4, 0, () => 0.5), 2);
  assert.equal(pickNextVariantIndex(4, 0, () => 0.99), 3);
});

test('computePlaybackRate clamps jitter strictly within natural foley bounds', () => {
  assert.equal(computePlaybackRate(0), 1);
  assert.equal(computePlaybackRate(-0.1), 1);
  assert.equal(computePlaybackRate(Number.NaN), 1);
  assert.equal(computePlaybackRate(Number.POSITIVE_INFINITY), 1);
  const minRate = computePlaybackRate(0.25, () => 0);
  const midRate = computePlaybackRate(0.02, () => 0.5);
  const maxRate = computePlaybackRate(0.25, () => 1);
  assert.ok(Math.abs(minRate - (1 - MAX_NATURAL_PITCH_JITTER)) < 1e-9);
  assert.ok(Math.abs(midRate - 1) < 1e-9);
  assert.ok(Math.abs(maxRate - (1 + MAX_NATURAL_PITCH_JITTER)) < 1e-9);
  assert.ok(Math.abs(computePlaybackRate(0.02, () => 1) - 1.02) < 1e-9);
  assert.ok(Math.abs(computePlaybackRate(0.02, () => 0) - 0.98) < 1e-9);
});

test('buildShuffleDealSchedule and buildDealBurstSchedule produce monotonic, bounded steps', () => {
  const deal = buildShuffleDealSchedule(6, () => 0.5);
  assert.equal(deal.length, 6);
  assert.equal(deal[0].delayMs, SHUFFLE_TO_DEAL_DELAY_MS);
  for (let i = 0; i < deal.length; i++) {
    assert.ok(deal[i].volumeScale >= 0.75 && deal[i].volumeScale <= 0.84);
    assert.equal(deal[i].pitchJitter, 0.028);
    if (i > 0) {
      const gap = deal[i].delayMs - deal[i - 1].delayMs;
      assert.ok(gap >= 78 && gap <= 92, `Unexpected inter-card gap ${gap}ms`);
    }
  }
  const minDeal = buildShuffleDealSchedule(6, () => 0);
  const maxDeal = buildShuffleDealSchedule(6, () => 1);
  assert.equal(minDeal[1].delayMs - minDeal[0].delayMs, 78);
  assert.equal(maxDeal[1].delayMs - maxDeal[0].delayMs, 92);
  assert.equal(minDeal[0].volumeScale, 0.75);
  assert.equal(maxDeal[0].volumeScale, 0.84);

  assert.equal(buildShuffleDealSchedule(1).length, 2);
  assert.equal(buildShuffleDealSchedule(20).length, 10);

  const burst = buildDealBurstSchedule(2, 95, () => 0.5);
  assert.equal(burst.length, 2);
  assert.equal(burst[0].delayMs, 0);
  assert.equal(burst[1].delayMs, 95);
  assert.equal(burst[0].pitchJitter, 0.024);

  const burstLow = buildDealBurstSchedule(2, 95, () => 0);
  const burstHigh = buildDealBurstSchedule(2, 95, () => 1);
  assert.equal(burstLow[1].delayMs, 91);
  assert.equal(burstHigh[1].delayMs, 99);
  assert.equal(burstLow[0].volumeScale, 0.8);
  assert.equal(burstHigh[0].volumeScale, 0.88);

  // Boundary clamps on burst count and intervalMs
  assert.equal(buildDealBurstSchedule(0, 85).length, 1);
  assert.equal(buildDealBurstSchedule(25, 85).length, 10);
  assert.equal(buildDealBurstSchedule(2, 5, () => 0.5)[1].delayMs, 25);
  assert.equal(buildDealBurstSchedule(2, Number.NaN, () => 0.5)[1].delayMs, 85);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeHandResultLayout,
  formatHandResultReasons,
  type HandResultLayoutInput,
} from '../handResultLayout';

const WORST_CASE_SOLO_5P: Omit<HandResultLayoutInput, 'availableHeight' | 'width'> = {
  insetTop: 0,
  insetBottom: 0,
  playerCount: 5,
  hasReviewSummary: true,
  hasRatingChange: true,
  hasPromotion: true,
  hasScoreSplit: true,
  hasBuryCards: true,
  reasonCount: 4,
  hasSecondaryFooterAction: false,
  hasLeaveAction: true,
};

test('handResultLayout: picks comfortable on tall desktop when content fits inside 92% budget', () => {
  const layout = computeHandResultLayout({
    ...WORST_CASE_SOLO_5P,
    width: 1280,
    availableHeight: 900,
    hasReviewSummary: false,
    hasPromotion: false,
    reasonCount: 2,
  });
  assert.equal(layout.density, 'comfortable');
  assert.equal(layout.horizontalBury, false);
  assert.equal(layout.accuracyDisplay, 'full');
  assert.equal(layout.inlineReasons, false);
  assert.equal(layout.sideBySideFooter, false);
  assert.equal(layout.primaryButtonSize, 'lg');
  assert.ok(layout.estimatedHeight <= layout.availableCardHeight);

  const tallWorstCase = computeHandResultLayout({
    ...WORST_CASE_SOLO_5P,
    width: 1280,
    availableHeight: 1100,
  });
  assert.equal(tallWorstCase.density, 'comfortable');
  assert.ok(tallWorstCase.estimatedHeight <= tallWorstCase.availableCardHeight);
});

test('handResultLayout: steps down cleanly on shorter desktop viewports (1280x700 and 1280x800 worst-case)', () => {
  for (const availableHeight of [700, 800]) {
    const layout = computeHandResultLayout({
      ...WORST_CASE_SOLO_5P,
      width: 1280,
      availableHeight,
    });
    assert.notEqual(layout.density, 'comfortable');
    assert.ok(
      layout.estimatedHeight <= layout.availableCardHeight,
      `1280x${availableHeight}: estimated ${layout.estimatedHeight} > available ${layout.availableCardHeight}`,
    );
  }
});

test('handResultLayout: never picks comfortable on narrow mobile viewports even when tall', () => {
  const layout = computeHandResultLayout({
    ...WORST_CASE_SOLO_5P,
    width: 412,
    availableHeight: 920,
    hasReviewSummary: false,
    hasRatingChange: false,
    hasPromotion: false,
  });
  assert.equal(layout.density, 'compact');
  assert.equal(layout.horizontalBury, true);
  assert.equal(layout.buryCardWidth, 38);
});

test('handResultLayout: fits worst-case 5P + review + rating + promotion + 4 reasons across all viewports', () => {
  const viewports = [
    { width: 412, height: 846 },
    { width: 384, height: 735 },
    { width: 384, height: 680 },
    { width: 360, height: 640 },
    { width: 360, height: 580 },
    { width: 320, height: 568 },
    { width: 1280, height: 700 },
    { width: 1280, height: 800 },
  ];

  for (const vp of viewports) {
    const layout = computeHandResultLayout({
      ...WORST_CASE_SOLO_5P,
      width: vp.width,
      availableHeight: vp.height,
    });
    assert.ok(
      layout.estimatedHeight <= layout.availableCardHeight,
      `Viewport ${vp.width}x${vp.height} (${layout.density}): estimated ${layout.estimatedHeight}px > available ${layout.availableCardHeight}px`,
    );
  }
});

test('handResultLayout: accounts for safe-area insets when budgeting mobile height', () => {
  const withoutInsets = computeHandResultLayout({
    ...WORST_CASE_SOLO_5P,
    width: 384,
    availableHeight: 735,
    insetTop: 0,
    insetBottom: 0,
  });
  const withInsets = computeHandResultLayout({
    ...WORST_CASE_SOLO_5P,
    width: 384,
    availableHeight: 735,
    insetTop: 44,
    insetBottom: 34,
  });
  assert.ok(withInsets.availableCardHeight < withoutInsets.availableCardHeight);
  assert.ok(withInsets.estimatedHeight <= withInsets.availableCardHeight);
});

test('handResultLayout: never enables sideBySideFooter when online host secondaryFooterAction is present', () => {
  const layout = computeHandResultLayout({
    ...WORST_CASE_SOLO_5P,
    width: 360,
    availableHeight: 540,
    hasSecondaryFooterAction: true,
    hasLeaveAction: true,
  });
  assert.equal(layout.density, 'ultra');
  assert.equal(layout.sideBySideFooter, false);
  assert.ok(layout.estimatedHeight <= layout.availableCardHeight);
});

test('handResultLayout: enables sideBySideFooter in ultra density for solo/standard leave action', () => {
  const layout = computeHandResultLayout({
    ...WORST_CASE_SOLO_5P,
    width: 360,
    availableHeight: 580,
    hasSecondaryFooterAction: false,
    hasLeaveAction: true,
  });
  assert.equal(layout.density, 'ultra');
  assert.equal(layout.sideBySideFooter, true);
  assert.equal(layout.accuracyDisplay, 'hidden');
  assert.equal(layout.primaryButtonSize, 'sm');
});

test('handResultLayout: densityStepDown steps compact -> tight -> ultra and clamps at ultra', () => {
  const base: HandResultLayoutInput = {
    ...WORST_CASE_SOLO_5P,
    width: 412,
    availableHeight: 846,
  };
  assert.equal(computeHandResultLayout({ ...base, densityStepDown: 0 }).density, 'compact');
  assert.equal(computeHandResultLayout({ ...base, densityStepDown: 1 }).density, 'tight');
  assert.equal(computeHandResultLayout({ ...base, densityStepDown: 2 }).density, 'ultra');
  assert.equal(computeHandResultLayout({ ...base, densityStepDown: 9 }).density, 'ultra');
  assert.equal(computeHandResultLayout({ ...base, densityStepDown: -2 }).density, 'compact');
});

test('formatHandResultReasons preserves bullets normally and joins with middot when inline', () => {
  assert.deepEqual(formatHandResultReasons([], false), []);
  assert.deepEqual(formatHandResultReasons([], true), []);
  assert.deepEqual(formatHandResultReasons(['Solo reason'], true), ['Solo reason']);
  assert.deepEqual(
    formatHandResultReasons(['Picker wins 100-20', 'Cracked (2x)', 'Going Alone'], false),
    ['Picker wins 100-20', 'Cracked (2x)', 'Going Alone'],
  );
  assert.deepEqual(
    formatHandResultReasons(['Picker wins 100-20', 'Cracked (2x)', 'Called A♠'], true),
    ['Picker wins 100-20 · Cracked (2x) · Called A♠'],
  );
});

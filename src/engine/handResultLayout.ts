export type HandResultDensity = 'comfortable' | 'compact' | 'tight' | 'ultra';

export type HandResultAccuracyDisplay = 'full' | 'strip' | 'hidden';

export interface HandResultLayoutInput {
  availableHeight: number;
  width: number;
  insetTop: number;
  insetBottom: number;
  playerCount: number;
  hasReviewSummary: boolean;
  hasRatingChange: boolean;
  hasPromotion: boolean;
  hasScoreSplit: boolean;
  hasBuryCards: boolean;
  reasonCount: number;
  hasSecondaryFooterAction: boolean;
  hasLeaveAction: boolean;
  /** Optional measured-overflow step-down (e.g. for OS / Firefox Mobile font scaling). */
  densityStepDown?: number;
}

export interface HandResultLayoutMetrics {
  density: HandResultDensity;
  padTop: number;
  padBottom: number;
  padHorizontal: number;
  availableCardHeight: number;
  horizontalBury: boolean;
  buryCardWidth: number;
  accuracyDisplay: HandResultAccuracyDisplay;
  showAccuracyAvatar: boolean;
  inlineReasons: boolean;
  sideBySideFooter: boolean;
  primaryButtonSize: 'lg' | 'md' | 'sm';
  avatarSize: number;
  estimatedHeight: number;
}

function estimateWrappedReasonLines(
  reasonCount: number,
  inline: boolean,
  width: number,
): number {
  if (reasonCount <= 0) return 0;
  if (!inline) {
    // Allow extra wrap line on very narrow phones for long reason sentences
    return width < 360 ? reasonCount + Math.floor(reasonCount / 2) : reasonCount;
  }
  if (reasonCount === 1) {
    return width < 360 ? 2 : 1;
  }
  if (width < 360) {
    return Math.min(4, Math.max(2, reasonCount));
  }
  if (width < 410) {
    return Math.min(3, Math.max(2, Math.ceil(reasonCount * 0.75)));
  }
  return Math.min(2, Math.max(1, Math.ceil(reasonCount / 2)));
}

function buildMetricsForDensity(
  density: HandResultDensity,
  input: HandResultLayoutInput,
): { metrics: HandResultLayoutMetrics; requiredHeight: number } {
  const {
    availableHeight,
    width,
    insetTop,
    insetBottom,
    playerCount,
    hasReviewSummary,
    hasRatingChange,
    hasPromotion,
    hasScoreSplit,
    hasBuryCards,
    reasonCount,
    hasSecondaryFooterAction,
    hasLeaveAction,
  } = input;

  const safeTop = Math.max(0, Math.ceil(insetTop));
  const safeBottom = Math.max(0, Math.ceil(insetBottom));
  const hasFooterSecondary = hasSecondaryFooterAction || hasLeaveAction;

  if (density === 'comfortable') {
    const padTop = 14;
    const padBottom = 14;
    const padHorizontal = 14;
    const availableCardHeight = Math.max(320, Math.floor(availableHeight * 0.92));
    const buryCardWidth = 56;
    const buryCardHeight = Math.round(buryCardWidth * 1.4);
    const reasonLines = estimateWrappedReasonLines(reasonCount, false, width);

    const cardBorder = 4;
    const banner =
      27 +
      14 +
      30 +
      (hasRatingChange ? 28 : 0) +
      (hasPromotion ? 20 : 0) +
      (hasReviewSummary ? 48 : 0);
    const scroll =
      32 +
      (hasScoreSplit ? 101 : 0) +
      (hasReviewSummary ? 87 : 0) +
      (hasBuryCards ? 16 + 8 + buryCardHeight + 12 : 0) +
      (reasonCount > 0 ? 20 + 12 + reasonLines * 18 + Math.max(0, reasonLines - 1) * 4 : 0) +
      (2 + 28 + playerCount * 39);
    const footer = 25 + 52 + (hasFooterSecondary ? 39 : 0);
    const estimatedHeight = cardBorder + banner + scroll + footer;
    const buffer = 20;

    return {
      metrics: {
        density,
        padTop,
        padBottom,
        padHorizontal,
        availableCardHeight,
        horizontalBury: false,
        buryCardWidth,
        accuracyDisplay: 'full',
        showAccuracyAvatar: true,
        inlineReasons: false,
        sideBySideFooter: false,
        primaryButtonSize: 'lg',
        avatarSize: 24,
        estimatedHeight,
      },
      requiredHeight: estimatedHeight + buffer,
    };
  }

  if (density === 'compact') {
    const padTop = Math.max(8, safeTop + 4);
    const padBottom = Math.max(8, safeBottom + 4);
    const padHorizontal = 10;
    const availableCardHeight = Math.max(280, Math.floor(availableHeight - padTop - padBottom));
    const buryCardWidth = 38;
    const buryCardHeight = Math.round(buryCardWidth * 1.4);
    const inlineReasons = reasonCount > 1;
    const reasonLines = estimateWrappedReasonLines(reasonCount, inlineReasons, width);

    const cardBorder = 4;
    const banner =
      17 +
      13 +
      25 +
      (hasRatingChange ? 24 : 0) +
      (hasPromotion ? 17 : 0) +
      (hasReviewSummary ? 39 : 0);
    const scroll =
      18 +
      (hasScoreSplit ? 77 : 0) +
      (hasReviewSummary ? 43 : 0) +
      (hasBuryCards ? 10 + 2 + 7 + buryCardHeight : 0) +
      (reasonCount > 0 ? 10 + 7 + reasonLines * 16 + Math.max(0, reasonLines - 1) * 2 : 0) +
      (2 + 23 + playerCount * 29);
    const footer = 17 + 46 + (hasFooterSecondary ? 39 : 0);
    const estimatedHeight = cardBorder + banner + scroll + footer;
    const buffer = 24;

    return {
      metrics: {
        density,
        padTop,
        padBottom,
        padHorizontal,
        availableCardHeight,
        horizontalBury: true,
        buryCardWidth,
        accuracyDisplay: 'strip',
        showAccuracyAvatar: true,
        inlineReasons,
        sideBySideFooter: false,
        primaryButtonSize: 'md',
        avatarSize: 20,
        estimatedHeight,
      },
      requiredHeight: estimatedHeight + buffer,
    };
  }

  if (density === 'tight') {
    const padTop = Math.max(6, safeTop + 2);
    const padBottom = Math.max(6, safeBottom + 2);
    const padHorizontal = 10;
    const availableCardHeight = Math.max(260, Math.floor(availableHeight - padTop - padBottom));
    const buryCardWidth = 34;
    const buryCardHeight = Math.round(buryCardWidth * 1.4);
    const reasonLines = estimateWrappedReasonLines(reasonCount, true, width);

    const cardBorder = 4;
    const banner =
      14 +
      12 +
      23 +
      (hasRatingChange ? 21 : 0) +
      (hasPromotion ? 16 : 0) +
      (hasReviewSummary ? 38 : 0);
    const scroll =
      14 +
      (hasScoreSplit ? 68 : 0) +
      (hasReviewSummary ? 36 : 0) +
      (hasBuryCards ? 8 + 2 + 6 + buryCardHeight : 0) +
      (reasonCount > 0 ? 8 + 6 + reasonLines * 15 : 0) +
      (2 + 20 + playerCount * 25);
    const footer = 13 + 40 + (hasFooterSecondary ? 36 : 0);
    const estimatedHeight = cardBorder + banner + scroll + footer;
    const buffer = 20;

    return {
      metrics: {
        density,
        padTop,
        padBottom,
        padHorizontal,
        availableCardHeight,
        horizontalBury: true,
        buryCardWidth,
        accuracyDisplay: 'strip',
        showAccuracyAvatar: false,
        inlineReasons: true,
        sideBySideFooter: false,
        primaryButtonSize: 'md',
        avatarSize: 18,
        estimatedHeight,
      },
      requiredHeight: estimatedHeight + buffer,
    };
  }

  // ultra
  const padTop = Math.max(4, safeTop + 2);
  const padBottom = Math.max(4, safeBottom + 2);
  const padHorizontal = 8;
  const availableCardHeight = Math.max(240, Math.floor(availableHeight - padTop - padBottom));
  const buryCardWidth = 30;
  const buryCardHeight = Math.round(buryCardWidth * 1.4);
  const sideBySideFooter = !hasSecondaryFooterAction && hasLeaveAction;
  const reasonLines = estimateWrappedReasonLines(reasonCount, true, width);

  const cardBorder = 4;
  const banner =
    10 +
    12 +
    20 +
    (hasRatingChange ? 19 : 0) +
    (hasPromotion ? 15 : 0) +
    (hasReviewSummary ? 37 : 0);
  const scroll =
    10 +
    (hasScoreSplit ? 62 : 0) +
    (hasBuryCards ? 6 + 2 + 5 + buryCardHeight : 0) +
    (reasonCount > 0 ? 8 + 5 + reasonLines * 14 : 0) +
    (2 + 18 + playerCount * 23);
  const footer =
    11 +
    33 +
    (sideBySideFooter ? 0 : hasFooterSecondary ? 35 : 0);
  const estimatedHeight = cardBorder + banner + scroll + footer;

  return {
    metrics: {
      density: 'ultra',
      padTop,
      padBottom,
      padHorizontal,
      availableCardHeight,
      horizontalBury: true,
      buryCardWidth,
      accuracyDisplay: 'hidden',
      showAccuracyAvatar: false,
      inlineReasons: true,
      sideBySideFooter,
      primaryButtonSize: 'sm',
      avatarSize: 18,
      estimatedHeight,
    },
    requiredHeight: estimatedHeight,
  };
}

/**
 * Pure content-aware density selector for HandResultModal's Summary view.
 * Picks the spaciest density tier whose conservative height estimate (including
 * explicit integer line-heights and a Gecko safety margin) fits within the
 * available modal height without vertical scrolling.
 */
export function computeHandResultLayout(input: HandResultLayoutInput): HandResultLayoutMetrics {
  const candidates: HandResultDensity[] =
    input.width >= 600
      ? ['comfortable', 'compact', 'tight', 'ultra']
      : ['compact', 'tight', 'ultra'];

  const stepDown = Math.max(0, Math.floor(input.densityStepDown ?? 0));
  let selectedIndex = candidates.length - 1;
  for (let i = 0; i < candidates.length; i += 1) {
    const { metrics, requiredHeight } = buildMetricsForDensity(candidates[i], input);
    if (requiredHeight <= metrics.availableCardHeight) {
      selectedIndex = i;
      break;
    }
  }

  const finalIndex = Math.min(candidates.length - 1, selectedIndex + stepDown);
  return buildMetricsForDensity(candidates[finalIndex], input).metrics;
}

/**
 * Formats scoring reasons for Summary rendering, collapsing multiple bullets
 * into a single concise middot-delimited line when space is constrained.
 */
export function formatHandResultReasons(
  reasons: readonly string[],
  inline: boolean,
): string[] {
  if (reasons.length === 0) return [];
  if (inline && reasons.length > 1) {
    return [reasons.join(' · ')];
  }
  return [...reasons];
}

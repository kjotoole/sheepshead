import React, { useMemo, useState } from 'react';
import { LayoutChangeEvent, StyleSheet, View } from 'react-native';
import { DeckColorMode } from '../../engine/types';
import type { ThemePalette } from '../../theme/colors';
import { useThemedStyles } from '../../theme/ThemeContext';
import { SuitText } from '../ui/SuitText';

export interface IllegalPlayTooltipLayout {
  left: number;
  bottom: number;
  maxWidth: number;
  caretLeft: number;
  effectiveWidth: number;
}

const MIN_TOOLTIP_WIDTH = 120;
const CARET_HALF_WIDTH = 6;
const CARET_HEIGHT = 6;
const CARET_EDGE_PADDING = 14;

/**
 * Estimates tooltip width before `onLayout` measures the rendered node to avoid
 * an off-screen flash on the first hovered frame.
 */
export function estimateIllegalPlayTooltipWidth(
  text: string,
  maxTooltipWidth: number,
): number {
  const roughPx = Math.round(text.length * 6.4) + 26;
  return Math.max(
    Math.min(MIN_TOOLTIP_WIDTH, maxTooltipWidth),
    Math.min(maxTooltipWidth, roughPx),
  );
}

/**
 * Clamps a card legality tooltip horizontally inside the table container and
 * aligns its downward pointer caret directly over the hovered card.
 */
export function computeIllegalPlayTooltipLayout(params: {
  containerWidth: number;
  horizontalPad: number;
  anchorCenterX: number;
  anchorBottomOffset: number;
  text: string;
  measuredWidth: number | null;
  maxCapWidth: number;
}): IllegalPlayTooltipLayout {
  const {
    containerWidth,
    horizontalPad,
    anchorCenterX,
    anchorBottomOffset,
    text,
    measuredWidth,
    maxCapWidth,
  } = params;

  const availableWidth = Math.max(MIN_TOOLTIP_WIDTH, containerWidth - horizontalPad * 2);
  const maxAllowedWidth = Math.min(availableWidth, maxCapWidth);
  const effectiveWidth =
    measuredWidth !== null && measuredWidth > 0
      ? Math.min(maxAllowedWidth, measuredWidth)
      : estimateIllegalPlayTooltipWidth(text, maxAllowedWidth);

  const minLeft = horizontalPad;
  const maxLeft = Math.max(minLeft, containerWidth - horizontalPad - effectiveWidth);
  const rawLeft = anchorCenterX - effectiveWidth / 2;
  const left = Math.round(Math.max(minLeft, Math.min(maxLeft, rawLeft)));

  const remainingRight = Math.max(effectiveWidth, containerWidth - horizontalPad - left);
  const maxWidth = Math.min(maxAllowedWidth, remainingRight);

  const rawCaretLeft = anchorCenterX - left;
  const caretMin = Math.min(CARET_EDGE_PADDING, effectiveWidth / 2);
  const caretMax = Math.max(caretMin, effectiveWidth - CARET_EDGE_PADDING);
  const caretLeft = Math.round(Math.max(caretMin, Math.min(caretMax, rawCaretLeft)));

  const bottom = Math.round(Math.max(0, anchorBottomOffset));

  return {
    left,
    bottom,
    maxWidth,
    caretLeft,
    effectiveWidth,
  };
}

interface IllegalPlayTooltipProps {
  reason: string;
  colorMode?: DeckColorMode;
  containerWidth: number;
  horizontalPad: number;
  anchorCenterX: number;
  anchorBottomOffset: number;
  isWide: boolean;
}

export const IllegalPlayTooltip = React.memo(function IllegalPlayTooltip({
  reason,
  colorMode = '4-color',
  containerWidth,
  horizontalPad,
  anchorCenterX,
  anchorBottomOffset,
  isWide,
}: IllegalPlayTooltipProps) {
  const styles = useThemedStyles(createStyles);
  const [measured, setMeasured] = useState<{ text: string; width: number } | null>(null);
  const maxCapWidth = isWide ? 340 : 280;
  const measuredWidth = measured && measured.text === reason ? measured.width : null;

  const layout = useMemo(
    () =>
      computeIllegalPlayTooltipLayout({
        containerWidth,
        horizontalPad,
        anchorCenterX,
        anchorBottomOffset,
        text: reason,
        measuredWidth,
        maxCapWidth,
      }),
    [
      containerWidth,
      horizontalPad,
      anchorCenterX,
      anchorBottomOffset,
      reason,
      measuredWidth,
      maxCapWidth,
    ],
  );

  const handleLayout = (e: LayoutChangeEvent) => {
    const nextW = Math.round(e.nativeEvent.layout.width);
    if (
      nextW > 0 &&
      (!measured || measured.text !== reason || Math.abs(measured.width - nextW) > 1)
    ) {
      setMeasured({ text: reason, width: nextW });
    }
  };

  if (containerWidth <= 0) {
    return null;
  }

  return (
    <View style={styles.overlayLayer} pointerEvents="none">
      <View
        accessible={false}
        style={[
          styles.tooltipAnchor,
          {
            left: layout.left,
            bottom: layout.bottom,
            maxWidth: layout.maxWidth,
          },
        ]}
      >
        <View onLayout={handleLayout} testID="illegal-play-tooltip" style={styles.bubble}>
          <SuitText text={reason} colorMode={colorMode} style={styles.reasonText} />
        </View>
        <View
          style={[
            styles.caretOutline,
            { left: layout.caretLeft - CARET_HALF_WIDTH - 1 },
          ]}
        />
        <View
          style={[
            styles.caretFill,
            { left: layout.caretLeft - CARET_HALF_WIDTH },
          ]}
        />
      </View>
    </View>
  );
});

const createStyles = (THEME: ThemePalette) => StyleSheet.create({
  overlayLayer: {
    ...StyleSheet.absoluteFill,
    zIndex: 60,
    elevation: 20,
  },
  tooltipAnchor: {
    position: 'absolute',
    paddingBottom: CARET_HEIGHT,
  },
  bubble: {
    backgroundColor: THEME.bgDeep,
    borderWidth: 1,
    borderColor: THEME.borderGold,
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 6,
    shadowColor: THEME.shadowColor,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.48,
    shadowRadius: 7,
    elevation: 14,
  },
  reasonText: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 18,
    textAlign: 'center',
  },
  caretOutline: {
    position: 'absolute',
    bottom: 0,
    width: 0,
    height: 0,
    borderLeftWidth: CARET_HALF_WIDTH + 1,
    borderRightWidth: CARET_HALF_WIDTH + 1,
    borderTopWidth: CARET_HEIGHT + 1,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderTopColor: THEME.borderGold,
  },
  caretFill: {
    position: 'absolute',
    bottom: 1,
    width: 0,
    height: 0,
    borderLeftWidth: CARET_HALF_WIDTH,
    borderRightWidth: CARET_HALF_WIDTH,
    borderTopWidth: CARET_HEIGHT,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderTopColor: THEME.bgDeep,
  },
});

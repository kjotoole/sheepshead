import React, { useMemo, useState } from 'react';
import { LayoutChangeEvent, Pressable, StyleSheet, Text, View } from 'react-native';
import { getBanterDurationMs, getBanterMinReadableMs } from '../../engine/banterQueue';
import type { ThemePalette } from '../../theme/colors';
import { useThemedStyles } from '../../theme/ThemeContext';

export { getBanterDurationMs, getBanterMinReadableMs };

export interface RectLayout {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BanterBubbleLayout {
  left: number;
  top: number;
  maxWidth: number;
  caretLeft: number;
  effectiveWidth: number;
}

const MIN_BUBBLE_WIDTH = 104;
const CARET_HALF_WIDTH = 6;
const CARET_EDGE_PADDING = 14;
const BRIDGE_HEIGHT = 6;

/**
 * Estimates a reasonable single/multi-line bubble width before `onLayout` measures
 * the rendered node, preventing any off-screen flash on the first frame.
 */
export function estimateBanterBubbleWidth(text: string, maxBubbleWidth: number): number {
  const quoteLen = text.length + 2; // surrounding curly quotes
  const roughPx = Math.round(quoteLen * 6.5) + 24;
  return Math.max(Math.min(MIN_BUBBLE_WIDTH, maxBubbleWidth), Math.min(maxBubbleWidth, roughPx));
}

/**
 * Clamps a speech bubble horizontally inside the table container and aligns its
 * upward pointer caret directly under the speaking bot's seat badge.
 */
export function computeBanterBubbleLayout(params: {
  containerWidth: number;
  horizontalPad: number;
  anchorCenterX: number;
  anchorBottomY: number;
  text: string;
  measuredWidth: number | null;
  maxCapWidth: number;
}): BanterBubbleLayout {
  const {
    containerWidth,
    horizontalPad,
    anchorCenterX,
    anchorBottomY,
    text,
    measuredWidth,
    maxCapWidth,
  } = params;

  const availableWidth = Math.max(MIN_BUBBLE_WIDTH, containerWidth - horizontalPad * 2);
  const maxAllowedWidth = Math.min(availableWidth, maxCapWidth);
  const effectiveWidth =
    measuredWidth !== null && measuredWidth > 0
      ? Math.min(maxAllowedWidth, measuredWidth)
      : estimateBanterBubbleWidth(text, maxAllowedWidth);

  const minLeft = horizontalPad;
  const maxLeft = Math.max(minLeft, containerWidth - horizontalPad - effectiveWidth);
  const rawLeft = anchorCenterX - effectiveWidth / 2;
  const left = Math.round(Math.max(minLeft, Math.min(maxLeft, rawLeft)));

  // Cap rendered maxWidth to remaining space on the right so even before `onLayout`
  // updates `measuredWidth`, the bubble physically cannot overflow the right edge.
  const remainingRight = Math.max(effectiveWidth, containerWidth - horizontalPad - left);
  const maxWidth = Math.min(maxAllowedWidth, remainingRight);

  const rawCaretLeft = anchorCenterX - left;
  const caretMin = Math.min(CARET_EDGE_PADDING, effectiveWidth / 2);
  const caretMax = Math.max(caretMin, effectiveWidth - CARET_EDGE_PADDING);
  const caretLeft = Math.round(Math.max(caretMin, Math.min(caretMax, rawCaretLeft)));

  return {
    left,
    top: Math.round(anchorBottomY),
    maxWidth,
    caretLeft,
    effectiveWidth,
  };
}

interface BotBanterBubbleProps {
  text: string;
  speakerName?: string;
  showSpeakerName?: boolean;
  containerWidth: number;
  horizontalPad: number;
  anchorCenterX: number;
  anchorBottomY: number;
  isWide: boolean;
  compactMode: boolean;
  isExpanded: boolean;
  isHovered: boolean;
  onHoverChange: (hovered: boolean) => void;
  onPress: () => void;
}

export const BotBanterBubble = React.memo(function BotBanterBubble({
  text,
  speakerName,
  showSpeakerName = false,
  containerWidth,
  horizontalPad,
  anchorCenterX,
  anchorBottomY,
  isWide,
  compactMode,
  isExpanded,
  isHovered,
  onHoverChange,
  onPress,
}: BotBanterBubbleProps) {
  const styles = useThemedStyles(createStyles);
  const [measured, setMeasured] = useState<{ text: string; width: number } | null>(null);

  const maxCapWidth = isWide ? 440 : 380;
  const isClamped = compactMode && !isExpanded && !isHovered;

  // Approximate chars fitting in 2 lines to show a subtle expand cue only when needed.
  const approxBubbleWidth = Math.max(
    MIN_BUBBLE_WIDTH,
    Math.min(containerWidth - horizontalPad * 2, maxCapWidth),
  );
  const charsPerLine = Math.max(18, Math.floor((approxBubbleWidth - 22) / 6.3));
  const likelyTruncated = isClamped && text.length + 2 > charsPerLine * 2 - 4;

  const measuredWidth =
    measured && measured.text === text ? measured.width : null;

  const layout = useMemo(
    () =>
      computeBanterBubbleLayout({
        containerWidth,
        horizontalPad,
        anchorCenterX,
        anchorBottomY,
        text,
        measuredWidth,
        maxCapWidth,
      }),
    [
      containerWidth,
      horizontalPad,
      anchorCenterX,
      anchorBottomY,
      text,
      measuredWidth,
      maxCapWidth,
    ],
  );

  const handleLayout = (e: LayoutChangeEvent) => {
    const nextW = Math.round(e.nativeEvent.layout.width);
    if (nextW > 0 && (!measured || measured.text !== text || Math.abs(measured.width - nextW) > 1)) {
      setMeasured({ text, width: nextW });
    }
  };

  return (
    <View style={styles.overlayLayer} pointerEvents="box-none">
      <Pressable
        onPress={onPress}
        onHoverIn={() => onHoverChange(true)}
        onHoverOut={() => onHoverChange(false)}
        accessibilityRole="button"
        accessibilityLabel={
          speakerName
            ? `${speakerName} says: ${text}. ${isClamped ? 'Tap or hover to expand.' : 'Tap to dismiss.'}`
            : `${text}. ${isClamped ? 'Tap or hover to expand.' : 'Tap to dismiss.'}`
        }
        style={[
          styles.bubbleAnchor,
          {
            left: layout.left,
            top: layout.top,
            maxWidth: layout.maxWidth,
          },
        ]}
      >
        {/* Invisible top bridge keeps hover active while moving from seat badge to bubble */}
        <View style={styles.caretBridge}>
          <View
            style={[
              styles.caretOutline,
              isHovered && styles.caretOutlineHovered,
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

        <View
          onLayout={handleLayout}
          style={[
            styles.bubble,
            isClamped && styles.bubbleCompact,
            (isHovered || isExpanded) && styles.bubbleActive,
          ]}
        >
          {showSpeakerName && speakerName ? (
            <Text style={styles.speakerLabel} numberOfLines={1}>
              {speakerName}
            </Text>
          ) : null}
          <Text
            style={[styles.banterText, isClamped && styles.banterTextCompact]}
            numberOfLines={isClamped ? 2 : undefined}
          >
            “{text}”
          </Text>
          {likelyTruncated ? (
            <Text style={styles.moreHint}>hover or tap for full</Text>
          ) : null}
        </View>
      </Pressable>
    </View>
  );
});

const createStyles = (THEME: ThemePalette) => StyleSheet.create({
  overlayLayer: {
    ...StyleSheet.absoluteFill,
    zIndex: 50,
    elevation: 16,
  },
  bubbleAnchor: {
    position: 'absolute',
    paddingTop: BRIDGE_HEIGHT,
  },
  caretBridge: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: BRIDGE_HEIGHT + 1,
  },
  caretOutline: {
    position: 'absolute',
    bottom: 0,
    width: 0,
    height: 0,
    borderLeftWidth: CARET_HALF_WIDTH + 1,
    borderRightWidth: CARET_HALF_WIDTH + 1,
    borderBottomWidth: BRIDGE_HEIGHT + 1,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderBottomColor: THEME.surfaceLightBorder,
  },
  caretOutlineHovered: {
    borderBottomColor: THEME.borderGold,
  },
  caretFill: {
    position: 'absolute',
    bottom: -1,
    width: 0,
    height: 0,
    borderLeftWidth: CARET_HALF_WIDTH,
    borderRightWidth: CARET_HALF_WIDTH,
    borderBottomWidth: BRIDGE_HEIGHT,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderBottomColor: THEME.surfaceLight,
  },
  bubble: {
    backgroundColor: THEME.surfaceLight,
    borderWidth: 1,
    borderColor: THEME.surfaceLightBorder,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    shadowColor: THEME.shadowColor,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.32,
    shadowRadius: 6,
    elevation: 12,
  },
  bubbleCompact: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 9,
  },
  bubbleActive: {
    borderColor: THEME.borderGold,
    shadowOpacity: 0.42,
    shadowRadius: 8,
  },
  speakerLabel: {
    color: THEME.textMutedOnLight,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.3,
    textTransform: 'uppercase',
    marginBottom: 1,
    textAlign: 'center',
  },
  banterText: {
    color: THEME.textOnLight,
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 17.5,
    textAlign: 'center',
  },
  banterTextCompact: {
    fontSize: 12,
    lineHeight: 16,
  },
  moreHint: {
    color: THEME.textMutedOnLight,
    fontSize: 10.5,
    fontWeight: '700',
    fontStyle: 'italic',
    textAlign: 'center',
    marginTop: 1,
  },
});

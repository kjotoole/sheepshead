import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { getDarkSurfaceSuitColors } from '../../engine/cards';
import {
  AdviceBadge,
  AdviceSuggestion,
  CoachAssistMode,
  DeckColorMode,
  MoveReviewEntry,
} from '../../engine/types';
import { THEME } from '../../theme/colors';
import { PlayerAvatar } from '../avatars/PlayerAvatar';
import { SuitText } from '../ui/SuitText';
import { MoveBadge } from './MoveBadge';

interface AdviceBannerProps {
  advice: AdviceSuggestion | null;
  coachMode?: CoachAssistMode;
  colorMode?: DeckColorMode;
  lastReview?: MoveReviewEntry | null;
  isHumanTurn?: boolean;
  hintRequested?: boolean;
  onRequestHint?: () => void;
  onApply?: () => void;
  onDisableTips?: () => void;
  compact?: boolean;
  tight?: boolean;
  hideAvatar?: boolean;
}

function getBadgeStyle(
  tone: AdviceBadge['tone'],
  colorMode: DeckColorMode,
): { bg: string; border: string; text: string } {
  const suitPalette = getDarkSurfaceSuitColors(colorMode);
  if (tone === 'clubs') {
    const c = suitPalette.clubs;
    return {
      bg: colorMode === '4-color' ? 'rgba(74, 222, 128, 0.14)' : 'rgba(226, 232, 240, 0.12)',
      border: colorMode === '4-color' ? 'rgba(74, 222, 128, 0.45)' : 'rgba(226, 232, 240, 0.35)',
      text: c,
    };
  }
  if (tone === 'spades') {
    return {
      bg: 'rgba(226, 232, 240, 0.12)',
      border: 'rgba(226, 232, 240, 0.35)',
      text: suitPalette.spades,
    };
  }
  if (tone === 'hearts') {
    return {
      bg: 'rgba(248, 113, 113, 0.14)',
      border: 'rgba(248, 113, 113, 0.45)',
      text: suitPalette.hearts,
    };
  }
  if (tone === 'diamonds') {
    return {
      bg: colorMode === '4-color' ? 'rgba(96, 165, 250, 0.16)' : 'rgba(248, 113, 113, 0.14)',
      border: colorMode === '4-color' ? 'rgba(96, 165, 250, 0.45)' : 'rgba(248, 113, 113, 0.45)',
      text: suitPalette.diamonds,
    };
  }
  if (tone === 'trump') {
    return {
      bg: 'rgba(247, 198, 49, 0.15)',
      border: 'rgba(247, 198, 49, 0.45)',
      text: THEME.goldLight,
    };
  }
  return {
    bg: THEME.bgInset,
    border: THEME.borderSubtle,
    text: THEME.textSecondary,
  };
}

function trimHeadlinePrefix(headline: string): string {
  return headline.replace(/^(?:Recommended|Suggested (?:Bury|Call)):\s*/i, '');
}

export const CoachPanel = React.memo(function CoachPanel({
  advice,
  coachMode = 'coach',
  colorMode = '4-color',
  lastReview = null,
  isHumanTurn = false,
  hintRequested = false,
  onRequestHint,
  onApply,
  compact = false,
  tight = false,
  hideAvatar = false,
}: AdviceBannerProps) {
  // State 1: Live Coach Advice shown (either Coach auto mode or Hints mode after tapping Ask Coach)
  if (advice) {
    const cleanHeadline = trimHeadlinePrefix(advice.headline);
    const showBadges = !tight && advice.badges && advice.badges.length > 0;
    return (
      <View style={[styles.wrap, compact && styles.wrapCompact]}>
        {!hideAvatar && (
          <PlayerAvatar
            avatarId="coach"
            size={tight ? 32 : compact ? 36 : 42}
            badge={compact || tight ? undefined : 'COACH'}
          />
        )}

        <View style={[styles.bubble, compact && styles.bubbleCompact, tight && styles.bubbleTight]}>
          <View style={styles.headerRow}>
            <View style={styles.titleWrap}>
              {advice.tacticTag && !tight ? (
                <View style={styles.tagPill}>
                  <Text style={styles.tagText}>{advice.tacticTag.toUpperCase()}</Text>
                </View>
              ) : null}
              <SuitText
                text={cleanHeadline}
                colorMode={colorMode}
                style={[styles.headline, tight && styles.headlineTight]}
                numberOfLines={1}
              />
            </View>
            {onApply && advice.recommendedAction && (
              <Pressable
                onPress={onApply}
                accessibilityRole="button"
                accessibilityLabel={`Play recommended move: ${cleanHeadline}`}
                style={({ pressed }) => [styles.applyBtn, pressed && styles.btnPressed]}
              >
                <Text style={styles.applyText}>Play Best</Text>
              </Pressable>
            )}
          </View>

          {showBadges && (
            <View style={styles.badgesRow}>
              {advice.badges!.map((b, idx) => {
                const badgeStyle = getBadgeStyle(b.tone, colorMode);
                return (
                  <View
                    key={`${b.label}-${idx}`}
                    style={[
                      styles.infoChip,
                      { backgroundColor: badgeStyle.bg, borderColor: badgeStyle.border },
                    ]}
                  >
                    <Text style={[styles.infoChipText, { color: badgeStyle.text }]}>
                      {b.label}
                    </Text>
                  </View>
                );
              })}
            </View>
          )}

          <SuitText
            text={advice.detail}
            colorMode={colorMode}
            style={[styles.detail, compact && styles.detailCompact, tight && styles.detailTight]}
            numberOfLines={tight ? 1 : compact ? 2 : 3}
          />
        </View>
      </View>
    );
  }

  // State 2: Hints-on-demand prompt while waiting on human turn
  if (coachMode === 'hints' && isHumanTurn && !hintRequested) {
    return (
      <View style={[styles.wrap, compact && styles.wrapCompact]}>
        {!hideAvatar && <PlayerAvatar avatarId="coach" size={tight ? 30 : compact ? 34 : 38} />}
        <View style={[styles.bubble, styles.bubbleCompact, styles.promptRow]}>
          <View style={styles.promptLeft}>
            {lastReview ? (
              <>
                <MoveBadge classification={lastReview.classification} size="sm" />
                <SuitText
                  text={`Last: ${lastReview.playerActionLabel}`}
                  colorMode={colorMode}
                  style={styles.promptText}
                  numberOfLines={1}
                />
              </>
            ) : (
              <Text style={styles.promptText} numberOfLines={1}>
                Coach ready for a hint.
              </Text>
            )}
          </View>
          {onRequestHint && (
            <Pressable
              onPress={onRequestHint}
              accessibilityRole="button"
              accessibilityLabel="Ask Coach for a hint"
              style={({ pressed }) => [styles.hintBtn, pressed && styles.btnPressed]}
            >
              <Text style={styles.hintBtnText}>Ask Coach</Text>
            </Pressable>
          )}
        </View>
      </View>
    );
  }

  // State 3: Immediate post-move Coach feedback while bots act
  if (lastReview && coachMode !== 'challenge') {
    return (
      <View style={[styles.wrap, compact && styles.wrapCompact]}>
        {!hideAvatar && <PlayerAvatar avatarId="coach" size={tight ? 30 : compact ? 34 : 38} />}
        <View style={[styles.bubble, compact && styles.bubbleCompact, tight && styles.bubbleTight]}>
          <View style={styles.headerRow}>
            <View style={styles.titleWrap}>
              <MoveBadge classification={lastReview.classification} showLabel size="sm" />
              <SuitText
                text={lastReview.playerActionLabel}
                colorMode={colorMode}
                style={[styles.headline, tight && styles.headlineTight]}
                numberOfLines={1}
              />
            </View>
          </View>
          <SuitText
            text={lastReview.coachComment}
            colorMode={colorMode}
            style={[styles.detail, compact && styles.detailCompact]}
            numberOfLines={tight ? 1 : 2}
          />
        </View>
      </View>
    );
  }

  return null;
});

export const AdviceBanner = CoachPanel;

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 6,
    maxWidth: 820,
    width: '100%',
    alignSelf: 'center',
    paddingHorizontal: 10,
  },
  wrapCompact: {
    gap: 7,
    marginBottom: 0,
    paddingHorizontal: 6,
  },
  bubble: {
    flex: 1,
    minWidth: 0,
    backgroundColor: THEME.bgCard,
    borderWidth: 1.5,
    borderColor: THEME.borderStrong,
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  bubbleCompact: {
    paddingHorizontal: 9,
    paddingVertical: 4.5,
    borderRadius: 10,
  },
  bubbleTight: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  promptRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  promptLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  promptText: {
    color: THEME.textSecondary,
    fontSize: 12,
    fontWeight: '600',
    flexShrink: 1,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  titleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'nowrap',
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  tagPill: {
    backgroundColor: 'rgba(27, 173, 166, 0.2)',
    borderWidth: 1,
    borderColor: THEME.coachTeal,
    paddingHorizontal: 5.5,
    paddingVertical: 1,
    borderRadius: 5,
  },
  tagText: {
    color: '#5EEAD4',
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 0.4,
  },
  headline: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '800',
    flexShrink: 1,
  },
  headlineTight: {
    fontSize: 12,
  },
  badgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
    marginTop: 4,
  },
  infoChip: {
    borderWidth: 1,
    borderRadius: 5,
    paddingHorizontal: 5.5,
    paddingVertical: 1,
  },
  infoChipText: {
    fontSize: 10.5,
    fontWeight: '800',
  },
  detail: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 16,
    marginTop: 3,
  },
  detailCompact: {
    fontSize: 11,
    lineHeight: 14.5,
    marginTop: 2,
  },
  detailTight: {
    fontSize: 10.5,
    lineHeight: 13.5,
    marginTop: 1,
  },
  applyBtn: {
    backgroundColor: THEME.chessGreen,
    borderBottomWidth: 2,
    borderBottomColor: THEME.chessGreenDark,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6,
    flexShrink: 0,
  },
  applyText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '900',
  },
  hintBtn: {
    backgroundColor: THEME.coachTeal,
    borderBottomWidth: 2,
    borderBottomColor: '#127A75',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6,
    flexShrink: 0,
  },
  hintBtnText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '900',
  },
  btnPressed: {
    opacity: 0.85,
  },
});

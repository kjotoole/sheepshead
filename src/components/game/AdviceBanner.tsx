import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { getSurfaceSuitColors } from '../../engine/cards';
import {
  AdviceBadge,
  AdviceSuggestion,
  CoachAssistMode,
  DeckColorMode,
  MoveReviewEntry,
  ResolvedTheme,
} from '../../engine/types';
import type { ThemePalette } from '../../theme/colors';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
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
  untruncated?: boolean;
}

function getBadgeStyle(
  tone: AdviceBadge['tone'],
  colorMode: DeckColorMode,
  THEME: ThemePalette,
  resolvedTheme: ResolvedTheme,
): { bg: string; border: string; text: string } {
  const suitPalette = getSurfaceSuitColors(colorMode, resolvedTheme);
  if (tone === 'clubs') {
    const c = suitPalette.clubs;
    return {
      bg: colorMode === '4-color' ? THEME.accentEmeraldSubtle : THEME.neutralTintBg,
      border: colorMode === '4-color' ? THEME.accentEmeraldBorder : THEME.neutralTintBorder,
      text: c,
    };
  }
  if (tone === 'spades') {
    return {
      bg: THEME.neutralTintBg,
      border: THEME.neutralTintBorder,
      text: suitPalette.spades,
    };
  }
  if (tone === 'hearts') {
    return {
      bg: THEME.dangerSubtle,
      border: THEME.dangerBorder,
      text: suitPalette.hearts,
    };
  }
  if (tone === 'diamonds') {
    return {
      bg: colorMode === '4-color' ? THEME.infoSubtle : THEME.dangerSubtle,
      border: colorMode === '4-color' ? THEME.infoBorder : THEME.dangerBorder,
      text: suitPalette.diamonds,
    };
  }
  if (tone === 'trump') {
    return {
      bg: THEME.goldSubtle,
      border: THEME.borderGold,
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
  untruncated = false,
}: AdviceBannerProps) {
  const { theme, resolvedTheme } = useTheme();
  const styles = useThemedStyles(createStyles);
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
            <View style={[styles.titleWrap, untruncated && styles.titleWrapUntruncated]}>
              {advice.tacticTag && !tight ? (
                <View style={styles.tagPill}>
                  <Text style={styles.tagText}>{advice.tacticTag.toUpperCase()}</Text>
                </View>
              ) : null}
              <SuitText
                text={cleanHeadline}
                colorMode={colorMode}
                style={[styles.headline, tight && styles.headlineTight]}
                numberOfLines={untruncated ? undefined : 1}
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
                const badgeStyle = getBadgeStyle(b.tone, colorMode, theme, resolvedTheme);
                return (
                  <View
                    key={`${b.label}-${idx}`}
                    style={[
                      styles.infoChip,
                      { backgroundColor: badgeStyle.bg, borderColor: badgeStyle.border },
                    ]}
                  >
                    <SuitText
                      text={b.label}
                      colorMode={colorMode}
                      surface="inherit"
                      style={[styles.infoChipText, { color: badgeStyle.text }]}
                    />
                  </View>
                );
              })}
            </View>
          )}

          <SuitText
            text={advice.detail}
            colorMode={colorMode}
            style={[styles.detail, compact && styles.detailCompact, tight && styles.detailTight]}
            numberOfLines={untruncated ? undefined : tight ? 1 : compact ? 2 : 3}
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
            <View style={[styles.titleWrap, untruncated && styles.titleWrapUntruncated]}>
              <MoveBadge classification={lastReview.classification} showLabel size="sm" />
              <SuitText
                text={lastReview.playerActionLabel}
                colorMode={colorMode}
                style={[styles.headline, tight && styles.headlineTight]}
                numberOfLines={untruncated ? undefined : 1}
              />
            </View>
          </View>
          <SuitText
            text={lastReview.coachComment}
            colorMode={colorMode}
            style={[styles.detail, compact && styles.detailCompact]}
            numberOfLines={untruncated ? undefined : tight ? 1 : 2}
          />
        </View>
      </View>
    );
  }

  return null;
});

export const AdviceBanner = CoachPanel;

const createStyles = (THEME: ThemePalette) => StyleSheet.create({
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
    fontSize: 13,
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
  titleWrapUntruncated: {
    flexWrap: 'wrap',
  },
  tagPill: {
    backgroundColor: THEME.coachSubtle,
    borderWidth: 1,
    borderColor: THEME.coachTeal,
    paddingHorizontal: 5.5,
    paddingVertical: 1,
    borderRadius: 5,
  },
  tagText: {
    color: THEME.coachTealText,
    fontSize: 10.5,
    fontWeight: '900',
    letterSpacing: 0.4,
  },
  headline: {
    color: THEME.textPrimary,
    fontSize: 13.5,
    fontWeight: '800',
    flexShrink: 1,
  },
  headlineTight: {
    fontSize: 12.5,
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
    fontSize: 11.5,
    fontWeight: '800',
  },
  detail: {
    color: THEME.textSecondary,
    fontSize: 13,
    lineHeight: 17.5,
    marginTop: 3,
  },
  detailCompact: {
    fontSize: 12,
    lineHeight: 16,
    marginTop: 2,
  },
  detailTight: {
    fontSize: 11.5,
    lineHeight: 15,
    marginTop: 1,
  },
  applyBtn: {
    backgroundColor: THEME.actionPrimary,
    borderBottomWidth: 2,
    borderBottomColor: THEME.actionPrimaryLip,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6,
    flexShrink: 0,
  },
  applyText: {
    color: THEME.textOnAccent,
    fontSize: 12,
    fontWeight: '900',
  },
  hintBtn: {
    backgroundColor: THEME.coachAction,
    borderBottomWidth: 2,
    borderBottomColor: THEME.coachActionLip,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6,
    flexShrink: 0,
  },
  hintBtnText: {
    color: THEME.textOnAccent,
    fontSize: 12,
    fontWeight: '900',
  },
  btnPressed: {
    opacity: 0.85,
  },
});

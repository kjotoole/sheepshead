import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { AcademyCheckpoint } from '../../engine/academy';
import type { AdviceSuggestion, DeckColorMode, MoveReviewEntry } from '../../engine/types';
import type { ThemePalette } from '../../theme/colors';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import { PlayerAvatar } from '../avatars/PlayerAvatar';
import { SheepsheadIcon } from '../ui/SheepsheadIcon';
import { SuitText } from '../ui/SuitText';
import { CoachPanel } from './AdviceBanner';

export interface AcademyCoachFeedback {
  ok: boolean;
  text: string;
}

interface AcademyCoachPanelProps {
  checkpoint: AcademyCheckpoint | null;
  feedback: AcademyCoachFeedback | null;
  postTrickNote: string | null;
  guidedMode: boolean;
  allCheckpointsPassed: boolean;
  fallbackAdvice: AdviceSuggestion | null;
  fallbackLastReview: MoveReviewEntry | null;
  colorMode: DeckColorMode;
  isHumanTurn: boolean;
  onOpenGuide: () => void;
  compact?: boolean;
  tight?: boolean;
  hideAvatar?: boolean;
}

export const AcademyCoachPanel = React.memo(function AcademyCoachPanel({
  checkpoint,
  feedback,
  postTrickNote,
  guidedMode,
  allCheckpointsPassed,
  fallbackAdvice,
  fallbackLastReview,
  colorMode,
  isHumanTurn,
  onOpenGuide,
  compact = false,
  tight = false,
  hideAvatar = false,
}: AcademyCoachPanelProps) {
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);

  // State 1: Wrong-move gentle nudge in Guided Mode
  if (feedback && !feedback.ok && checkpoint) {
    return (
      <View
        key="academy-state-warn"
        role="status"
        aria-live="polite"
        accessibilityLiveRegion="polite"
        testID="academy-coach-panel"
        style={[styles.wrap, compact && styles.wrapCompact]}
      >
        {!hideAvatar && <PlayerAvatar avatarId="coach" size={tight ? 32 : compact ? 36 : 42} />}
        <View
          style={[
            styles.bubble,
            styles.bubbleWarn,
            compact && styles.bubbleCompact,
            tight && styles.bubbleTight,
          ]}
        >
          {compact ? (
            <>
              <View style={styles.metaRow}>
                <View style={styles.warnPill}>
                  <Text style={styles.warnPillText}>TRY AGAIN</Text>
                </View>
                {!tight && (
                  <Pressable
                    key="academy-open-guide-warn"
                    onPress={onOpenGuide}
                    accessibilityRole="button"
                    accessibilityLabel="Open lesson guide"
                    style={({ pressed }) => [styles.guideBtn, pressed && styles.btnPressed]}
                  >
                    <Text style={styles.guideBtnText}>Guide</Text>
                  </Pressable>
                )}
              </View>
              <SuitText
                text={checkpoint.headline}
                colorMode={colorMode}
                style={[styles.headline, tight && styles.headlineTight]}
              />
            </>
          ) : (
            <View style={styles.headerRow}>
              <View style={styles.titleWrap}>
                <View style={styles.warnPill}>
                  <Text style={styles.warnPillText}>TRY AGAIN</Text>
                </View>
                <SuitText
                  text={checkpoint.headline}
                  colorMode={colorMode}
                  style={styles.headline}
                />
              </View>
              <Pressable
                key="academy-open-guide-warn"
                onPress={onOpenGuide}
                accessibilityRole="button"
                accessibilityLabel="Open lesson guide"
                style={({ pressed }) => [styles.guideBtn, pressed && styles.btnPressed]}
              >
                <Text style={styles.guideBtnText}>Guide</Text>
              </Pressable>
            </View>
          )}
          <SuitText
            text={feedback.text}
            colorMode={colorMode}
            style={[styles.detail, styles.detailWarn, compact && styles.detailCompact]}
          />
        </View>
      </View>
    );
  }

  // State 2: Active scripted checkpoint coaching
  if (checkpoint && isHumanTurn && guidedMode) {
    return (
      <View
        key="academy-state-active"
        testID="academy-coach-panel"
        style={[styles.wrap, compact && styles.wrapCompact]}
      >
        {!hideAvatar && (
          <PlayerAvatar
            avatarId="coach"
            size={tight ? 32 : compact ? 36 : 42}
            badge={compact || tight ? undefined : 'COACH'}
          />
        )}
        <View
          style={[
            styles.bubble,
            styles.bubbleActive,
            compact && styles.bubbleCompact,
            tight && styles.bubbleTight,
          ]}
        >
          {compact ? (
            <>
              <View style={styles.metaRow}>
                <View style={styles.tagPill}>
                  <Text style={styles.tagText}>{checkpoint.tacticTag}</Text>
                </View>
                {!tight && (
                  <Pressable
                    key="academy-open-guide-active"
                    onPress={onOpenGuide}
                    accessibilityRole="button"
                    accessibilityLabel="Open lesson guide"
                    style={({ pressed }) => [styles.guideBtn, pressed && styles.btnPressed]}
                  >
                    <Text style={styles.guideBtnText}>Guide</Text>
                  </Pressable>
                )}
              </View>
              <SuitText
                text={checkpoint.headline}
                colorMode={colorMode}
                style={[styles.headline, tight && styles.headlineTight]}
              />
            </>
          ) : (
            <View style={styles.headerRow}>
              <View style={styles.titleWrap}>
                <View style={styles.tagPill}>
                  <Text style={styles.tagText}>{checkpoint.tacticTag}</Text>
                </View>
                <SuitText
                  text={checkpoint.headline}
                  colorMode={colorMode}
                  style={styles.headline}
                />
              </View>
              <Pressable
                key="academy-open-guide-active"
                onPress={onOpenGuide}
                accessibilityRole="button"
                accessibilityLabel="Open lesson guide"
                style={({ pressed }) => [styles.guideBtn, pressed && styles.btnPressed]}
              >
                <Text style={styles.guideBtnText}>Guide</Text>
              </Pressable>
            </View>
          )}
          <SuitText
            text={checkpoint.why}
            colorMode={colorMode}
            style={[styles.detail, compact && styles.detailCompact]}
          />
        </View>
      </View>
    );
  }

  // State 3: Success feedback / post-trick takeaway while waiting or advancing
  if (postTrickNote || (feedback && feedback.ok)) {
    const noteText = feedback?.ok ? feedback.text : postTrickNote ?? '';
    return (
      <View
        key="academy-state-success"
        role="status"
        aria-live="polite"
        accessibilityLiveRegion="polite"
        testID="academy-coach-panel"
        style={[styles.wrap, compact && styles.wrapCompact]}
      >
        {!hideAvatar && <PlayerAvatar avatarId="coach" size={tight ? 32 : compact ? 36 : 42} />}
        <View
          style={[
            styles.bubble,
            styles.bubbleSuccess,
            compact && styles.bubbleCompact,
            tight && styles.bubbleTight,
          ]}
        >
          {compact ? (
            <>
              <View style={styles.metaRow}>
                <View style={styles.successPill}>
                  {feedback?.ok ? (
                    <SheepsheadIcon
                      name="check"
                      size={11}
                      color={THEME.accentEmeraldText}
                      decorative
                    />
                  ) : null}
                  <Text style={styles.successPillText}>
                    {feedback?.ok ? 'GREAT MOVE' : 'COACH NOTE'}
                  </Text>
                </View>
                {!tight && (
                  <Pressable
                    key="academy-open-guide-success"
                    onPress={onOpenGuide}
                    accessibilityRole="button"
                    accessibilityLabel="Open lesson guide"
                    style={({ pressed }) => [styles.guideBtn, pressed && styles.btnPressed]}
                  >
                    <Text style={styles.guideBtnText}>Guide</Text>
                  </Pressable>
                )}
              </View>
              <Text style={[styles.headline, tight && styles.headlineTight]}>
                {allCheckpointsPassed ? 'Play out the rest of the hand!' : 'Watch how the trick unfolds'}
              </Text>
            </>
          ) : (
            <View style={styles.headerRow}>
              <View style={styles.titleWrap}>
                <View style={styles.successPill}>
                  {feedback?.ok ? (
                    <SheepsheadIcon
                      name="check"
                      size={11}
                      color={THEME.accentEmeraldText}
                      decorative
                    />
                  ) : null}
                  <Text style={styles.successPillText}>
                    {feedback?.ok ? 'GREAT MOVE' : 'COACH NOTE'}
                  </Text>
                </View>
                <Text style={styles.headline}>
                  {allCheckpointsPassed ? 'Play out the rest of the hand!' : 'Watch how the trick unfolds'}
                </Text>
              </View>
              <Pressable
                key="academy-open-guide-success"
                onPress={onOpenGuide}
                accessibilityRole="button"
                accessibilityLabel="Open lesson guide"
                style={({ pressed }) => [styles.guideBtn, pressed && styles.btnPressed]}
              >
                <Text style={styles.guideBtnText}>Guide</Text>
              </Pressable>
            </View>
          )}
          <SuitText
            text={noteText}
            colorMode={colorMode}
            style={[styles.detail, compact && styles.detailCompact]}
          />
        </View>
      </View>
    );
  }

  // State 4: Remaining unscripted turns fall back to live CoachPanel
  if (fallbackAdvice || fallbackLastReview) {
    return (
      <View testID="academy-coach-panel" style={styles.fallbackWrap}>
        <CoachPanel
          advice={fallbackAdvice}
          coachMode="coach"
          colorMode={colorMode}
          lastReview={fallbackLastReview}
          isHumanTurn={isHumanTurn}
          compact={compact}
          tight={tight}
          hideAvatar={hideAvatar}
          untruncated
        />
      </View>
    );
  }

  // State 5: Calm waiting prompt while bots play out the scripted lead
  return (
    <View
      key="academy-state-wait"
      testID="academy-coach-panel"
      style={[styles.wrap, compact && styles.wrapCompact]}
    >
      {!hideAvatar && <PlayerAvatar avatarId="coach" size={tight ? 30 : compact ? 34 : 38} />}
      <View style={[styles.bubble, compact && styles.bubbleCompact, styles.waitRow]}>
        <Text style={styles.waitText}>
          {guidedMode
            ? 'Watch the cards hit the felt—Coach will pause at your next teaching moment.'
            : 'Free Play mode: play freely and tap Guide anytime for the lesson notes.'}
        </Text>
        <Pressable
          key="academy-open-guide-wait"
          onPress={onOpenGuide}
          accessibilityRole="button"
          accessibilityLabel="Open lesson guide"
          style={({ pressed }) => [styles.guideBtn, pressed && styles.btnPressed]}
        >
          <Text style={styles.guideBtnText}>Guide</Text>
        </Pressable>
      </View>
    </View>
  );
});

const createStyles = (THEME: ThemePalette) =>
  StyleSheet.create({
    fallbackWrap: {
      width: '100%',
    },
    wrap: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      maxWidth: 820,
      width: '100%',
      alignSelf: 'center',
      paddingHorizontal: 10,
    },
    wrapCompact: {
      gap: 7,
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
    bubbleActive: {
      borderColor: THEME.coachTeal,
    },
    bubbleSuccess: {
      borderColor: THEME.accentEmerald,
    },
    bubbleWarn: {
      borderColor: THEME.gold,
      backgroundColor: THEME.goldSubtle,
    },
    bubbleCompact: {
      paddingHorizontal: 9,
      paddingVertical: 5,
      borderRadius: 10,
    },
    bubbleTight: {
      paddingHorizontal: 8,
      paddingVertical: 4,
    },
    metaRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: 6,
      marginBottom: 2,
    },
    headerRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
      gap: 8,
    },
    titleWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 6,
      flex: 1,
      minWidth: 0,
    },
    tagPill: {
      backgroundColor: THEME.coachSubtle,
      borderWidth: 1,
      borderColor: THEME.coachTeal,
      paddingHorizontal: 5.5,
      paddingVertical: 1,
      borderRadius: 5,
      flexShrink: 0,
    },
    tagText: {
      color: THEME.coachTealText,
      fontSize: 10.5,
      fontWeight: '900',
      letterSpacing: 0.4,
    },
    successPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      backgroundColor: THEME.accentEmeraldSubtleStrong,
      borderWidth: 1,
      borderColor: THEME.accentEmerald,
      paddingHorizontal: 6,
      paddingVertical: 1,
      borderRadius: 5,
      flexShrink: 0,
    },
    successPillText: {
      color: THEME.accentEmeraldText,
      fontSize: 10.5,
      fontWeight: '900',
      letterSpacing: 0.4,
    },
    warnPill: {
      backgroundColor: THEME.goldAction,
      paddingHorizontal: 6,
      paddingVertical: 1,
      borderRadius: 5,
      flexShrink: 0,
    },
    warnPillText: {
      color: THEME.textOnGold,
      fontSize: 10.5,
      fontWeight: '900',
      letterSpacing: 0.4,
    },
    headline: {
      color: THEME.textPrimary,
      fontSize: 13.5,
      fontWeight: '800',
    },
    headlineTight: {
      fontSize: 12.5,
    },
    detail: {
      color: THEME.textSecondary,
      fontSize: 12.5,
      lineHeight: 16.5,
      marginTop: 2.5,
    },
    detailWarn: {
      color: THEME.textPrimary,
    },
    detailCompact: {
      fontSize: 12,
      lineHeight: 15.5,
      marginTop: 2,
    },
    guideBtn: {
      backgroundColor: THEME.bgInset,
      borderWidth: 1,
      borderColor: THEME.borderStrong,
      paddingHorizontal: 8,
      paddingVertical: 3,
      minHeight: 26,
      minWidth: 28,
      justifyContent: 'center',
      alignItems: 'center',
      borderRadius: 6,
      flexShrink: 0,
    },
    guideBtnText: {
      color: THEME.textPrimary,
      fontSize: 11.5,
      fontWeight: '800',
    },
    waitRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    waitText: {
      color: THEME.textSecondary,
      fontSize: 12.5,
      lineHeight: 16.5,
      fontWeight: '600',
      flex: 1,
    },
    btnPressed: {
      opacity: 0.84,
    },
  });

import React, { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { canSeatSeeGoingAlone } from '../../engine/rules';
import {
  formatCompactContractStatus,
  formatContractStatus,
  formatHandAndTableRounds,
} from '../../engine/tableLayout';
import type { DeckColorMode, GameState } from '../../engine/types';
import type { ThemePalette } from '../../theme/colors';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import { SheepsheadIcon } from '../ui/SheepsheadIcon';
import { SuitText } from '../ui/SuitText';

interface TableFeltOnlineStatus {
  connStatus: 'connected' | 'reconnecting' | 'connecting' | string;
  turnSecondsLeft: number | null;
}

interface TableFeltAcademyLesson {
  number: number;
  totalLessons: number;
  title: string;
  shortTitle: string;
  onOpenCurriculum: () => void;
}

export interface TableFeltStatusBarProps {
  state: GameState;
  viewerSeat: number;
  colorMode: DeckColorMode;
  height: number;
  isMobile: boolean;
  isLandscapeShort?: boolean;
  maskPicking?: boolean;
  onlineStatus?: TableFeltOnlineStatus;
  academyLesson?: TableFeltAcademyLesson;
  onOpenMenu: () => void;
}

/**
 * Prominent in-felt status bar replacing the top navigation bar on active game tables.
 * Displays the called suit/partner badge, hand count + times around the table (or
 * Academy lesson selector), optional online connection/timer indicators, and the
 * overflow table menu trigger.
 */
export const TableFeltStatusBar = React.memo(function TableFeltStatusBar({
  state,
  viewerSeat,
  colorMode,
  height,
  isMobile,
  isLandscapeShort = false,
  maskPicking = false,
  onlineStatus,
  academyLesson,
  onOpenMenu,
}: TableFeltStatusBarProps) {
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);

  const rounds = useMemo(
    () => formatHandAndTableRounds(state.handNumber, state.rules.playerCount),
    [state.handNumber, state.rules.playerCount],
  );

  const isGoingAlone = canSeatSeeGoingAlone(state, viewerSeat);
  const hasCalledPartner =
    !maskPicking &&
    !state.isLeaster &&
    state.pickerSeat !== null &&
    Boolean(state.calledCard || state.calledPartnerCardId);
  const isHighlightedContract =
    !maskPicking &&
    (hasCalledPartner ||
      isGoingAlone ||
      state.isLeaster ||
      state.crackedBySeat !== null ||
      (state.blitzedBySeat !== null && state.blitzedBySeat !== undefined));

  const contractLabel = useMemo(() => {
    if (!isMobile) {
      return formatContractStatus(state, { maskPicking, viewerSeat });
    }
    const compact = formatCompactContractStatus(state, { maskPicking, viewerSeat });
    if (!maskPicking && !isGoingAlone && hasCalledPartner) {
      return `Partner ${compact}`;
    }
    return compact;
  }, [state, isMobile, maskPicking, viewerSeat, isGoingAlone, hasCalledPartner]);

  const badgeTone = state.isLeaster
    ? styles.contractBadgeLeaster
    : isHighlightedContract
      ? styles.contractBadgeGold
      : styles.contractBadgeNeutral;

  const contractTextStyle = state.isLeaster
    ? styles.contractTextLeaster
    : isHighlightedContract
      ? styles.contractTextGold
      : styles.contractTextNeutral;

  const roundLabel = isMobile || isLandscapeShort ? rounds.compactLabel : rounds.fullLabel;
  const menuBtnSize = isLandscapeShort ? 26 : isMobile ? 32 : 34;

  return (
    <View
      testID="play-table-info"
      style={[
        styles.bar,
        isMobile && styles.barMobile,
        isLandscapeShort && styles.barLandscape,
        { height },
      ]}
      pointerEvents="box-none"
    >
      {/* Left: Prominent Called Suit / Partner / Contract Badge */}
      <View style={styles.leftSlot} pointerEvents="none">
        <View
          testID="play-contract-badge"
          style={[
            styles.contractBadge,
            isMobile && styles.contractBadgeMobile,
            isLandscapeShort && styles.contractBadgeLandscape,
            badgeTone,
          ]}
        >
          <SuitText
            text={contractLabel}
            colorMode={colorMode}
            style={[
              styles.contractText,
              isMobile && styles.contractTextMobile,
              isLandscapeShort && styles.contractTextLandscape,
              contractTextStyle,
            ]}
            numberOfLines={1}
          />
        </View>
      </View>

      {/* Right: Academy Lesson Selector OR Hand Count & Rounds + Optional Online Status + Table Menu */}
      <View style={[styles.rightSlot, isMobile && styles.rightSlotMobile]} pointerEvents="box-none">
        {academyLesson ? (
          <View pointerEvents="auto">
            <Pressable
              testID="academy-lesson-selector"
              onPress={academyLesson.onOpenCurriculum}
              accessibilityRole="button"
              accessibilityLabel={`Lesson ${academyLesson.number} of ${academyLesson.totalLessons}: ${academyLesson.title}. Tap to switch lessons`}
              style={({ pressed }) => [
                styles.lessonPill,
                isMobile && styles.lessonPillMobile,
                isLandscapeShort && styles.lessonPillLandscape,
                { height: menuBtnSize },
                pressed && styles.menuBtnPressed,
              ]}
            >
              <View pointerEvents="none" style={styles.lessonPillInner}>
                <SheepsheadIcon
                  name="academy"
                  size={isLandscapeShort ? 12 : 13}
                  color={THEME.coachTealText}
                  decorative
                />
                <Text
                  style={[
                    styles.lessonPillText,
                    isMobile && styles.lessonPillTextMobile,
                    isLandscapeShort && styles.lessonPillTextLandscape,
                  ]}
                  numberOfLines={1}
                >
                  {isMobile || isLandscapeShort
                    ? `${academyLesson.number}/${academyLesson.totalLessons} ▾`
                    : `${academyLesson.number}/${academyLesson.totalLessons} · ${academyLesson.shortTitle} ▾`}
                </Text>
              </View>
            </Pressable>
          </View>
        ) : (
          <View
            testID="play-hand-round"
            role="group"
            accessibilityLabel={rounds.accessibilityLabel}
            style={[
              styles.roundPill,
              isMobile && styles.roundPillMobile,
              isLandscapeShort && styles.roundPillLandscape,
            ]}
            pointerEvents="none"
          >
            <Text
              style={[
                styles.roundText,
                isMobile && styles.roundTextMobile,
                isLandscapeShort && styles.roundTextLandscape,
              ]}
              numberOfLines={1}
            >
              {roundLabel}
            </Text>
          </View>
        )}

        {onlineStatus && !academyLesson && (
          <View style={styles.onlineSlot} pointerEvents="none">
            <View
              style={[
                styles.connDot,
                onlineStatus.connStatus === 'reconnecting' && styles.connDotWarn,
              ]}
            />
            {onlineStatus.turnSecondsLeft !== null && (
              <View
                style={[
                  styles.timerPill,
                  onlineStatus.turnSecondsLeft <= 10 && styles.timerPillUrgent,
                ]}
              >
                <Text style={styles.timerText}>{onlineStatus.turnSecondsLeft}s</Text>
              </View>
            )}
          </View>
        )}

        <View pointerEvents="auto">
          <Pressable
            testID="play-menu-btn"
            onPress={onOpenMenu}
            accessibilityRole="button"
            accessibilityLabel="Open table menu"
            style={({ pressed }) => [
              styles.menuBtn,
              { width: menuBtnSize, height: menuBtnSize },
              pressed && styles.menuBtnPressed,
            ]}
          >
            <View pointerEvents="none">
              <SheepsheadIcon
                name="more-menu"
                size={isLandscapeShort ? 15 : isMobile ? 16 : 17}
                color={THEME.textPrimary}
                decorative
              />
            </View>
          </Pressable>
        </View>
      </View>
    </View>
  );
});

const createStyles = (THEME: ThemePalette) =>
  StyleSheet.create({
    bar: {
      width: '100%',
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      paddingHorizontal: 6,
      borderBottomWidth: 1,
      borderBottomColor: THEME.borderSubtle,
      marginBottom: 2,
    },
    barMobile: {
      gap: 5,
      paddingHorizontal: 2,
    },
    barLandscape: {
      gap: 6,
      paddingHorizontal: 4,
      marginBottom: 0,
    },
    leftSlot: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
    },
    contractBadge: {
      maxWidth: '100%',
      borderRadius: 10,
      borderWidth: 1.5,
      paddingHorizontal: 11,
      paddingVertical: 4,
      alignSelf: 'flex-start',
    },
    contractBadgeMobile: {
      borderRadius: 8,
      paddingHorizontal: 8,
      paddingVertical: 3,
    },
    contractBadgeLandscape: {
      borderRadius: 7,
      paddingHorizontal: 7,
      paddingVertical: 2,
    },
    contractBadgeGold: {
      backgroundColor: THEME.goldSubtleStrong,
      borderColor: THEME.gold,
    },
    contractBadgeLeaster: {
      backgroundColor: THEME.accentEmeraldSubtleStrong,
      borderColor: THEME.accentEmerald,
    },
    contractBadgeNeutral: {
      backgroundColor: THEME.bgDeep,
      borderColor: THEME.borderStrong,
    },
    contractText: {
      fontSize: 15.5,
      fontWeight: '900',
      letterSpacing: 0.2,
    },
    contractTextMobile: {
      fontSize: 14,
    },
    contractTextLandscape: {
      fontSize: 12.5,
    },
    contractTextGold: {
      color: THEME.goldLight,
    },
    contractTextLeaster: {
      color: THEME.accentEmeraldText,
    },
    contractTextNeutral: {
      color: THEME.textPrimary,
    },
    rightSlot: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flexShrink: 0,
    },
    rightSlotMobile: {
      gap: 4,
    },
    roundPill: {
      backgroundColor: THEME.bgDeep,
      borderWidth: 1,
      borderColor: THEME.borderStrong,
      borderRadius: 999,
      paddingHorizontal: 9,
      paddingVertical: 4,
    },
    roundPillMobile: {
      paddingHorizontal: 7,
      paddingVertical: 3,
    },
    roundPillLandscape: {
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    roundText: {
      color: THEME.textSecondary,
      fontSize: 12.5,
      fontWeight: '800',
      fontVariant: ['tabular-nums'],
    },
    roundTextMobile: {
      fontSize: 11.5,
    },
    roundTextLandscape: {
      fontSize: 11,
    },
    lessonPill: {
      backgroundColor: THEME.coachSubtle,
      borderWidth: 1,
      borderColor: THEME.coachTeal,
      borderRadius: 9,
      paddingHorizontal: 9,
      justifyContent: 'center',
      alignItems: 'center',
      flexShrink: 1,
    },
    lessonPillMobile: {
      paddingHorizontal: 7,
    },
    lessonPillLandscape: {
      borderRadius: 7,
      paddingHorizontal: 6,
    },
    lessonPillInner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    lessonPillText: {
      color: THEME.coachTealText,
      fontSize: 12,
      fontWeight: '900',
    },
    lessonPillTextMobile: {
      fontSize: 11.5,
    },
    lessonPillTextLandscape: {
      fontSize: 11,
    },
    onlineSlot: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    connDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
      backgroundColor: THEME.accentEmerald,
    },
    connDotWarn: {
      backgroundColor: THEME.gold,
    },
    timerPill: {
      backgroundColor: THEME.bgCard,
      borderWidth: 1,
      borderColor: THEME.borderStrong,
      borderRadius: 6,
      paddingHorizontal: 5,
      paddingVertical: 2,
    },
    timerPillUrgent: {
      borderColor: THEME.dangerAction,
      backgroundColor: THEME.dangerSubtleStrong,
    },
    timerText: {
      color: THEME.textPrimary,
      fontSize: 11.5,
      fontWeight: '900',
      fontVariant: ['tabular-nums'],
    },
    menuBtn: {
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 9,
      backgroundColor: THEME.bgCard,
      borderWidth: 1,
      borderColor: THEME.borderStrong,
    },
    menuBtnPressed: {
      opacity: 0.78,
    },
  });

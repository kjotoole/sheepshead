import React, { useMemo } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ACADEMY_CHAPTERS, AcademyLesson } from '../../engine/academy';
import { getCard, getSuitColors, TRUMP_RANKING } from '../../engine/cards';
import type { DeckColorMode, DeckStyleId } from '../../engine/types';
import type { ThemePalette } from '../../theme/colors';
import { useThemedStyles } from '../../theme/ThemeContext';
import { PlayerAvatar } from '../avatars/PlayerAvatar';
import { isGeometricDeckStyle, SuitIcon } from '../cards/SuitIcon';
import { SvgCard } from '../cards/SvgCard';
import { AppModal } from '../ui/AppModal';
import { ChessButton } from '../ui/ChessButton';
import { Heading } from '../ui/Heading';
import { SuitText } from '../ui/SuitText';

interface AcademyLessonGuideModalProps {
  visible: boolean;
  lesson: AcademyLesson;
  deckStyle: DeckStyleId;
  colorMode: DeckColorMode;
  guidedMode: boolean;
  onToggleGuidedMode: () => void;
  onReplayLesson: () => void;
  onOpenCurriculum: () => void;
  onClose: () => void;
}

const POINT_CHIPS: readonly { rank: string; pts: string }[] = [
  { rank: 'A', pts: '11 pts' },
  { rank: '10', pts: '10 pts' },
  { rank: 'K', pts: '4 pts' },
  { rank: 'Q', pts: '3 pts' },
  { rank: 'J', pts: '2 pts' },
  { rank: '9 / 8 / 7', pts: '0 pts' },
];

export const AcademyLessonGuideModal = React.memo(function AcademyLessonGuideModal({
  visible,
  lesson,
  deckStyle,
  colorMode,
  guidedMode,
  onToggleGuidedMode,
  onReplayLesson,
  onOpenCurriculum,
  onClose,
}: AcademyLessonGuideModalProps) {
  const styles = useThemedStyles(createStyles);
  const trumpCards = useMemo(() => TRUMP_RANKING.map(getCard), []);
  if (!visible) return null;

  const chapter = ACADEMY_CHAPTERS.find((c) => c.id === lesson.chapter);
  const suitColors = getSuitColors(colorMode);

  return (
    <AppModal
      visible={visible}
      title={`Lesson ${lesson.number} Guide`}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close lesson guide"
        />
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View style={styles.headerText}>
              <Text style={styles.kicker}>
                {chapter ? `CHAPTER ${chapter.number} · ${chapter.title.toUpperCase()}` : 'ACADEMY'}
              </Text>
              <Heading level={1} style={styles.title}>
                {lesson.number}. {lesson.title}
              </Heading>
            </View>
            <ChessButton title="Play Deal" onPress={onClose} size="sm" variant="primary" />
          </View>

          <ScrollView
            bounces={false}
            overScrollMode="never"
            contentContainerStyle={styles.content}
          >
            {/* Coach summary bubble */}
            <View style={styles.coachRow}>
              <PlayerAvatar avatarId="coach" size={40} badge="COACH" />
              <View style={styles.coachBubble}>
                <SuitText
                  text={lesson.conceptSummary}
                  colorMode={colorMode}
                  style={styles.conceptText}
                />
              </View>
            </View>

            {/* Key Takeaways */}
            <View style={styles.sectionBox}>
              <Text style={styles.sectionTitle}>Key Rules to Remember</Text>
              <View style={styles.bulletList}>
                {lesson.keyTakeaways.map((item, idx) => (
                  <View key={idx} style={styles.bulletRow}>
                    <Text style={styles.bulletDot}>•</Text>
                    <SuitText text={item} colorMode={colorMode} style={styles.bulletText} />
                  </View>
                ))}
              </View>
            </View>

            {/* Visual Aids */}
            {lesson.visualAid === 'points-and-suits' && (
              <View style={styles.sectionBox}>
                <Text style={styles.sectionTitle}>Suit Colors & Card Point Values (120 Total)</Text>
                <View style={styles.chipRow}>
                  {(['clubs', 'spades', 'hearts', 'diamonds'] as const).map((suit) => (
                    <View key={suit} style={[styles.suitChip, { borderColor: suitColors[suit].primary }]}>
                      <SuitIcon
                        suit={suit}
                        size={15}
                        colorMode={colorMode}
                        geometric={isGeometricDeckStyle(deckStyle)}
                        decorative
                      />
                      <Text style={styles.chipText}>{suitColors[suit].label}</Text>
                    </View>
                  ))}
                </View>
                <View style={styles.chipRow}>
                  {POINT_CHIPS.map((p) => (
                    <View key={p.rank} style={styles.ptChip}>
                      <Text style={styles.ptRank}>{p.rank}</Text>
                      <Text style={styles.ptVal}>{p.pts}</Text>
                    </View>
                  ))}
                </View>
              </View>
            )}

            {lesson.visualAid === 'trump-order' && (
              <View style={styles.sectionBox}>
                <Text style={styles.sectionTitle}>All 14 Permanent Trumps (Highest → Lowest)</Text>
                <ScrollView
                  horizontal
                  bounces={false}
                  overScrollMode="never"
                  showsHorizontalScrollIndicator={false}
                  style={
                    Platform.OS === 'web'
                      ? ({ touchAction: 'pan-x', overscrollBehavior: 'none' } as any)
                      : undefined
                  }
                >
                  <View style={styles.stripRow}>
                    {trumpCards.map((c) => (
                      <SvgCard
                        key={c.id}
                        card={c}
                        deckStyle={deckStyle}
                        colorMode={colorMode}
                        width={54}
                        showTrumpBadge
                        showPointBadge
                      />
                    ))}
                  </View>
                </ScrollView>
              </View>
            )}

            {lesson.visualAid === 'scoring-tiers' && (
              <View style={styles.sectionBox}>
                <Text style={styles.sectionTitle}>Winning Tiers & Multipliers</Text>
                <View style={styles.tierList}>
                  <View style={styles.tierRow}>
                    <Text style={styles.tierName}>Normal Win (61–89 pts)</Text>
                    <Text style={styles.tierVal}>1× Stakes</Text>
                  </View>
                  <View style={styles.tierRow}>
                    <Text style={styles.tierName}>Schneider (loser &lt; 31 pts)</Text>
                    <Text style={styles.tierValGold}>2× Stakes</Text>
                  </View>
                  <View style={styles.tierRow}>
                    <Text style={styles.tierName}>No-Tricker / Schwarz (0 tricks)</Text>
                    <Text style={styles.tierValGold}>3× Stakes</Text>
                  </View>
                  <View style={styles.tierRow}>
                    <Text style={styles.tierName}>60–60 Tie</Text>
                    <Text style={styles.tierVal}>Defenders Win</Text>
                  </View>
                </View>
              </View>
            )}

            {lesson.visualAid === 'leaster-summary' && (
              <View style={styles.sectionBox}>
                <Text style={styles.sectionTitle}>Leaster Checklist</Text>
                <Text style={styles.summaryLine}>
                  1. Triggered when all 5 players pass.{'\n'}
                  2. Must win at least 1 trick to qualify (0 tricks loses).{'\n'}
                  3. Lowest point total wins +1 from every other seat.{'\n'}
                  4. The 2-card blind goes to the winner of Trick 6!
                </Text>
              </View>
            )}

            {lesson.visualAid === 'house-rules-summary' && (
              <View style={styles.sectionBox}>
                <Text style={styles.sectionTitle}>Active Table Rules for This Lesson</Text>
                <SuitText
                  colorMode={colorMode}
                  style={styles.summaryLine}
                  text={
                    `• Players: ${lesson.rules.playerCount} (${lesson.rules.playerCount === 3 ? '1 vs. 2' : lesson.rules.partnerRule === 'jack-of-diamonds' ? 'J♦ Partner' : 'Called Ace'})\n` +
                    `• All Pass: ${lesson.rules.allPassRule === 'leasters' ? 'Leasters' : 'Doublers (2×–8×)'}\n` +
                    `• Cracking: ${lesson.rules.allowCracking ? 'Enabled (2× / 4× Recrack)' : 'Off'}\n` +
                    `• Blitz: ${lesson.rules.blitzRule === 'high-queens' ? 'High Queens (Q♣ Q♠)' : lesson.rules.blitzRule === 'both-queens' ? 'High & Low (Q♣ Q♠ / Q♥ Q♦)' : 'Off'}\n` +
                    `• No Ace, No Face, No Trump: ${lesson.rules.allowNoAceNoFaceNoTrump ? 'Enabled (Misdeal Redeal)' : 'Off'}\n` +
                    `• Double on the Bump: ${lesson.rules.doubleOnTheBump ? 'Enabled (2× Picker Loss)' : 'Off'}\n` +
                    `• Call-10: ${lesson.rules.allowCallTen ? 'Enabled' : 'Off'} · Unknown / Card Under: ${lesson.rules.allowUnknown ? 'Enabled' : 'Off'}`
                  }
                />
              </View>
            )}

            {/* Guided Mode Toggle */}
            <Pressable
              onPress={onToggleGuidedMode}
              accessibilityRole="switch"
              accessibilityState={{ checked: guidedMode }}
              aria-checked={guidedMode}
              accessibilityLabel={`Guided mode is ${guidedMode ? 'on' : 'off'}. Tap to toggle`}
              style={({ pressed }) => [
                styles.toggleRow,
                guidedMode && styles.toggleRowActive,
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.toggleMeta}>
                <Text style={styles.toggleTitle}>Guided Mode</Text>
                <Text style={styles.toggleSub}>
                  {guidedMode
                    ? 'On: Coach pauses at key teaching moments and explains any wrong move.'
                    : 'Off (Free Play): Play any legal move freely with live hints.'}
                </Text>
              </View>
              <View style={[styles.togglePill, guidedMode && styles.togglePillActive]}>
                <Text style={[styles.togglePillText, guidedMode && styles.togglePillTextActive]}>
                  {guidedMode ? 'ON' : 'FREE'}
                </Text>
              </View>
            </Pressable>

            <View style={styles.footerActions}>
              <ChessButton
                title="All Lessons"
                variant="secondary"
                size="sm"
                onPress={() => {
                  onClose();
                  onOpenCurriculum();
                }}
              />
              <ChessButton
                icon="replay"
                title="Replay Deal"
                variant="secondary"
                size="sm"
                onPress={() => {
                  onClose();
                  onReplayLesson();
                }}
              />
            </View>
          </ScrollView>
        </View>
      </View>
    </AppModal>
  );
});

const createStyles = (THEME: ThemePalette) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: THEME.backdrop,
      justifyContent: 'center',
      alignItems: 'center',
      padding: 14,
    },
    sheet: {
      width: '100%',
      maxWidth: 620,
      maxHeight: '88%',
      backgroundColor: THEME.bgCard,
      borderRadius: 16,
      borderWidth: 1.5,
      borderColor: THEME.borderStrong,
      overflow: 'hidden',
    },
    header: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderBottomWidth: 1,
      borderBottomColor: THEME.borderSubtle,
      gap: 10,
    },
    headerText: {
      flex: 1,
      minWidth: 0,
    },
    kicker: {
      color: THEME.goldLight,
      fontSize: 11,
      fontWeight: '900',
      letterSpacing: 0.9,
    },
    title: {
      color: THEME.textPrimary,
      fontSize: 17,
      fontWeight: '900',
      marginTop: 2,
    },
    content: {
      padding: 16,
      gap: 12,
    },
    coachRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    coachBubble: {
      flex: 1,
      backgroundColor: THEME.bgInset,
      borderWidth: 1.2,
      borderColor: THEME.coachTeal,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 9,
    },
    conceptText: {
      color: THEME.textPrimary,
      fontSize: 13.5,
      lineHeight: 19.5,
      fontWeight: '600',
    },
    sectionBox: {
      backgroundColor: THEME.bgInset,
      borderWidth: 1,
      borderColor: THEME.borderSubtle,
      borderRadius: 12,
      padding: 12,
      gap: 8,
    },
    sectionTitle: {
      color: THEME.goldLight,
      fontSize: 13,
      fontWeight: '900',
    },
    bulletList: {
      gap: 6,
    },
    bulletRow: {
      flexDirection: 'row',
      gap: 7,
    },
    bulletDot: {
      color: THEME.accentEmeraldText,
      fontSize: 14,
      fontWeight: '900',
      lineHeight: 19,
    },
    bulletText: {
      color: THEME.textSecondary,
      fontSize: 13.5,
      lineHeight: 19,
      flex: 1,
    },
    chipRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },
    suitChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: THEME.bgCard,
      borderWidth: 1.2,
      borderRadius: 8,
      paddingHorizontal: 9,
      paddingVertical: 5,
    },
    chipText: {
      color: THEME.textPrimary,
      fontSize: 12,
      fontWeight: '700',
    },
    ptChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: THEME.bgCard,
      borderWidth: 1,
      borderColor: THEME.borderStrong,
      borderRadius: 7,
      paddingHorizontal: 8,
      paddingVertical: 4,
    },
    ptRank: {
      color: THEME.goldLight,
      fontSize: 12,
      fontWeight: '900',
    },
    ptVal: {
      color: THEME.textSecondary,
      fontSize: 11.5,
      fontWeight: '700',
    },
    stripRow: {
      flexDirection: 'row',
      gap: 6,
      paddingVertical: 4,
    },
    tierList: {
      gap: 6,
    },
    tierRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      backgroundColor: THEME.bgCard,
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 7,
    },
    tierName: {
      color: THEME.textPrimary,
      fontSize: 13,
      fontWeight: '700',
    },
    tierVal: {
      color: THEME.accentEmeraldText,
      fontSize: 12.5,
      fontWeight: '900',
    },
    tierValGold: {
      color: THEME.goldLight,
      fontSize: 12.5,
      fontWeight: '900',
    },
    summaryLine: {
      color: THEME.textSecondary,
      fontSize: 13,
      lineHeight: 20,
    },
    toggleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      backgroundColor: THEME.bgInset,
      borderWidth: 1,
      borderColor: THEME.borderStrong,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    toggleRowActive: {
      borderColor: THEME.coachTeal,
      backgroundColor: THEME.coachSubtle,
    },
    toggleMeta: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    toggleTitle: {
      color: THEME.textPrimary,
      fontSize: 13.5,
      fontWeight: '800',
    },
    toggleSub: {
      color: THEME.textSecondary,
      fontSize: 12,
      lineHeight: 16,
    },
    togglePill: {
      backgroundColor: THEME.bgCard,
      borderWidth: 1,
      borderColor: THEME.borderStrong,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    togglePillActive: {
      backgroundColor: THEME.coachAction,
      borderColor: THEME.coachTeal,
    },
    togglePillText: {
      color: THEME.textSecondary,
      fontSize: 11.5,
      fontWeight: '900',
    },
    togglePillTextActive: {
      color: THEME.textOnAccent,
    },
    footerActions: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: 8,
      paddingTop: 4,
    },
    pressed: {
      opacity: 0.84,
    },
  });

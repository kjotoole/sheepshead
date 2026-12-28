import { router } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PlayerAvatar } from '../components/avatars/PlayerAvatar';
import { isGeometricDeckStyle, SuitIcon } from '../components/cards/SuitIcon';
import { SvgCard } from '../components/cards/SvgCard';
import { MoveBadge } from '../components/game/MoveBadge';
import { ChessButton } from '../components/ui/ChessButton';
import { Heading } from '../components/ui/Heading';
import { SuitText } from '../components/ui/SuitText';
import { getCard, getSuitColors, TRUMP_RANKING } from '../engine/cards';
import { CardId } from '../engine/types';
import { useActiveMatch } from '../state/ActiveMatchContext';
import { useGameSettings } from '../state/GameSettingsContext';
import type { ThemePalette } from '../theme/colors';
import { useThemedStyles } from '../theme/ThemeContext';
import { triggerLightHaptic, triggerSuccessHaptic } from '../utils/haptics';
import { armSoloBackGuard } from '../utils/soloBackGuard';
import { playDealBurst, playSound } from '../utils/sounds';
import { usePageTitle } from '../utils/usePageTitle';
import { createTabListKeyDownHandler } from '../utils/webA11y';

interface TrainingLesson {
  id: string;
  number: number;
  title: string;
  subtitle: string;
  coachIntro: string;
  keyPoints: string[];
  prompt: string;
  cards: CardId[];
  selectCount: 1 | 2;
  correctIds: CardId[];
  successFeedback: string;
  hintFeedback: string;
}

const LESSONS: readonly TrainingLesson[] = [
  {
    id: 'deck-points',
    number: 1,
    title: '32-Card Deck, 4-Color Suits & Points',
    subtitle: 'Learn the 120-point economy and 4-color suit scanning.',
    coachIntro: 'Welcome to the Academy! In Sheepshead, point value matters just as much as card rank.',
    keyPoints: [
      'Sheepshead uses only 7 through Ace in all four suits (32 cards total).',
      'Four-color decks make reading suits instant: Spades = Black, Clubs = Green, Hearts = Red, Diamonds = Blue.',
      'Card points total 120: Ace = 11, 10 = 10, King = 4, Queen = 3, Jack = 2, and 9/8/7 = 0.',
      'Notice that 10s are worth 10 points—more than Kings (4), Queens (3), or Jacks (2)!',
    ],
    prompt: 'Challenge: Tap the card worth the MOST points (not the highest trick power)!',
    cards: ['Q-clubs', 'K-spades', '10-hearts', 'J-diamonds'],
    selectCount: 1,
    correctIds: ['10-hearts'],
    successFeedback:
      'Spot on! The 10♥ is worth 10 points, whereas Q♣ is only 3 points (even though Q♣ is the most powerful trump card!).',
    hintFeedback:
      'Remember: Ace = 11, 10 = 10, King = 4, Queen = 3, Jack = 2. Look for the 10!',
  },
  {
    id: 'trump-order',
    number: 2,
    title: 'The 14 Trumps & Hierarchy',
    subtitle: 'Master Queens, Jacks, and Diamonds (blue).',
    coachIntro: 'Fourteen cards are ALWAYS trump—knowing their exact order is your sharpest weapon.',
    keyPoints: [
      'There are ALWAYS 14 permanent trumps: all 4 Queens, all 4 Jacks, and all 6 remaining Diamonds (blue).',
      'Within Queens and Jacks, suit order is ALWAYS Clubs (Green) → Spades (Black) → Hearts (Red) → Diamonds (Blue).',
      'Below the 4 Jacks come the remaining Diamonds in point order: A♦, 10♦, K♦, 9♦, 8♦, 7♦.',
      'Even the lowly 7♦ beats a fail Ace like A♣ or A♠!',
    ],
    prompt: 'Challenge: Four trumps were played on this trick. Tap the winning card!',
    cards: ['Q-hearts', 'J-clubs', 'A-diamonds', 'Q-spades'],
    selectCount: 1,
    correctIds: ['Q-spades'],
    successFeedback:
      'Correct! Q♠ is the second-highest card in the entire game—it beats Q♥, J♣, and A♦.',
    hintFeedback:
      'All Queens beat all Jacks and Diamonds. Among Queens: Q♣ > Q♠ > Q♥ > Q♦.',
  },
  {
    id: 'follow-suit',
    number: 3,
    title: 'Fail Suits & Following Suit',
    subtitle: 'Avoid the #1 beginner mistake with Queens and Jacks.',
    coachIntro: 'Queens and Jacks belong to Trump, NOT their printed suit. Let’s test your instincts!',
    keyPoints: [
      'Because Queens, Jacks, and Diamonds belong to the TRUMP suit, fail suits (Clubs, Spades, Hearts) only have 6 cards: A, 10, K, 9, 8, 7.',
      'When a fail suit (like Clubs) is led, you must follow with a fail Club if you have one.',
      'Q♣ and J♣ do NOT count as Clubs—they are Trump! You do NOT play them to follow a Clubs lead.',
      'If you have no fail Clubs at all (you are "void"), you may trump in OR throw off another fail card.',
    ],
    prompt: 'Challenge: An opponent leads A♣ (fail Clubs). Tap the ONLY legal play from your hand!',
    cards: ['Q-clubs', 'J-clubs', '10-diamonds', '9-clubs', '7-hearts'],
    selectCount: 1,
    correctIds: ['9-clubs'],
    successFeedback:
      'Nailed it! Q♣ and J♣ are trump, NOT fail Clubs. Only 9♣ is a fail Club, so you must follow suit with 9♣.',
    hintFeedback:
      'Look carefully: Q♣ and J♣ are TRUMP (marked with a golden T). Which card is an actual fail Club?',
  },
  {
    id: 'pick-bury-call',
    number: 4,
    title: 'Picking, Burying & Calling a Partner',
    subtitle: 'Turn the 2-card blind into a winning 61-point plan.',
    coachIntro: 'Great players win the hand during the bury—bank points and carve out a void!',
    keyPoints: [
      'Players take turns deciding whether to Pick up the 2-card blind or Pass. The Picker then buries any 2 cards face-down—those points count toward the Picker side!',
      'Smart burying: bank unprotected fail 10s/Kings AND create a void in a fail suit so you can trump in early.',
      'In 5-player Called Ace, the Picker names a fail Ace they do NOT hold (and keeps at least 1 card of that suit as a "hold card"). That Ace holder becomes their secret partner—or the Picker can Go It Alone for 4x stakes!',
    ],
    prompt:
      'Challenge: You picked the blind! Tap the BEST 2 cards to bury (bank 14 pts + create a Spades void while keeping 7♥ to call A♥):',
    cards: ['Q-clubs', 'Q-hearts', 'J-spades', 'A-diamonds', '8-diamonds', '10-spades', 'K-spades', '7-hearts'],
    selectCount: 2,
    correctIds: ['10-spades', 'K-spades'],
    successFeedback:
      'Textbook Wisconsin bury! Burying 10♠ + K♠ banks 14 safe points, gives you a Spades void to trump into, keeps all 5 trumps, and saves 7♥ so you can call A♥!',
    hintFeedback:
      'Never bury strong trumps! Look for the two fail Spades that add up to 14 points and clear out Spades completely.',
  },
  {
    id: 'schmear-scoring',
    number: 5,
    title: 'Schmearing, Scoring & Leasters',
    subtitle: 'Win tricks as a team and master Schneider, Schwarz & Leasters.',
    coachIntro: 'Final drill! Learn how feeding points to a winning partner turns 55 points into 65+.',
    keyPoints: [
      'Schmearing: When your partner (or fellow defender) is guaranteed to win a trick, throw high-point fail cards (10s or Aces) into it to supercharge your team total!',
      'Picker side needs 61+ points to win (60–60 goes to Defenders!). Under 31 points for the loser = Schneider (2x). Zero tricks = No-Tricker / Schwarz (3x).',
      'If everyone passes in Leasters mode, every player plays solo: take at least 1 trick with the LOWEST total points! The 2-card blind goes to the winner of the last trick.',
    ],
    prompt:
      'Challenge: Your partner just played Q♣ (highest trump!) and will win this trick. You have no trump. Tap the best card to SCHMEAR!',
    cards: ['10-hearts', '7-hearts', '8-clubs', '9-spades'],
    selectCount: 1,
    correctIds: ['10-hearts'],
    successFeedback:
      'Brilliant schmear! Dropping 10♥ feeds +10 safe points straight into your partner’s winning trick while shedding a dangerous unprotected 10.',
    hintFeedback:
      'Since your partner is winning this trick for sure, throw your highest-point fail card (+10 pts) into it!',
  },
];

export default function TrainingScreen() {
  usePageTitle('Academy | The Sheepshead Fold');
  const styles = useThemedStyles(createStyles);
  const { settings, markLessonCompleted } = useGameSettings();
  const { activeMatch } = useActiveMatch();
  const { width } = useWindowDimensions();
  const isMobile = width < 480;
  const [lessonIndex, setLessonIndex] = useState(0);
  const [selectedIds, setSelectedIds] = useState<CardId[]>([]);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const lesson = LESSONS[lessonIndex];
  const isCompleted = settings.completedLessons.includes(lesson.id);
  const completedCount = settings.completedLessons.length;
  const progressPct = Math.round((completedCount / LESSONS.length) * 100);

  const selectLesson = (idx: number) => {
    triggerLightHaptic();
    playDealBurst(3, 60);
    setLessonIndex(idx);
    setSelectedIds([]);
    setFeedback(null);
  };

  const evaluateChoice = useCallback(
    (nextSelected: CardId[]) => {
      if (nextSelected.length < lesson.selectCount) return;
      const expected = new Set(lesson.correctIds);
      const allMatch =
        nextSelected.length === lesson.correctIds.length &&
        nextSelected.every((id) => expected.has(id));

      if (allMatch) {
        triggerSuccessHaptic();
        playSound('handWin', { volumeScale: 0.85 });
        markLessonCompleted(lesson.id);
        setFeedback({ ok: true, text: lesson.successFeedback });
      } else {
        triggerLightHaptic();
        playSound('pass', { volumeScale: 0.65 });
        setFeedback({ ok: false, text: lesson.hintFeedback });
      }
    },
    [lesson, markLessonCompleted],
  );

  const handleCardTap = useCallback(
    (cardId: CardId) => {
      playSound('select', { pitchJitter: 0.06 });
      if (lesson.selectCount === 1) {
        const next = [cardId];
        setSelectedIds(next);
        evaluateChoice(next);
        return;
      }

      const next = selectedIds.includes(cardId)
        ? selectedIds.filter((id) => id !== cardId)
        : selectedIds.length >= 2
          ? [selectedIds[1], cardId]
          : [...selectedIds, cardId];
      setSelectedIds(next);
      if (next.length === 2) {
        evaluateChoice(next);
      } else {
        setFeedback(null);
      }
    },
    [lesson.selectCount, selectedIds, evaluateChoice],
  );

  const trumpStripCards = useMemo(() => TRUMP_RANKING.map(getCard), []);
  const suitColors = getSuitColors(settings.deckColorMode);

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      {/* Top Bar */}
      <View role="banner" style={styles.header}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
          style={styles.backBtn}
          accessibilityRole="button"
          accessibilityLabel="Back to Lobby"
        >
          <Text style={styles.backText}>← Lobby</Text>
        </Pressable>
        <Heading level={1} style={styles.headerTitle} numberOfLines={1}>
          {isMobile ? 'Coach Academy' : 'Coach Training Academy'}
        </Heading>
        <ChessButton
          title={activeMatch ? 'Resume →' : 'Play →'}
          onPress={() => {
            const target = activeMatch
              ? `/play?mode=${activeMatch.mode}&resume=1`
              : '/play?mode=solo-bots';
            router.push(target);
            if (!activeMatch || activeMatch.mode === 'solo-bots') {
              armSoloBackGuard(target);
            }
          }}
          size="sm"
          variant="primary"
        />
      </View>

      {/* Progress Strip */}
      <View style={styles.progressBarWrap}>
        <View style={styles.progressMeta}>
          <Text style={styles.progressLabel}>Academy Mastery</Text>
          <Text style={styles.progressCount}>
            {completedCount}/{LESSONS.length} Mastered
          </Text>
        </View>
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${progressPct}%` }]} />
        </View>
      </View>

      {/* Lesson Stepper Pills */}
      <ScrollView
        horizontal
        bounces={false}
        overScrollMode="never"
        showsHorizontalScrollIndicator={false}
        style={[
          styles.stepperScroll,
          Platform.OS === 'web'
            ? ({ touchAction: 'pan-x', overscrollBehavior: 'none' } as any)
            : null,
        ]}
        contentContainerStyle={styles.stepperRow}
      >
        <View
          accessibilityRole="tablist"
          style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}
          {...({
            onKeyDown: createTabListKeyDownHandler(
              LESSONS.map((l) => l.id),
              lesson.id,
              (id) => {
                const nextIdx = LESSONS.findIndex((l) => l.id === id);
                if (nextIdx >= 0) selectLesson(nextIdx);
              },
            ),
          } as Record<string, unknown>)}
        >
        {LESSONS.map((item, idx) => {
          const active = idx === lessonIndex;
          const done = settings.completedLessons.includes(item.id);
          return (
            <Pressable
              key={item.id}
              onPress={() => selectLesson(idx)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              aria-selected={active}
              style={[
                styles.stepPill,
                active && styles.stepPillActive,
                done && !active && styles.stepPillDone,
              ]}
            >
              <Text
                style={[
                  styles.stepPillText,
                  active && styles.stepPillTextActive,
                ]}
              >
                {done ? '✓ ' : `${item.number}. `}
                {item.title.split('&')[0].trim()}
              </Text>
            </Pressable>
          );
        })}
        </View>
      </ScrollView>

      <View role="main" style={{ flex: 1 }}>
      <ScrollView
        bounces={false}
        overScrollMode="never"
        contentContainerStyle={styles.scroll}
      >
        <View style={styles.container}>
          {/* Coach Intro Speech Bubble */}
          <View style={styles.coachIntroRow}>
            <PlayerAvatar avatarId="coach" size={46} badge="COACH" />
            <View style={styles.coachIntroBubble}>
              <SuitText
                text={lesson.coachIntro}
                colorMode={settings.deckColorMode}
                style={styles.coachIntroText}
              />
            </View>
          </View>

          {/* Lesson Content Card */}
          <View style={styles.card}>
            <View style={styles.lessonTopRow}>
              <Text style={styles.kicker}>
                LESSON {lesson.number} OF {LESSONS.length}
              </Text>
              {isCompleted && (
                <View style={styles.doneBadge}>
                  <Text style={styles.doneBadgeText}>MASTERED ✓</Text>
                </View>
              )}
            </View>
            <Heading level={2} style={styles.title}>{lesson.title}</Heading>
            <Text style={styles.subtitle}>{lesson.subtitle}</Text>

            <View style={styles.bulletList}>
              {lesson.keyPoints.map((pt, i) => (
                <View key={i} style={styles.bulletRow}>
                  <Text style={styles.bulletDot}>•</Text>
                  <SuitText
                    text={pt}
                    colorMode={settings.deckColorMode}
                    style={styles.bulletText}
                  />
                </View>
              ))}
            </View>

            {/* Visual Aid for Lesson 1: Suit Legend */}
            {lesson.id === 'deck-points' && (
              <View style={styles.suitGrid}>
                {(['clubs', 'spades', 'hearts', 'diamonds'] as const).map((suit) => (
                  <View
                    key={suit}
                    style={[styles.suitBox, { borderColor: suitColors[suit].primary }]}
                  >
                    <SuitIcon
                      suit={suit}
                      size={16}
                      colorMode={settings.deckColorMode}
                      geometric={isGeometricDeckStyle(settings.deckStyle)}
                      decorative
                    />
                    <Text style={styles.suitBoxText}>{suitColors[suit].label}</Text>
                  </View>
                ))}
              </View>
            )}

            {/* Visual Aid for Lesson 2: Full 14-Trump Strip */}
            {lesson.id === 'trump-order' && (
              <View style={styles.trumpStripWrap}>
                <Text style={styles.stripLabel}>All 14 Trumps (Highest Left → Lowest Right):</Text>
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
                    {trumpStripCards.map((c) => (
                      <SvgCard
                        key={c.id}
                        card={c}
                        deckStyle={settings.deckStyle}
                        colorMode={settings.deckColorMode}
                        width={54}
                        showTrumpBadge
                        showPointBadge
                      />
                    ))}
                  </View>
                </ScrollView>
              </View>
            )}
          </View>

          {/* Interactive Practice Drill on Tournament Felt */}
          <View style={styles.drillCard}>
            <Text style={styles.drillKicker}>INTERACTIVE PRACTICE</Text>
            <Heading level={3} style={styles.drillPrompt}>
              <SuitText
                text={lesson.prompt}
                colorMode={settings.deckColorMode}
                style={styles.drillPrompt}
              />
            </Heading>

            <View style={styles.drillCardsRow}>
              {lesson.cards.map((cardId) => {
                const card = getCard(cardId);
                const selected = selectedIds.includes(cardId);
                return (
                  <SvgCard
                    key={cardId}
                    card={card}
                    deckStyle={settings.deckStyle}
                    colorMode={settings.deckColorMode}
                    width={76}
                    selected={selected}
                    showTrumpBadge
                    onPressCard={handleCardTap}
                  />
                );
              })}
            </View>

            {feedback && (
              <View
                role="status"
                aria-live="polite"
                accessibilityLiveRegion="polite"
                style={[
                  styles.feedbackBox,
                  feedback.ok ? styles.feedbackOk : styles.feedbackHint,
                ]}
              >
                <View style={styles.feedbackHead}>
                  <MoveBadge
                    classification={feedback.ok ? 'best' : 'mistake'}
                    showLabel
                    size="sm"
                  />
                  <Text style={styles.feedbackTitle}>
                    {feedback.ok ? 'Well Played!' : 'Try Another Card'}
                  </Text>
                </View>
                <SuitText
                  text={feedback.text}
                  colorMode={settings.deckColorMode}
                  style={styles.feedbackText}
                />
              </View>
            )}

            <View style={styles.navRow}>
              <ChessButton
                title="← Previous"
                onPress={() => selectLesson(Math.max(0, lessonIndex - 1))}
                disabled={lessonIndex === 0}
                variant="secondary"
              />

              {lessonIndex < LESSONS.length - 1 ? (
                <ChessButton
                  title="Next Lesson →"
                  onPress={() => selectLesson(lessonIndex + 1)}
                  variant="primary"
                />
              ) : (
                <ChessButton
                  title={activeMatch ? 'Resume Active Match →' : 'Play a Live Hand →'}
                  onPress={() => {
                    const target = activeMatch
                      ? `/play?mode=${activeMatch.mode}&resume=1`
                      : '/play?mode=solo-bots';
                    router.push(target);
                    if (!activeMatch || activeMatch.mode === 'solo-bots') {
                      armSoloBackGuard(target);
                    }
                  }}
                  variant="primary"
                />
              )}
            </View>
          </View>
        </View>
      </ScrollView>
      </View>
    </SafeAreaView>
  );
}

const createStyles = (THEME: ThemePalette) => StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: THEME.bgDeep,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: THEME.borderSubtle,
  },
  backBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: THEME.bgCard,
  },
  backText: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
  headerTitle: {
    color: THEME.textPrimary,
    fontSize: 16,
    fontWeight: '900',
    flex: 1,
    textAlign: 'center',
    marginHorizontal: 6,
  },
  progressBarWrap: {
    paddingHorizontal: 14,
    paddingTop: 10,
    maxWidth: 780,
    width: '100%',
    alignSelf: 'center',
  },
  progressMeta: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  progressLabel: {
    color: THEME.textMuted,
    fontSize: 12,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  progressCount: {
    color: THEME.accentEmeraldText,
    fontSize: 11.5,
    fontWeight: '900',
  },
  progressTrack: {
    height: 7,
    backgroundColor: THEME.bgInset,
    borderRadius: 4,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: THEME.accentEmerald,
    borderRadius: 4,
  },
  stepperScroll: {
    flexGrow: 0,
    flexShrink: 0,
  },
  stepperRow: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
    alignItems: 'center',
  },
  stepPill: {
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
  },
  stepPillActive: {
    backgroundColor: THEME.actionPrimary,
    borderColor: THEME.accentEmerald,
  },
  stepPillDone: {
    borderColor: THEME.accentEmerald,
    backgroundColor: THEME.accentEmeraldSubtle,
  },
  stepPillText: {
    color: THEME.textSecondary,
    fontSize: 12,
    fontWeight: '700',
  },
  stepPillTextActive: {
    color: THEME.textOnAccent,
    fontWeight: '900',
  },
  scroll: {
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingBottom: 36,
  },
  container: {
    width: '100%',
    maxWidth: 780,
    gap: 12,
  },
  coachIntroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  coachIntroBubble: {
    flex: 1,
    backgroundColor: THEME.bgCard,
    borderWidth: 1.5,
    borderColor: THEME.borderStrong,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  coachIntroText: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
  },
  card: {
    backgroundColor: THEME.bgCard,
    borderWidth: 1.5,
    borderColor: THEME.borderStrong,
    borderRadius: 15,
    padding: 17,
  },
  lessonTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  kicker: {
    color: THEME.gold,
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 1.1,
  },
  doneBadge: {
    backgroundColor: THEME.accentEmeraldSubtleStrong,
    borderWidth: 1,
    borderColor: THEME.accentEmerald,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  doneBadgeText: {
    color: THEME.accentEmeraldText,
    fontSize: 11,
    fontWeight: '900',
  },
  title: {
    color: THEME.textPrimary,
    fontSize: 21,
    fontWeight: '900',
    marginTop: 6,
  },
  subtitle: {
    color: THEME.textSecondary,
    fontSize: 13.5,
    marginTop: 4,
  },
  bulletList: {
    marginTop: 14,
    gap: 8,
  },
  bulletRow: {
    flexDirection: 'row',
    gap: 8,
  },
  bulletDot: {
    color: THEME.accentEmeraldText,
    fontSize: 15,
    fontWeight: '900',
    lineHeight: 20,
  },
  bulletText: {
    color: THEME.textPrimary,
    fontSize: 14,
    lineHeight: 20.5,
    flex: 1,
  },
  suitGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 14,
  },
  suitBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: THEME.bgInset,
    borderWidth: 1.3,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  swatch: {
    width: 11,
    height: 11,
    borderRadius: 6,
  },
  suitBoxText: {
    color: THEME.textPrimary,
    fontSize: 12,
    fontWeight: '700',
  },
  trumpStripWrap: {
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: THEME.borderSubtle,
  },
  stripLabel: {
    color: THEME.goldLight,
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 8,
  },
  stripRow: {
    flexDirection: 'row',
    gap: 6,
    paddingVertical: 4,
  },
  drillCard: {
    backgroundColor: THEME.bgFeltLight,
    borderWidth: 2,
    borderColor: THEME.feltBorder,
    borderRadius: 16,
    padding: 18,
  },
  drillKicker: {
    color: THEME.goldLight,
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 1.1,
  },
  drillPrompt: {
    color: THEME.textPrimary,
    fontSize: 15.5,
    fontWeight: '800',
    lineHeight: 22,
    marginTop: 6,
    marginBottom: 16,
  },
  drillCardsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 8,
  },
  feedbackBox: {
    borderRadius: 12,
    padding: 12,
    marginTop: 14,
    borderWidth: 1.5,
  },
  feedbackOk: {
    backgroundColor: THEME.overlaySurface,
    borderColor: THEME.accentEmerald,
  },
  feedbackHint: {
    backgroundColor: THEME.overlaySurface,
    borderColor: THEME.gold,
  },
  feedbackHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 6,
  },
  feedbackTitle: {
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '900',
  },
  feedbackText: {
    color: THEME.textSecondary,
    fontSize: 13,
    lineHeight: 19,
  },
  navRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 10,
    marginTop: 18,
  },
});

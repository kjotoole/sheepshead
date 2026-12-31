import { useLocalSearchParams } from 'expo-router';
import React, { useEffect, useRef } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AcademyCurriculumList } from '../components/academy/AcademyCurriculumList';
import { PlayerAvatar } from '../components/avatars/PlayerAvatar';
import { ChessButton } from '../components/ui/ChessButton';
import { Heading } from '../components/ui/Heading';
import { PrimaryBottomNav } from '../components/ui/PrimaryBottomNav';
import { SheepsheadIcon } from '../components/ui/SheepsheadIcon';
import {
  ACADEMY_LESSON_SUMMARIES,
  getFirstUncompletedLessonSummary,
  normalizeCompletedLessonIds,
} from '../engine/academyMeta';
import { useGameSettings } from '../state/GameSettingsContext';
import type { ThemePalette } from '../theme/colors';
import { useTheme, useThemedStyles } from '../theme/ThemeContext';
import {
  getPrefetchPressProps,
  prefetchRoute,
  pushRoute,
  replaceRoute,
  useWarmRoutes,
} from '../utils/appNavigation';
import { triggerLightHaptic } from '../utils/haptics';
import { usePageTitle } from '../utils/usePageTitle';

const SAFE_LESSON_ID_RE = /^[a-z0-9-]{1,48}$/i;

export default function TrainingScreen() {
  usePageTitle('Academy | The Sheepshead Fold');
  const params = useLocalSearchParams<{ lesson?: string }>();
  const rawLesson = typeof params.lesson === 'string' ? params.lesson : '';
  const safeLesson = SAFE_LESSON_ID_RE.test(rawLesson) ? rawLesson : '';

  if (safeLesson) {
    return <LessonRedirectScreen lessonId={safeLesson} />;
  }

  return <LearnCurriculumScreen />;
}

function LessonRedirectScreen({ lessonId }: { lessonId: string }) {
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);

  useEffect(() => {
    replaceRoute(`/play?mode=academy&lesson=${encodeURIComponent(lessonId)}`);
  }, [lessonId]);

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View role="main" style={styles.redirectWrap}>
        <ActivityIndicator size="large" color={THEME.accentEmeraldText} />
        <Text style={styles.redirectText}>Opening lesson…</Text>
      </View>
    </SafeAreaView>
  );
}

function LearnCurriculumScreen() {
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { settings } = useGameSettings();
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  useWarmRoutes(['training'], ['play', 'academy-bundle']);

  const normalizedCompleted = normalizeCompletedLessonIds(settings.completedLessons);
  const doneCount = normalizedCompleted.length;
  const totalCount = ACADEMY_LESSON_SUMMARIES.length;
  const pct = Math.round((doneCount / totalCount) * 100);
  const allComplete = doneCount >= totalCount;
  const nextLesson = getFirstUncompletedLessonSummary(normalizedCompleted);

  const openLesson = (lessonId: string) => {
    pushRoute(`/play?mode=academy&lesson=${encodeURIComponent(lessonId)}`);
  };

  const nextLessonHref = `/play?mode=academy&lesson=${encodeURIComponent(nextLesson.id)}`;

  const ctaTitle =
    doneCount === 0
      ? `Start Lesson ${nextLesson.number}: ${nextLesson.shortTitle}`
      : allComplete
        ? `Replay Lesson ${nextLesson.number}: ${nextLesson.shortTitle}`
        : `Continue Lesson ${nextLesson.number}: ${nextLesson.shortTitle}`;

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View role="banner" style={styles.header}>
        <View style={styles.headerTitleWrap}>
          <SheepsheadIcon
            name="academy"
            size={20}
            color={THEME.accentEmeraldText}
            decorative
          />
          <Heading level={1} style={styles.headerTitle} numberOfLines={1}>
            Coach Academy
          </Heading>
        </View>
        <View style={styles.progressBadge}>
          <Text style={styles.progressBadgeText}>
            {doneCount}/{totalCount}
          </Text>
        </View>
      </View>

      <View role="main" style={styles.main}>
        <ScrollView
          ref={scrollRef}
          bounces={false}
          overScrollMode="never"
          contentContainerStyle={styles.scroll}
        >
          <View style={styles.container}>
            <View testID="learn-progress-card" style={styles.heroCard}>
              <View style={styles.heroTopRow}>
                <PlayerAvatar avatarId="coach" size={44} badge="COACH" />
                <View style={styles.heroTextCol}>
                  <Text style={styles.heroKicker}>LIVE-TABLE TUTORIAL</Text>
                  <Text style={styles.heroTitle}>
                    {allComplete ? 'Curriculum Mastered' : 'Pick a Lesson to Practice'}
                  </Text>
                  <Text style={styles.heroSub}>
                    {doneCount}/{totalCount} lessons mastered · Tap any deal to practice live
                  </Text>
                </View>
              </View>

              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: `${pct}%` }]} />
              </View>

              <ChessButton
                testID="learn-continue-cta"
                title={ctaTitle}
                icon="academy"
                variant="primary"
                size="md"
                {...getPrefetchPressProps(nextLessonHref)}
                onPress={() => {
                  triggerLightHaptic();
                  openLesson(nextLesson.id);
                }}
              />
            </View>

            <View testID="learn-curriculum-list" style={styles.listCard}>
              <AcademyCurriculumList
                completedLessonIds={settings.completedLessons}
                nextLessonId={allComplete ? undefined : nextLesson.id}
                onSelectLesson={openLesson}
                onPrefetchLesson={(id) =>
                  prefetchRoute(`/play?mode=academy&lesson=${encodeURIComponent(id)}`)
                }
              />
            </View>
          </View>
        </ScrollView>
      </View>

      <PrimaryBottomNav
        activeTab="learn"
        onActiveTabPress={() => scrollRef.current?.scrollTo({ y: 0, animated: true })}
      />
    </SafeAreaView>
  );
}

const createStyles = (THEME: ThemePalette) =>
  StyleSheet.create({
    safe: {
      flex: 1,
      backgroundColor: THEME.bgDeep,
    },
    redirectWrap: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 12,
      padding: 24,
    },
    redirectText: {
      color: THEME.textSecondary,
      fontSize: 14,
      fontWeight: '700',
    },
    header: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 12,
      minHeight: 51,
      backgroundColor: THEME.bgInset,
      borderBottomWidth: 1,
      borderBottomColor: THEME.borderSubtle,
      gap: 10,
    },
    headerTitleWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      flex: 1,
      minWidth: 0,
    },
    headerTitle: {
      color: THEME.textPrimary,
      fontSize: 18,
      fontWeight: '900',
    },
    progressBadge: {
      backgroundColor: THEME.accentEmeraldSubtle,
      borderWidth: 1,
      borderColor: THEME.accentEmerald,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 4,
      flexShrink: 0,
    },
    progressBadgeText: {
      color: THEME.accentEmeraldText,
      fontSize: 12,
      fontWeight: '900',
      fontVariant: ['tabular-nums'],
    },
    main: {
      flex: 1,
    },
    scroll: {
      flexGrow: 1,
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 16,
    },
    container: {
      width: '100%',
      maxWidth: 720,
      gap: 14,
    },
    heroCard: {
      backgroundColor: THEME.bgCard,
      borderWidth: 1.5,
      borderColor: THEME.borderStrong,
      borderRadius: 16,
      padding: 15,
      gap: 12,
    },
    heroTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },
    heroTextCol: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    heroKicker: {
      color: THEME.accentEmeraldText,
      fontSize: 11,
      fontWeight: '900',
      letterSpacing: 0.9,
    },
    heroTitle: {
      color: THEME.textPrimary,
      fontSize: 16.5,
      fontWeight: '900',
    },
    heroSub: {
      color: THEME.textSecondary,
      fontSize: 12.5,
      lineHeight: 17,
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
    listCard: {
      backgroundColor: THEME.bgCard,
      borderWidth: 1.5,
      borderColor: THEME.borderStrong,
      borderRadius: 16,
      padding: 14,
    },
  });

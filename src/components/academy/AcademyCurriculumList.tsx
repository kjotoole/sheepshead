import React, { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  ACADEMY_CHAPTERS,
  getAcademyCatalogByChapter,
} from '../../engine/academyCatalog';
import { normalizeCompletedLessonIds } from '../../engine/academyMeta';
import type { ThemePalette } from '../../theme/colors';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import { triggerLightHaptic } from '../../utils/haptics';
import { Heading } from '../ui/Heading';
import { SheepsheadIcon } from '../ui/SheepsheadIcon';

export interface AcademyCurriculumListProps {
  completedLessonIds: readonly string[];
  onSelectLesson: (lessonId: string) => void;
  onPrefetchLesson?: (lessonId: string) => void;
  currentLessonId?: string;
  nextLessonId?: string;
}

export const AcademyCurriculumList = React.memo(function AcademyCurriculumList({
  completedLessonIds,
  onSelectLesson,
  onPrefetchLesson,
  currentLessonId,
  nextLessonId,
}: AcademyCurriculumListProps) {
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  const doneSet = useMemo(
    () => new Set(normalizeCompletedLessonIds(completedLessonIds)),
    [completedLessonIds],
  );

  return (
    <View style={styles.listRoot}>
      {ACADEMY_CHAPTERS.map((chapter) => {
        const chapterLessons = getAcademyCatalogByChapter(chapter.id);
        return (
          <View key={chapter.id} style={styles.chapterBlock}>
            <View style={styles.chapterHead}>
              <Heading level={2} style={styles.chapterKicker}>
                CHAPTER {chapter.number} · {chapter.title.toUpperCase()}
              </Heading>
              <Text style={styles.chapterSub}>{chapter.subtitle}</Text>
            </View>

            <View style={styles.lessonList}>
              {chapterLessons.map((lesson) => {
                const isCurrent = lesson.id === currentLessonId;
                const isNext = !isCurrent && lesson.id === nextLessonId;
                const isDone = doneSet.has(lesson.id);
                const highlightTeal = isCurrent;
                const highlightEmerald = (isDone || isNext) && !isCurrent;
                return (
                  <Pressable
                    key={lesson.id}
                    testID={`academy-lesson-row-${lesson.id}`}
                    onPressIn={
                      onPrefetchLesson ? () => onPrefetchLesson(lesson.id) : undefined
                    }
                    onHoverIn={
                      onPrefetchLesson ? () => onPrefetchLesson(lesson.id) : undefined
                    }
                    onPress={() => {
                      triggerLightHaptic();
                      onSelectLesson(lesson.id);
                    }}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isCurrent }}
                    accessibilityLabel={`Lesson ${lesson.number}: ${lesson.title}${isDone ? ', completed' : ''}${isCurrent ? ', current' : isNext ? ', next up' : ''}`}
                    style={({ pressed }) => [
                      styles.lessonRow,
                      highlightTeal && styles.lessonRowCurrent,
                      highlightEmerald && styles.lessonRowDone,
                      isNext && !isDone && styles.lessonRowNext,
                      pressed && styles.rowPressed,
                    ]}
                  >
                    <View
                      style={[
                        styles.numBadge,
                        isDone && styles.numBadgeDone,
                        isCurrent && styles.numBadgeCurrent,
                      ]}
                    >
                      {isDone ? (
                        <SheepsheadIcon
                          name="check"
                          size={13}
                          color={THEME.textOnAccent}
                          decorative
                        />
                      ) : (
                        <Text
                          style={[
                            styles.numText,
                            isCurrent && styles.numTextActive,
                          ]}
                        >
                          {lesson.number}
                        </Text>
                      )}
                    </View>

                    <View style={styles.lessonMeta}>
                      <View style={styles.lessonTitleRow}>
                        <Text style={styles.lessonTitle} numberOfLines={1}>
                          {lesson.title}
                        </Text>
                        {isCurrent && (
                          <View style={styles.currentPill}>
                            <Text style={styles.currentPillText}>ACTIVE</Text>
                          </View>
                        )}
                        {isNext && !isDone && (
                          <View style={styles.nextPill}>
                            <Text style={styles.nextPillText}>NEXT</Text>
                          </View>
                        )}
                      </View>
                      <Text style={styles.lessonSub} numberOfLines={2}>
                        {lesson.subtitle}
                      </Text>
                    </View>

                    <View style={styles.levelPill}>
                      <Text style={styles.levelText}>{lesson.levelLabel}</Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          </View>
        );
      })}
    </View>
  );
});

const createStyles = (THEME: ThemePalette) =>
  StyleSheet.create({
    listRoot: {
      gap: 16,
    },
    chapterBlock: {
      gap: 8,
    },
    chapterHead: {
      gap: 2,
    },
    chapterKicker: {
      color: THEME.goldLight,
      fontSize: 12,
      fontWeight: '900',
      letterSpacing: 0.8,
    },
    chapterSub: {
      color: THEME.textSecondary,
      fontSize: 12.5,
      lineHeight: 17,
    },
    lessonList: {
      gap: 6,
    },
    lessonRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: THEME.bgInset,
      borderWidth: 1,
      borderColor: THEME.borderSubtle,
      borderRadius: 11,
      paddingHorizontal: 11,
      paddingVertical: 9,
      minHeight: 54,
    },
    lessonRowCurrent: {
      borderColor: THEME.coachTeal,
      backgroundColor: THEME.coachSubtle,
    },
    lessonRowDone: {
      borderColor: THEME.accentEmeraldBorder,
      backgroundColor: THEME.accentEmeraldSubtle,
    },
    lessonRowNext: {
      borderColor: THEME.accentEmerald,
    },
    rowPressed: {
      opacity: 0.82,
    },
    numBadge: {
      width: 30,
      height: 30,
      borderRadius: 15,
      backgroundColor: THEME.bgCard,
      borderWidth: 1,
      borderColor: THEME.borderStrong,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    numBadgeDone: {
      backgroundColor: THEME.actionPrimary,
      borderColor: THEME.accentEmerald,
    },
    numBadgeCurrent: {
      backgroundColor: THEME.coachAction,
      borderColor: THEME.coachTeal,
    },
    numText: {
      color: THEME.textPrimary,
      fontSize: 12.5,
      fontWeight: '900',
      fontVariant: ['tabular-nums'],
    },
    numTextActive: {
      color: THEME.textOnAccent,
    },
    lessonMeta: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    lessonTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    lessonTitle: {
      color: THEME.textPrimary,
      fontSize: 13.5,
      fontWeight: '800',
      flexShrink: 1,
    },
    currentPill: {
      backgroundColor: THEME.coachAction,
      paddingHorizontal: 5.5,
      paddingVertical: 1.5,
      borderRadius: 4,
    },
    currentPillText: {
      color: THEME.textOnAccent,
      fontSize: 10,
      fontWeight: '900',
    },
    nextPill: {
      backgroundColor: THEME.actionPrimary,
      paddingHorizontal: 5.5,
      paddingVertical: 1.5,
      borderRadius: 4,
    },
    nextPillText: {
      color: THEME.textOnAccent,
      fontSize: 10,
      fontWeight: '900',
    },
    lessonSub: {
      color: THEME.textSecondary,
      fontSize: 12,
      lineHeight: 16,
    },
    levelPill: {
      backgroundColor: THEME.bgCard,
      borderWidth: 1,
      borderColor: THEME.borderSubtle,
      paddingHorizontal: 7,
      paddingVertical: 3,
      borderRadius: 999,
      flexShrink: 0,
    },
    levelText: {
      color: THEME.textMuted,
      fontSize: 10.5,
      fontWeight: '800',
    },
  });

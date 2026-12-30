import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  ACADEMY_CHAPTERS,
  ACADEMY_LESSONS,
  normalizeCompletedLessonIds,
} from '../../engine/academy';
import type { ThemePalette } from '../../theme/colors';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import { SheepsheadIcon } from '../ui/SheepsheadIcon';
import { triggerLightHaptic } from '../../utils/haptics';
import { AppModal } from '../ui/AppModal';
import { ChessButton } from '../ui/ChessButton';
import { Heading } from '../ui/Heading';

interface AcademyCurriculumModalProps {
  visible: boolean;
  currentLessonId: string;
  completedLessonIds: readonly string[];
  onSelectLesson: (lessonId: string) => void;
  onClose: () => void;
}

export const AcademyCurriculumModal = React.memo(function AcademyCurriculumModal({
  visible,
  currentLessonId,
  completedLessonIds,
  onSelectLesson,
  onClose,
}: AcademyCurriculumModalProps) {
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  if (!visible) return null;

  const doneSet = new Set(normalizeCompletedLessonIds(completedLessonIds));
  const doneCount = doneSet.size;
  const totalCount = ACADEMY_LESSONS.length;
  const pct = Math.round((doneCount / totalCount) * 100);

  return (
    <AppModal
      visible={visible}
      title="Coach Academy Lessons"
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close lesson selector"
        />
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View style={styles.headerText}>
              <Heading level={1} style={styles.title}>
                Coach Academy Curriculum
              </Heading>
              <Text style={styles.subtitle}>
                {doneCount}/{totalCount} lessons mastered · Tap any deal to practice live
              </Text>
            </View>
            <ChessButton title="Done" onPress={onClose} size="sm" variant="primary" />
          </View>

          <View style={styles.progressWrap}>
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${pct}%` }]} />
            </View>
          </View>

          <ScrollView
            bounces={false}
            overScrollMode="never"
            contentContainerStyle={styles.content}
          >
            {ACADEMY_CHAPTERS.map((chapter) => {
              const chapterLessons = ACADEMY_LESSONS.filter((l) => l.chapter === chapter.id);
              return (
                <View key={chapter.id} style={styles.chapterBlock}>
                  <View style={styles.chapterHead}>
                    <Text style={styles.chapterKicker}>
                      CHAPTER {chapter.number} · {chapter.title.toUpperCase()}
                    </Text>
                    <Text style={styles.chapterSub}>{chapter.subtitle}</Text>
                  </View>

                  <View style={styles.lessonList}>
                    {chapterLessons.map((lesson) => {
                      const isCurrent = lesson.id === currentLessonId;
                      const isDone = doneSet.has(lesson.id);
                      return (
                        <Pressable
                          key={lesson.id}
                          onPress={() => {
                            triggerLightHaptic();
                            onSelectLesson(lesson.id);
                            onClose();
                          }}
                          accessibilityRole="button"
                          accessibilityState={{ selected: isCurrent }}
                          accessibilityLabel={`Lesson ${lesson.number}: ${lesson.title}${isDone ? ', completed' : ''}${isCurrent ? ', current' : ''}`}
                          style={({ pressed }) => [
                            styles.lessonRow,
                            isCurrent && styles.lessonRowCurrent,
                            isDone && !isCurrent && styles.lessonRowDone,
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
      maxWidth: 660,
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
    title: {
      color: THEME.textPrimary,
      fontSize: 18,
      fontWeight: '900',
    },
    subtitle: {
      color: THEME.textSecondary,
      fontSize: 12.5,
      marginTop: 2,
    },
    progressWrap: {
      paddingHorizontal: 16,
      paddingVertical: 8,
      backgroundColor: THEME.bgInset,
      borderBottomWidth: 1,
      borderBottomColor: THEME.borderSubtle,
    },
    progressTrack: {
      height: 7,
      backgroundColor: THEME.bgCard,
      borderRadius: 4,
      overflow: 'hidden',
    },
    progressFill: {
      height: '100%',
      backgroundColor: THEME.accentEmerald,
      borderRadius: 4,
    },
    content: {
      padding: 14,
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

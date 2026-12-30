import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  ACADEMY_LESSONS,
  normalizeCompletedLessonIds,
} from '../../engine/academy';
import type { ThemePalette } from '../../theme/colors';
import { useThemedStyles } from '../../theme/ThemeContext';
import { AcademyCurriculumList } from '../academy/AcademyCurriculumList';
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
  const styles = useThemedStyles(createStyles);
  if (!visible) return null;

  const doneCount = normalizeCompletedLessonIds(completedLessonIds).length;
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
            <AcademyCurriculumList
              completedLessonIds={completedLessonIds}
              currentLessonId={currentLessonId}
              onSelectLesson={(lessonId) => {
                onSelectLesson(lessonId);
                onClose();
              }}
            />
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
    },
  });

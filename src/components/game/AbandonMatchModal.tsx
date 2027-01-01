import React from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { ActiveMatchSummary } from '../../engine/matchSession';
import type { ThemePalette } from '../../theme/colors';
import { useThemedStyles } from '../../theme/ThemeContext';
import { triggerLightHaptic } from '../../utils/haptics';
import { shouldStackModalActions } from '../../utils/modalLayout';
import { AppModal } from '../ui/AppModal';
import { ChessButton } from '../ui/ChessButton';
import { Heading } from '../ui/Heading';

interface AbandonMatchModalProps {
  visible: boolean;
  intent: 'start-new' | 'abandon-only';
  newMatchLabel?: string;
  summary: ActiveMatchSummary | null;
  onCancel: () => void;
  onResumeSaved?: () => void;
  onConfirmAbandon: () => void;
}

export const AbandonMatchModal = React.memo(function AbandonMatchModal({
  visible,
  intent,
  newMatchLabel,
  summary,
  onCancel,
  onResumeSaved,
  onConfirmAbandon,
}: AbandonMatchModalProps) {
  const styles = useThemedStyles(createStyles);
  const { width } = useWindowDimensions();
  const stackActions = shouldStackModalActions(width, 440);
  if (!visible || !summary) return null;

  const isStartNew = intent === 'start-new';
  const targetLabel = newMatchLabel?.trim() || 'a new match';

  return (
    <AppModal
      visible={visible}
      title={isStartNew ? 'Abandon Match & Start New?' : 'Abandon Saved Match?'}
      transparent
      animationType="fade"
      onRequestClose={onCancel}
    >
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onCancel}
          accessibilityRole="button"
          accessibilityLabel="Cancel and keep saved match"
        />

        <View testID="abandon-match-modal" style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.kicker}>PERMANENT ACTION · SAVED MATCH IN PROGRESS</Text>
            <Heading level={1} style={styles.title}>
              {isStartNew ? 'Abandon Match & Start New?' : 'Abandon Saved Match?'}
            </Heading>
          </View>

          <ScrollView style={styles.scroll} contentContainerStyle={styles.content} bounces={false}>
            <View style={styles.warningCard}>
              <View style={styles.topRow}>
                <Text style={styles.modeText}>{summary.modeLabel}</Text>
                <View style={styles.handPill}>
                  <Text style={styles.handPillText}>
                    {summary.handLabel} · {summary.phaseLabel}
                  </Text>
                </View>
              </View>
              <Text style={styles.rulesText}>{summary.rulesSummary}</Text>
              <Text style={styles.scoreText}>{summary.scoreSummary}</Text>
            </View>

            <Text style={styles.bodyText}>
              {isStartNew
                ? `Starting ${targetLabel} will permanently discard your paused ${summary.modeLabel} match and reset its table scoreboard. This cannot be undone.`
                : `Abandoning will permanently discard your paused ${summary.modeLabel} match and clear its table scoreboard. You will not be able to resume it.`}
            </Text>

            {isStartNew && onResumeSaved ? (
              <ChessButton
                testID="abandon-match-resume-btn"
                title="Resume Saved Match"
                variant="primary"
                size="lg"
                onPress={() => {
                  triggerLightHaptic();
                  onResumeSaved();
                }}
              />
            ) : null}

            <View style={stackActions ? styles.actionsColumn : styles.actionsRow}>
              <ChessButton
                testID="abandon-match-cancel-btn"
                title={isStartNew ? 'Cancel' : 'Keep Match'}
                variant="secondary"
                onPress={() => {
                  triggerLightHaptic();
                  onCancel();
                }}
                style={stackActions ? styles.stackedBtn : styles.cancelBtn}
              />
              <ChessButton
                testID="abandon-match-confirm-btn"
                title={isStartNew ? 'Abandon & Start New' : 'Yes, Abandon'}
                variant="danger"
                onPress={() => {
                  triggerLightHaptic();
                  onConfirmAbandon();
                }}
                style={
                  stackActions
                    ? styles.stackedBtn
                    : isStartNew
                      ? styles.confirmStartBtn
                      : styles.confirmAbandonBtn
                }
              />
            </View>
          </ScrollView>
        </View>
      </View>
    </AppModal>
  );
});

const createStyles = (THEME: ThemePalette) => StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: THEME.backdrop,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  sheet: {
    width: '100%',
    maxWidth: 460,
    maxHeight: '90%',
    backgroundColor: THEME.bgCard,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: THEME.dangerAction,
    overflow: 'hidden',
  },
  header: {
    flexShrink: 0,
    backgroundColor: THEME.bgInset,
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: THEME.dangerBorder,
  },
  scroll: {
    flexGrow: 0,
    flexShrink: 1,
  },
  kicker: {
    color: THEME.dangerText,
    fontSize: 11.5,
    fontWeight: '900',
    letterSpacing: 1.0,
    marginBottom: 2,
  },
  title: {
    color: THEME.textPrimary,
    fontSize: 19,
    fontWeight: '900',
  },
  content: {
    padding: 16,
    gap: 12,
  },
  warningCard: {
    backgroundColor: THEME.dangerSubtle,
    borderWidth: 1,
    borderColor: THEME.dangerBorder,
    borderRadius: 12,
    padding: 12,
    gap: 4,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  modeText: {
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '900',
  },
  handPill: {
    backgroundColor: THEME.bgCardElevated,
    borderWidth: 1,
    borderColor: THEME.borderGold,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 12,
    maxWidth: '100%',
    flexShrink: 1,
  },
  handPillText: {
    color: THEME.goldLight,
    fontSize: 12,
    fontWeight: '800',
    flexShrink: 1,
  },
  rulesText: {
    color: THEME.textSecondary,
    fontSize: 12.5,
    fontWeight: '600',
  },
  scoreText: {
    color: THEME.goldLight,
    fontSize: 13,
    fontWeight: '800',
    marginTop: 2,
  },
  bodyText: {
    color: THEME.textSecondary,
    fontSize: 13.5,
    lineHeight: 19.5,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 10,
    marginTop: 2,
  },
  actionsColumn: {
    flexDirection: 'column',
    gap: 10,
    marginTop: 2,
  },
  stackedBtn: {
    width: '100%',
  },
  cancelBtn: {
    flex: 1,
  },
  confirmStartBtn: {
    flex: 1.5,
  },
  confirmAbandonBtn: {
    flex: 1,
  },
});

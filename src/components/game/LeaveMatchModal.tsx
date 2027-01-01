import React, { useEffect, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { pluralize } from '../../engine/grammar';
import { ActiveMatchMode, ActiveMatchSummary } from '../../engine/matchSession';
import type { ThemePalette } from '../../theme/colors';
import { useThemedStyles } from '../../theme/ThemeContext';
import { triggerLightHaptic } from '../../utils/haptics';
import { shouldStackModalActions } from '../../utils/modalLayout';
import { AppModal } from '../ui/AppModal';
import { ChessButton } from '../ui/ChessButton';
import { Heading } from '../ui/Heading';

interface LeaveMatchModalProps {
  visible: boolean;
  summary: ActiveMatchSummary;
  mode: ActiveMatchMode;
  onKeepPlaying: () => void;
  onSaveAndLobby: () => void;
  onAbandonMatch: () => void;
}

export const LeaveMatchModal = React.memo(function LeaveMatchModal({
  visible,
  summary,
  mode,
  onKeepPlaying,
  onSaveAndLobby,
  onAbandonMatch,
}: LeaveMatchModalProps) {
  const styles = useThemedStyles(createStyles);
  const { width } = useWindowDimensions();
  const stackActions = shouldStackModalActions(width, 400);
  const [confirmingAbandon, setConfirmingAbandon] = useState(false);

  useEffect(() => {
    setConfirmingAbandon(false);
  }, [visible]);

  if (!visible) return null;

  const isBetweenHands = summary.isBetweenHands;

  const handleRequestClose = () => {
    triggerLightHaptic();
    if (confirmingAbandon) {
      setConfirmingAbandon(false);
      return;
    }
    onKeepPlaying();
  };

  return (
    <AppModal
      visible={visible}
      title={
        confirmingAbandon
          ? isBetweenHands
            ? 'End This Match?'
            : 'Abandon This Match?'
          : 'Leave the Table?'
      }
      transparent
      animationType="fade"
      onRequestClose={handleRequestClose}
    >
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={handleRequestClose}
          accessibilityRole="button"
          accessibilityLabel={
            confirmingAbandon
              ? 'Go back to leave options'
              : 'Dismiss and return to table'
          }
        />

        <View
          style={[
            styles.sheet,
            confirmingAbandon && styles.sheetDanger,
          ]}
        >
          <View
            style={[
              styles.header,
              confirmingAbandon && styles.headerDanger,
            ]}
          >
            <Text
              style={[
                styles.kicker,
                confirmingAbandon && styles.kickerDanger,
              ]}
            >
              {confirmingAbandon
                ? 'PERMANENT ACTION · CANNOT BE UNDONE'
                : isBetweenHands
                  ? 'BETWEEN HANDS · SCORES SAVED'
                  : 'MATCH IN PROGRESS'}
            </Text>
            <Heading level={1} style={styles.title}>
              {confirmingAbandon
                ? isBetweenHands
                  ? 'End This Match?'
                  : 'Abandon This Match?'
                : 'Leave the Table?'}
            </Heading>
          </View>

          <ScrollView style={styles.scroll} contentContainerStyle={styles.content} bounces={false}>
            {/* Current Match Status Box */}
            <View
              style={[
                styles.statusCard,
                confirmingAbandon && styles.statusCardDanger,
              ]}
            >
              <View style={styles.statusTopRow}>
                <Text style={styles.statusMode}>{summary.modeLabel}</Text>
                <View style={styles.handBadge}>
                  <Text style={styles.handBadgeText}>
                    {summary.handLabel} · {summary.phaseLabel}
                  </Text>
                </View>
              </View>
              <Text style={styles.statusRules}>{summary.rulesSummary}</Text>
              <Text style={styles.statusScore}>{summary.scoreSummary}</Text>
            </View>

            {confirmingAbandon ? (
              <>
                <Text style={styles.dangerBody}>
                  {isBetweenHands
                    ? `Ending this match permanently clears your running table scoreboard after ${pluralize(summary.handNumber, 'hand')}. You will not be able to resume this table from the Lobby.`
                    : `Abandoning permanently discards ${summary.handLabel} (${summary.phaseLabel}) and all cumulative table scores. This match cannot be resumed once abandoned.`}
                </Text>

                {mode === 'solo-bots' && (
                  <View style={styles.ratingNoteBox}>
                    <Text style={styles.ratingNoteText}>
                      Any career stats from previously completed hands are already saved.
                    </Text>
                  </View>
                )}

                <View style={stackActions ? styles.confirmColumn : styles.confirmRow}>
                  <ChessButton
                    title="Keep Match"
                    variant="secondary"
                    onPress={() => {
                      triggerLightHaptic();
                      setConfirmingAbandon(false);
                    }}
                    style={stackActions ? styles.confirmBtnStacked : styles.confirmBtn}
                  />
                  <ChessButton
                    title={isBetweenHands ? 'Yes, End Match' : 'Yes, Abandon'}
                    variant="danger"
                    onPress={() => {
                      triggerLightHaptic();
                      onAbandonMatch();
                    }}
                    style={stackActions ? styles.confirmBtnStacked : styles.confirmBtn}
                  />
                </View>
              </>
            ) : (
              <>
                <Text style={styles.bodyText}>
                  {isBetweenHands
                    ? 'Your table scoreboard is automatically saved. Return to the Lobby anytime without losing your progress.'
                    : 'Your current hand and table scores are saved automatically. You can pause and resume from the Lobby whenever you come back.'}
                </Text>

                <View style={styles.primaryActions}>
                  <ChessButton
                    title={isBetweenHands ? 'Back to Hand Summary' : 'Keep Playing'}
                    variant="primary"
                    size="lg"
                    onPress={() => {
                      triggerLightHaptic();
                      onKeepPlaying();
                    }}
                  />
                  <ChessButton
                    title="Save & Go to Lobby"
                    subtitle={
                      isBetweenHands
                        ? 'Keep scoreboard & return later'
                        : 'Pause hand & return anytime'
                    }
                    variant="coach"
                    size="md"
                    onPress={() => {
                      triggerLightHaptic();
                      onSaveAndLobby();
                    }}
                  />
                </View>

                <View style={styles.dividerRow}>
                  <View style={styles.dividerLine} />
                  <Text style={styles.dividerText}>OR</Text>
                  <View style={styles.dividerLine} />
                </View>

                <Pressable
                  onPress={() => {
                    triggerLightHaptic();
                    setConfirmingAbandon(true);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={isBetweenHands ? 'End Match' : 'Abandon Match'}
                  style={({ pressed }) => [
                    styles.abandonOutlineBtn,
                    pressed && styles.abandonOutlineBtnPressed,
                  ]}
                >
                  <Text style={styles.abandonOutlineTitle}>
                    {isBetweenHands ? 'End Match' : 'Abandon Match'}
                  </Text>
                  <Text style={styles.abandonOutlineSub}>
                    {isBetweenHands
                      ? 'Clear table scoreboard & return to lobby'
                      : 'Discard current hand & reset table scores'}
                  </Text>
                </Pressable>
              </>
            )}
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
    borderColor: THEME.borderStrong,
    overflow: 'hidden',
  },
  sheetDanger: {
    borderColor: THEME.dangerAction,
  },
  header: {
    flexShrink: 0,
    backgroundColor: THEME.bgInset,
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: THEME.borderSubtle,
  },
  scroll: {
    flexGrow: 0,
    flexShrink: 1,
  },
  headerDanger: {
    borderBottomColor: THEME.dangerBorder,
  },
  kicker: {
    color: THEME.accentEmeraldText,
    fontSize: 10.5,
    fontWeight: '900',
    letterSpacing: 1.0,
    marginBottom: 2,
  },
  kickerDanger: {
    color: THEME.dangerText,
  },
  title: {
    color: THEME.textPrimary,
    fontSize: 20,
    fontWeight: '900',
  },
  content: {
    padding: 16,
    gap: 12,
  },
  statusCard: {
    backgroundColor: THEME.bgDeep,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    borderRadius: 12,
    padding: 12,
    gap: 4,
  },
  statusCardDanger: {
    backgroundColor: THEME.dangerSubtle,
    borderColor: THEME.dangerBorder,
  },
  statusTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  statusMode: {
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '900',
  },
  handBadge: {
    backgroundColor: THEME.bgCardElevated,
    borderWidth: 1,
    borderColor: THEME.borderGold,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 12,
    maxWidth: '100%',
    flexShrink: 1,
  },
  handBadgeText: {
    color: THEME.goldLight,
    fontSize: 11,
    fontWeight: '800',
    flexShrink: 1,
  },
  statusRules: {
    color: THEME.textMuted,
    fontSize: 12,
    fontWeight: '600',
  },
  statusScore: {
    color: THEME.accentEmeraldText,
    fontSize: 13,
    fontWeight: '800',
    marginTop: 2,
  },
  bodyText: {
    color: THEME.textSecondary,
    fontSize: 13.5,
    lineHeight: 19.5,
  },
  dangerBody: {
    color: THEME.textPrimary,
    fontSize: 13.5,
    lineHeight: 19.5,
  },
  ratingNoteBox: {
    backgroundColor: THEME.bgInset,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  ratingNoteText: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 17,
  },
  primaryActions: {
    gap: 9,
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginVertical: 2,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: THEME.borderSubtle,
  },
  dividerText: {
    color: THEME.textMuted,
    fontSize: 10.5,
    fontWeight: '900',
    letterSpacing: 1.0,
  },
  abandonOutlineBtn: {
    borderWidth: 1.5,
    borderColor: THEME.dangerBorder,
    backgroundColor: THEME.dangerSubtle,
    borderRadius: 11,
    paddingHorizontal: 14,
    paddingVertical: 11,
    alignItems: 'center',
  },
  abandonOutlineBtnPressed: {
    backgroundColor: THEME.dangerSubtleStrong,
  },
  abandonOutlineTitle: {
    color: THEME.dangerText,
    fontSize: 14.5,
    fontWeight: '800',
  },
  abandonOutlineSub: {
    color: THEME.textSecondary,
    fontSize: 11.5,
    fontWeight: '600',
    marginTop: 2,
    textAlign: 'center',
  },
  confirmRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 10,
    marginTop: 4,
  },
  confirmColumn: {
    flexDirection: 'column',
    gap: 10,
    marginTop: 4,
  },
  confirmBtnStacked: {
    width: '100%',
  },
  confirmBtn: {
    flex: 1,
  },
});

import React from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AnimationSpeed } from '../../engine/settingsValidation';
import { formatHandAndTableRounds } from '../../engine/tableLayout';
import { formatAnimationSpeedLabel, formatTrickPauseLabel } from '../../engine/tablePace';
import { CoachAssistMode, DeckColorMode, DeckStyleId, ResolvedTheme, ThemeMode } from '../../engine/types';
import type { ThemePalette } from '../../theme/colors';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import { clampSafeAreaInset } from '../../utils/authSheet';
import { triggerLightHaptic } from '../../utils/haptics';
import {
  getCoachModeIconName,
  getSoundIconName,
  getTalkIconName,
  getThemeIconName,
  type SheepsheadIconName,
} from '../../utils/sheepsheadIcons';
import { DECK_STYLES } from '../cards/deckStyles';
import { AppModal } from '../ui/AppModal';
import { Heading } from '../ui/Heading';
import { SheepsheadIcon } from '../ui/SheepsheadIcon';
import { SuitText } from '../ui/SuitText';

interface MobileTableMenuModalProps {
  visible: boolean;
  handNumber: number;
  playerCount?: number;
  contractStatus: string;
  colorMode: DeckColorMode;
  deckStyle: DeckStyleId;
  soundEnabled: boolean;
  showBotBanter: boolean;
  supportsBotBanter: boolean;
  supportsCoachLive: boolean;
  coachMode: CoachAssistMode;
  canCustomizeProgression: boolean;
  autoAdvanceTricks: boolean;
  animationSpeed: AnimationSpeed;
  onClose: () => void;
  onToggleSound: () => void;
  onToggleBotBanter: () => void;
  onCycleCoachMode: () => void;
  onToggleAutoAdvance: () => void;
  onCycleAnimationSpeed: () => void;
  onCycleDeckStyle: () => void;
  onCopyInvite?: () => void;
  inviteCopied?: boolean;
  onRequestLeave?: () => void;
  leaveLabel?: string;
  academyMenu?: {
    lessonLabel: string;
    guidedMode: boolean;
    onOpenCurriculum: () => void;
    onOpenGuide: () => void;
    onToggleGuidedMode: () => void;
    onReplayLesson: () => void;
  };
}

function MenuRow({
  icon,
  label,
  value,
  active = false,
  highlightGold = false,
  onPress,
  accessibilityLabel,
}: {
  icon: SheepsheadIconName;
  label: string;
  value?: string;
  active?: boolean;
  highlightGold?: boolean;
  onPress: () => void;
  accessibilityLabel?: string;
}) {
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  const iconColor = highlightGold
    ? THEME.goldLight
    : active
      ? THEME.accentEmeraldText
      : THEME.textSecondary;
  return (
    <Pressable
      onPress={() => {
        triggerLightHaptic();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? (value ? `${label}: ${value}` : label)}
      style={({ pressed }) => [
        styles.row,
        active && styles.rowActive,
        highlightGold && styles.rowGold,
        pressed && styles.rowPressed,
      ]}
    >
      <View style={styles.rowLeft}>
        <View style={styles.rowIconWrap}>
          <SheepsheadIcon name={icon} size={18} color={iconColor} decorative />
        </View>
        <Text style={styles.rowLabel}>{label}</Text>
      </View>
      {value ? (
        <View
          style={[
            styles.valuePill,
            active && styles.valuePillActive,
            highlightGold && styles.valuePillGold,
          ]}
        >
          <Text
            style={[
              styles.valueText,
              active && styles.valueTextActive,
              highlightGold && styles.valueTextGold,
            ]}
          >
            {value}
          </Text>
        </View>
      ) : (
        <Text style={styles.chevron}>›</Text>
      )}
    </Pressable>
  );
}

export const MobileTableMenuModal = React.memo(function MobileTableMenuModal({
  visible,
  handNumber,
  playerCount = 5,
  contractStatus,
  colorMode,
  deckStyle,
  soundEnabled,
  showBotBanter,
  supportsBotBanter,
  supportsCoachLive,
  coachMode,
  canCustomizeProgression,
  autoAdvanceTricks,
  animationSpeed,
  onClose,
  onToggleSound,
  onToggleBotBanter,
  onCycleCoachMode,
  onToggleAutoAdvance,
  onCycleAnimationSpeed,
  onCycleDeckStyle,
  onCopyInvite,
  inviteCopied = false,
  onRequestLeave,
  leaveLabel = 'Leave / Pause Match',
  academyMenu,
}: MobileTableMenuModalProps) {
  const styles = useThemedStyles(createStyles);
  const { themeMode, resolvedTheme, cycleThemeMode } = useTheme();
  const insets = useSafeAreaInsets();
  if (!visible) return null;

  const currentDeck = DECK_STYLES.find((d) => d.id === deckStyle) ?? DECK_STYLES[0];
  const coachLabel =
    coachMode === 'coach' ? 'Coach ON' : coachMode === 'hints' ? 'Hints Only' : 'Solo';
  const themeLabel = formatThemeMenuLabel(themeMode, resolvedTheme);
  const rounds = formatHandAndTableRounds(handNumber, playerCount);

  return (
    <AppModal
      visible={visible}
      title="Table Options"
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={[styles.backdrop, { paddingTop: clampSafeAreaInset(insets.top) }]}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close table menu"
        />

        <View style={styles.sheet}>
          <View style={styles.header}>
            <View style={styles.headerText}>
              <Heading level={1} style={styles.kicker}>
                {academyMenu
                  ? `LESSON ${academyMenu.lessonLabel} · TABLE OPTIONS`
                  : `${rounds.menuKicker} · TABLE OPTIONS`}
              </Heading>
              <SuitText
                text={contractStatus}
                colorMode={colorMode}
                style={styles.contractTitle}
                numberOfLines={2}
              />
            </View>
            <Pressable
              onPress={onClose}
              style={styles.closeBtn}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Close menu"
            >
              <Text style={styles.closeText}>✕</Text>
            </Pressable>
          </View>

          <ScrollView
            contentContainerStyle={[
              styles.body,
              {
                paddingBottom: 20 + clampSafeAreaInset(insets.bottom),
                paddingLeft: 12 + clampSafeAreaInset(insets.left),
                paddingRight: 12 + clampSafeAreaInset(insets.right),
              },
            ]}
            bounces={false}
          >
            {academyMenu && (
              <>
                <MenuRow
                  icon="academy"
                  label="All Academy Lessons"
                  value={academyMenu.lessonLabel}
                  active
                  onPress={() => {
                    onClose();
                    academyMenu.onOpenCurriculum();
                  }}
                />
                <MenuRow
                  icon="guide"
                  label="Lesson Guide & Visual Aid"
                  onPress={() => {
                    onClose();
                    academyMenu.onOpenGuide();
                  }}
                />
                <MenuRow
                  icon="guided-compass"
                  label="Guided Mode"
                  value={academyMenu.guidedMode ? 'On' : 'Free Play'}
                  active={academyMenu.guidedMode}
                  onPress={academyMenu.onToggleGuidedMode}
                />
                <MenuRow
                  icon="replay"
                  label="Replay This Lesson"
                  onPress={() => {
                    onClose();
                    academyMenu.onReplayLesson();
                  }}
                />
                <View style={styles.divider} />
              </>
            )}

            {canCustomizeProgression && (
              <>
                <MenuRow
                  icon="auto-advance"
                  label="Auto-Advance Tricks"
                  value={autoAdvanceTricks ? 'Auto ✓' : 'Manual'}
                  active={autoAdvanceTricks}
                  onPress={onToggleAutoAdvance}
                />
                {autoAdvanceTricks && (
                  <MenuRow
                    icon="pace-timer"
                    label="Table Pace"
                    value={`${formatAnimationSpeedLabel(animationSpeed)} (${formatTrickPauseLabel(animationSpeed)})`}
                    onPress={onCycleAnimationSpeed}
                  />
                )}
              </>
            )}

            {supportsCoachLive && (
              <MenuRow
                icon={getCoachModeIconName(coachMode)}
                label="Coach Assist"
                value={coachLabel}
                active={coachMode !== 'challenge'}
                onPress={onCycleCoachMode}
              />
            )}

            <MenuRow
              icon={getSoundIconName(soundEnabled)}
              label="Card Sound Effects"
              value={soundEnabled ? 'On' : 'Muted'}
              active={soundEnabled}
              onPress={onToggleSound}
            />

            {supportsBotBanter && (
              <MenuRow
                icon={getTalkIconName(showBotBanter)}
                label="Table Talk (Bot Chat)"
                value={showBotBanter ? 'On' : 'Off'}
                active={showBotBanter}
                onPress={onToggleBotBanter}
              />
            )}

            <MenuRow
              icon="deck"
              label="Card Deck Style"
              value={currentDeck.name}
              onPress={onCycleDeckStyle}
            />

            <MenuRow
              icon={getThemeIconName(resolvedTheme)}
              label="Theme"
              value={themeLabel}
              active={themeMode === 'system'}
              onPress={cycleThemeMode}
              accessibilityLabel={`Theme: ${themeLabel}. Tap to switch theme`}
            />

            {onCopyInvite && (
              <MenuRow
                icon={inviteCopied ? 'verified' : 'invite-link'}
                label={inviteCopied ? 'Invite Link Copied!' : 'Copy Invite Link'}
                active={inviteCopied}
                onPress={onCopyInvite}
              />
            )}

            {onRequestLeave && (
              <>
                <View style={styles.divider} />
                <MenuRow
                  icon="chevron-left"
                  label={leaveLabel}
                  highlightGold
                  accessibilityLabel={
                    leaveLabel === 'Leave Table'
                      ? 'Leave table'
                      : leaveLabel === 'Back to Lobby'
                        ? 'Back to Lobby'
                        : 'Leave or pause match'
                  }
                  onPress={() => {
                    onClose();
                    onRequestLeave();
                  }}
                />
              </>
            )}
          </ScrollView>
        </View>
      </View>
    </AppModal>
  );
});

function formatThemeMenuLabel(themeMode: ThemeMode, resolvedTheme: ResolvedTheme): string {
  const cap = resolvedTheme === 'light' ? 'Light' : 'Dark';
  if (themeMode === 'system') return `System (${cap})`;
  return themeMode === 'light' ? 'Light' : 'Dark';
}

const createStyles = (THEME: ThemePalette) => StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: THEME.backdropSoft,
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  sheet: {
    width: '100%',
    maxWidth: 480,
    maxHeight: '82%',
    backgroundColor: THEME.bgCard,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    borderWidth: 1.5,
    borderBottomWidth: 0,
    borderColor: THEME.borderStrong,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: THEME.borderSubtle,
    backgroundColor: THEME.bgDeep,
  },
  headerText: {
    flex: 1,
    minWidth: 0,
  },
  kicker: {
    color: THEME.textMuted,
    fontSize: 11.5,
    fontWeight: '900',
    letterSpacing: 0.9,
  },
  contractTitle: {
    color: THEME.goldLight,
    fontSize: 14.5,
    fontWeight: '800',
    marginTop: 2,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeText: {
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '800',
  },
  body: {
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 20,
    gap: 6,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: THEME.bgInset,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    borderRadius: 11,
    paddingHorizontal: 12,
    minHeight: 46,
    gap: 10,
  },
  rowActive: {
    borderColor: THEME.accentEmeraldBorder,
    backgroundColor: THEME.accentEmeraldSubtle,
  },
  rowGold: {
    borderColor: THEME.borderGold,
    backgroundColor: THEME.goldSubtle,
  },
  rowPressed: {
    opacity: 0.8,
  },
  rowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    minWidth: 0,
  },
  rowIconWrap: {
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowLabel: {
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '700',
    flexShrink: 1,
  },
  valuePill: {
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  valuePillActive: {
    borderColor: THEME.accentEmerald,
    backgroundColor: THEME.accentEmeraldSubtleStrong,
  },
  valuePillGold: {
    borderColor: THEME.gold,
    backgroundColor: THEME.goldSubtleStrong,
  },
  valueText: {
    color: THEME.textSecondary,
    fontSize: 12.5,
    fontWeight: '800',
  },
  valueTextActive: {
    color: THEME.accentEmeraldText,
  },
  valueTextGold: {
    color: THEME.goldLight,
  },
  chevron: {
    color: THEME.textMuted,
    fontSize: 20,
    fontWeight: '700',
    paddingRight: 2,
  },
  divider: {
    height: 1,
    backgroundColor: THEME.borderSubtle,
    marginVertical: 4,
  },
});

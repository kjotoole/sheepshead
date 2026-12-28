import React from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { AnimationSpeed } from '../../engine/settingsValidation';
import { formatAnimationSpeedLabel, formatTrickPauseLabel } from '../../engine/tablePace';
import { CoachAssistMode, DeckColorMode, DeckStyleId, ResolvedTheme, ThemeMode } from '../../engine/types';
import type { ThemePalette } from '../../theme/colors';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import { triggerLightHaptic } from '../../utils/haptics';
import { DECK_STYLES } from '../cards/deckStyles';
import { AppModal } from '../ui/AppModal';
import { Heading } from '../ui/Heading';
import { SuitText } from '../ui/SuitText';

interface MobileTableMenuModalProps {
  visible: boolean;
  handNumber: number;
  contractStatus: string;
  colorMode: DeckColorMode;
  deckStyle: DeckStyleId;
  soundEnabled: boolean;
  showBotBanter: boolean;
  supportsBotBanter: boolean;
  supportsAutoSim: boolean;
  autoPlay: boolean;
  supportsCoachLive: boolean;
  coachMode: CoachAssistMode;
  canCustomizeProgression: boolean;
  autoAdvanceTricks: boolean;
  animationSpeed: AnimationSpeed;
  onClose: () => void;
  onToggleSound: () => void;
  onToggleBotBanter: () => void;
  onToggleAutoPlay: () => void;
  onCycleCoachMode: () => void;
  onToggleAutoAdvance: () => void;
  onCycleAnimationSpeed: () => void;
  onCycleDeckStyle: () => void;
  onOpenRules: () => void;
  onOpenSettings: () => void;
  onOpenAcademy?: () => void;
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
  icon: string;
  label: string;
  value?: string;
  active?: boolean;
  highlightGold?: boolean;
  onPress: () => void;
  accessibilityLabel?: string;
}) {
  const styles = useThemedStyles(createStyles);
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
        <Text style={styles.rowIcon}>{icon}</Text>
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
  contractStatus,
  colorMode,
  deckStyle,
  soundEnabled,
  showBotBanter,
  supportsBotBanter,
  supportsAutoSim,
  autoPlay,
  supportsCoachLive,
  coachMode,
  canCustomizeProgression,
  autoAdvanceTricks,
  animationSpeed,
  onClose,
  onToggleSound,
  onToggleBotBanter,
  onToggleAutoPlay,
  onCycleCoachMode,
  onToggleAutoAdvance,
  onCycleAnimationSpeed,
  onCycleDeckStyle,
  onOpenRules,
  onOpenSettings,
  onOpenAcademy,
  academyMenu,
}: MobileTableMenuModalProps) {
  const styles = useThemedStyles(createStyles);
  const { themeMode, resolvedTheme, cycleThemeMode } = useTheme();
  if (!visible) return null;

  const currentDeck = DECK_STYLES.find((d) => d.id === deckStyle) ?? DECK_STYLES[0];
  const coachLabel =
    coachMode === 'coach' ? 'Coach ON' : coachMode === 'hints' ? 'Hints Only' : 'Solo';
  const themeLabel = formatThemeMenuLabel(themeMode, resolvedTheme);

  return (
    <AppModal
      visible={visible}
      title="Table Options"
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close table menu"
        />

        <View style={styles.sheet}>
          <View style={styles.header}>
            <View style={styles.headerText}>
              <Heading level={1} style={styles.kicker}>HAND #{handNumber} · TABLE OPTIONS</Heading>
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

          <ScrollView contentContainerStyle={styles.body} bounces={false}>
            {academyMenu && (
              <>
                <MenuRow
                  icon="🎓"
                  label="All Academy Lessons"
                  value={academyMenu.lessonLabel}
                  active
                  onPress={() => {
                    onClose();
                    academyMenu.onOpenCurriculum();
                  }}
                />
                <MenuRow
                  icon="📘"
                  label="Lesson Guide & Visual Aid"
                  onPress={() => {
                    onClose();
                    academyMenu.onOpenGuide();
                  }}
                />
                <MenuRow
                  icon="🧭"
                  label="Guided Mode"
                  value={academyMenu.guidedMode ? 'On' : 'Free Play'}
                  active={academyMenu.guidedMode}
                  onPress={academyMenu.onToggleGuidedMode}
                />
                <MenuRow
                  icon="↺"
                  label="Replay This Lesson"
                  onPress={() => {
                    onClose();
                    academyMenu.onReplayLesson();
                  }}
                />
                <View style={styles.divider} />
              </>
            )}

            {canCustomizeProgression && !autoPlay && (
              <>
                <MenuRow
                  icon="⏭️"
                  label="Auto-Advance Tricks"
                  value={autoAdvanceTricks ? 'Auto ✓' : 'Manual'}
                  active={autoAdvanceTricks}
                  onPress={onToggleAutoAdvance}
                />
                {autoAdvanceTricks && (
                  <MenuRow
                    icon="⏱️"
                    label="Table Pace"
                    value={`${formatAnimationSpeedLabel(animationSpeed)} (${formatTrickPauseLabel(animationSpeed)})`}
                    onPress={onCycleAnimationSpeed}
                  />
                )}
              </>
            )}

            {supportsAutoSim && (
              <MenuRow
                icon={autoPlay ? '⏸' : '▶'}
                label="Auto-Play"
                value={autoPlay ? 'Running' : 'Off'}
                highlightGold={autoPlay}
                onPress={() => {
                  onToggleAutoPlay();
                  onClose();
                }}
              />
            )}

            {supportsCoachLive && (
              <MenuRow
                icon="💡"
                label="Coach Assist"
                value={coachLabel}
                active={coachMode !== 'challenge'}
                onPress={onCycleCoachMode}
              />
            )}

            <MenuRow
              icon={soundEnabled ? '🔊' : '🔇'}
              label="Card Sound Effects"
              value={soundEnabled ? 'On' : 'Muted'}
              active={soundEnabled}
              onPress={onToggleSound}
            />

            {supportsBotBanter && (
              <MenuRow
                icon="💬"
                label="Table Talk (Bot Chat)"
                value={showBotBanter ? 'On' : 'Off'}
                active={showBotBanter}
                onPress={onToggleBotBanter}
              />
            )}

            <MenuRow
              icon="🃏"
              label="Card Deck Style"
              value={currentDeck.name}
              onPress={onCycleDeckStyle}
            />

            <MenuRow
              icon={resolvedTheme === 'light' ? '☀️' : '🌙'}
              label="Theme"
              value={themeLabel}
              active={themeMode === 'system'}
              onPress={cycleThemeMode}
              accessibilityLabel={`Theme: ${themeLabel}. Tap to switch theme`}
            />

            <View style={styles.divider} />

            <MenuRow
              icon="📖"
              label="Quick Rules & Trump Order"
              onPress={() => {
                onClose();
                onOpenRules();
              }}
            />

            {onOpenAcademy && !academyMenu && (
              <MenuRow
                icon="🎓"
                label="Coach Academy (Tutorial)"
                onPress={() => {
                  onClose();
                  onOpenAcademy();
                }}
              />
            )}

            <MenuRow
              icon="⚙️"
              label="Full Settings"
              onPress={() => {
                onClose();
                onOpenSettings();
              }}
            />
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
  rowIcon: {
    fontSize: 16,
    width: 22,
    textAlign: 'center',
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

import React, { useEffect, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { RuleReminderContent } from '../../engine/ruleReminders';
import { DeckColorMode } from '../../engine/types';
import type { ThemePalette } from '../../theme/colors';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import { AppModal } from '../ui/AppModal';
import { ChessButton } from '../ui/ChessButton';
import { Heading } from '../ui/Heading';
import { SheepsheadIcon } from '../ui/SheepsheadIcon';
import { SuitText } from '../ui/SuitText';

interface RuleReminderModalProps {
  visible: boolean;
  reminder: RuleReminderContent | null;
  colorMode?: DeckColorMode;
  onDismiss: (dontShowAgain: boolean) => void;
}

export const RuleReminderModal = React.memo(function RuleReminderModal({
  visible,
  reminder,
  colorMode = '4-color',
  onDismiss,
}: RuleReminderModalProps) {
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [dontShowAgain, setDontShowAgain] = useState(false);

  useEffect(() => {
    setDontShowAgain(false);
  }, [visible, reminder?.id]);

  if (!visible || !reminder) {
    return null;
  }

  return (
    <AppModal
      visible={visible}
      title={reminder.title}
      transparent
      animationType="fade"
      onRequestClose={() => onDismiss(false)}
    >
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={() => onDismiss(false)}
          accessibilityRole="button"
          accessibilityLabel={`Dismiss ${reminder.title}`}
        />

        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.kicker}>{reminder.kicker}</Text>
            <Heading level={1} style={styles.title}>
              <SuitText
                text={reminder.title}
                colorMode={colorMode}
                style={styles.title}
              />
            </Heading>
          </View>

          <ScrollView contentContainerStyle={styles.content} bounces={false}>
            <SuitText
              text={reminder.intro}
              colorMode={colorMode}
              style={styles.bodyText}
            />

            <View style={styles.rulesCard}>
              {reminder.rules.map((rule, idx) => (
                <View
                  key={rule.label}
                  style={[styles.ruleRow, idx > 0 && styles.ruleRowBorder]}
                >
                  <SuitText
                    text={rule.label}
                    colorMode={colorMode}
                    style={styles.ruleLabel}
                  />
                  <SuitText
                    text={rule.text}
                    colorMode={colorMode}
                    style={styles.ruleText}
                  />
                </View>
              ))}
            </View>

            <View style={styles.tipBox}>
              <SuitText
                text={reminder.tip}
                colorMode={colorMode}
                style={styles.tipText}
              />
            </View>
          </ScrollView>

          <View style={styles.footer}>
            {/* Do Not Show Again Checkbox */}
            <Pressable
              onPress={() => setDontShowAgain((prev) => !prev)}
              hitSlop={4}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: dontShowAgain }}
              aria-checked={dontShowAgain}
              accessibilityLabel="Don't show this reminder again"
              style={({ pressed }) => [
                styles.checkboxRow,
                pressed && styles.checkboxRowPressed,
              ]}
            >
              <View
                style={[
                  styles.checkboxBox,
                  dontShowAgain && styles.checkboxBoxChecked,
                ]}
              >
                {dontShowAgain ? (
                  <SheepsheadIcon name="check" size={13} color={THEME.textOnAccent} decorative />
                ) : null}
              </View>
              <View style={styles.checkboxTextCol}>
                <Text style={styles.checkboxLabel}>
                  Don&apos;t show this reminder again
                </Text>
                <Text style={styles.checkboxSub}>
                  Turn it back on anytime in Settings → Rules &amp; Coach.
                </Text>
              </View>
            </Pressable>

            <View style={styles.actionsRow}>
              <ChessButton
                title={reminder.ctaLabel}
                variant="gold"
                onPress={() => onDismiss(dontShowAgain)}
                style={styles.actionBtn}
              />
            </View>
          </View>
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
    padding: 14,
  },
  sheet: {
    width: '100%',
    maxWidth: 460,
    maxHeight: '92%',
    backgroundColor: THEME.bgCard,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: THEME.borderGold,
    overflow: 'hidden',
  },
  header: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: THEME.borderSubtle,
  },
  kicker: {
    color: THEME.goldLight,
    fontSize: 11.5,
    fontWeight: '900',
    letterSpacing: 1.0,
    marginBottom: 2,
  },
  title: {
    color: THEME.textPrimary,
    fontSize: 18,
    fontWeight: '900',
  },
  content: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 10,
  },
  footer: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 14,
    gap: 10,
    borderTopWidth: 1,
    borderTopColor: THEME.borderSubtle,
    backgroundColor: THEME.bgCard,
  },
  bodyText: {
    color: THEME.textSecondary,
    fontSize: 14,
    lineHeight: 20,
  },
  rulesCard: {
    backgroundColor: THEME.bgDeep,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    borderRadius: 12,
    overflow: 'hidden',
  },
  ruleRow: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    gap: 2,
  },
  ruleRowBorder: {
    borderTopWidth: 1,
    borderTopColor: THEME.borderSubtle,
  },
  ruleLabel: {
    color: THEME.goldLight,
    fontSize: 12.5,
    fontWeight: '900',
    letterSpacing: 0.3,
  },
  ruleText: {
    color: THEME.textSecondary,
    fontSize: 13.5,
    lineHeight: 18.5,
  },
  tipBox: {
    backgroundColor: THEME.goldSubtle,
    borderWidth: 1,
    borderColor: THEME.borderGold,
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  tipText: {
    color: THEME.goldLight,
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 18,
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingVertical: 2,
  },
  checkboxRowPressed: {
    opacity: 0.8,
  },
  checkboxBox: {
    width: 20,
    height: 20,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: THEME.borderStrong,
    backgroundColor: THEME.bgInset,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  checkboxBoxChecked: {
    backgroundColor: THEME.actionPrimary,
    borderColor: THEME.accentEmerald,
  },
  checkboxMark: {
    color: THEME.textOnAccent,
    fontSize: 13,
    fontWeight: '900',
    lineHeight: 15,
  },
  checkboxTextCol: {
    flex: 1,
    gap: 1,
  },
  checkboxLabel: {
    color: THEME.textPrimary,
    fontSize: 13.5,
    fontWeight: '700',
  },
  checkboxSub: {
    color: THEME.textMuted,
    fontSize: 11.5,
    lineHeight: 15.5,
  },
  actionsRow: {
    flexDirection: 'row',
  },
  actionBtn: {
    flex: 1,
  },
});

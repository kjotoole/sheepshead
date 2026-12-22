import React, { useEffect, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { pluralize } from '../../engine/grammar';
import { PlayerCount } from '../../engine/types';
import { THEME } from '../../theme/colors';
import { ChessButton } from '../ui/ChessButton';

interface LeasterRulesModalProps {
  visible: boolean;
  playerCount: PlayerCount;
  doublerMultiplier?: number;
  blindCount?: number;
  onDismiss: (dontShowAgain: boolean) => void;
}

export const LeasterRulesModal = React.memo(function LeasterRulesModal({
  visible,
  playerCount,
  doublerMultiplier = 1,
  blindCount = 2,
  onDismiss,
}: LeasterRulesModalProps) {
  const [dontShowAgain, setDontShowAgain] = useState(false);

  useEffect(() => {
    setDontShowAgain(false);
  }, [visible]);

  if (!visible) {
    return null;
  }

  const totalTricks = playerCount === 5 ? 6 : 10;
  const opponents = playerCount - 1;
  const safeMult = doublerMultiplier > 1 ? doublerMultiplier : 1;
  const totalPayout = opponents * safeMult;
  const kicker =
    safeMult > 1 ? `ALL PASSED · LEASTER · ${safeMult}× DOUBLER` : 'ALL PASSED · LEASTER';

  const rules: { label: string; text: string }[] = [
    {
      label: 'Goal: Lowest Points',
      text: 'Take at least 1 trick with the fewest points. Taking 0 tricks disqualifies you.',
    },
    {
      label: 'The Blind',
      text: `The ${pluralize(blindCount, 'card')} go to the winner of the last trick (trick ${totalTricks}).`,
    },
    {
      label: 'Scoring',
      text:
        safeMult > 1
          ? `Winner collects ${safeMult} from each of the other ${opponents} players (+${totalPayout} total).`
          : `Winner collects 1 from each of the other ${opponents} players (+${totalPayout} total).`,
    },
    {
      label: 'Ties & Bonuses',
      text: 'Point ties break by fewest tricks (exact tie is a push). Schneider, Schwarz, cracking, and Bump do not apply.',
    },
  ];

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() => onDismiss(false)}
    >
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={() => onDismiss(false)}
          accessibilityRole="button"
          accessibilityLabel="Dismiss Leaster rules"
        />

        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.kicker}>{kicker}</Text>
            <Text style={styles.title}>Leaster Rules</Text>
          </View>

          <ScrollView contentContainerStyle={styles.content} bounces={false}>
            <Text style={styles.bodyText}>
              Everyone passed—every player for themselves. No teams, no partner, no cracking.
            </Text>

            <View style={styles.rulesCard}>
              {rules.map((rule, idx) => (
                <View
                  key={rule.label}
                  style={[styles.ruleRow, idx > 0 && styles.ruleRowBorder]}
                >
                  <Text style={styles.ruleLabel}>{rule.label}</Text>
                  <Text style={styles.ruleText}>{rule.text}</Text>
                </View>
              ))}
            </View>

            <View style={styles.tipBox}>
              <Text style={styles.tipText}>
                Tip: Shed A, 10, and K onto tricks others are winning, and avoid taking the last trick with a loaded blind.
              </Text>
            </View>
          </ScrollView>

          <View style={styles.footer}>
            {/* Do Not Show Again Checkbox */}
            <Pressable
              onPress={() => setDontShowAgain((prev) => !prev)}
              hitSlop={4}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: dontShowAgain }}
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
                {dontShowAgain ? <Text style={styles.checkboxMark}>✓</Text> : null}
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
                title="Got It — Play Leaster"
                variant="gold"
                onPress={() => onDismiss(dontShowAgain)}
                style={styles.actionBtn}
              />
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
});

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(18, 17, 15, 0.82)',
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
    fontSize: 10.5,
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
    fontSize: 13,
    lineHeight: 18.5,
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
    fontSize: 11.5,
    fontWeight: '900',
    letterSpacing: 0.3,
  },
  ruleText: {
    color: THEME.textSecondary,
    fontSize: 12.5,
    lineHeight: 17,
  },
  tipBox: {
    backgroundColor: 'rgba(247, 198, 49, 0.1)',
    borderWidth: 1,
    borderColor: THEME.borderGold,
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  tipText: {
    color: THEME.goldLight,
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 16.5,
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
    backgroundColor: THEME.chessGreen,
    borderColor: THEME.chessGreen,
  },
  checkboxMark: {
    color: '#FFFFFF',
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

import React, { useEffect, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { PrePickGoAloneWarning } from '../../engine/rules';
import type { ThemePalette } from '../../theme/colors';
import { useThemedStyles } from '../../theme/ThemeContext';
import { formatAccessibleSuitText } from '../../utils/suitText';
import { AppModal } from '../ui/AppModal';
import { ChessButton } from '../ui/ChessButton';
import { Heading } from '../ui/Heading';
import { SuitText } from '../ui/SuitText';

interface SoloPickConfirmModalProps {
  visible: boolean;
  warning: PrePickGoAloneWarning | null;
  onCancel: () => void;
  onPass: () => void;
  onConfirm: (dontShowAgain: boolean) => void;
}

export const SoloPickConfirmModal = React.memo(function SoloPickConfirmModal({
  visible,
  warning,
  onCancel,
  onPass,
  onConfirm,
}: SoloPickConfirmModalProps) {
  const styles = useThemedStyles(createStyles);
  const [dontShowAgain, setDontShowAgain] = useState(false);

  useEffect(() => {
    setDontShowAgain(false);
  }, [visible]);

  if (!visible || !warning || !warning.forcesGoAlone) {
    return null;
  }

  const isBothJacks = warning.reason === 'holding-jack-diamonds';
  const isNoFail = warning.reason === 'no-fail-cards';

  const kicker = warning.isCertain
    ? 'GOING IT ALONE · 1 VS. 4 (4× STAKES)'
    : 'GOING IT ALONE RISK · 1 VS. 4 (4× STAKES)';

  const title = isBothJacks
    ? 'You Hold J♦ — Going Alone'
    : isNoFail
      ? 'No Fail Cards in Hand'
      : 'No Callable Partner Right Now';

  let explanation: string;
  let extraNote: string | null = null;
  let tip: string;

  if (isBothJacks) {
    explanation =
      'In Jack of Diamonds mode, holding (or burying) J♦ means you automatically play alone against all 4 defenders (1 vs. 4, 4× stakes). Nobody else knows until J♦ is played—or until the final trick ends if you bury it.';
    tip = 'Are you sure your hand is strong enough to play alone against 4 defenders?';
  } else if (isNoFail) {
    explanation =
      'Your current 6-card hand is all trump with no fail cards to call a partner. Unless the 2-card blind gives you a callable fail card, you will be forced to Go It Alone (1 vs. 4) for 4× stakes.';
    if (warning.canUseUnknownRule) {
      extraNote =
        'House rule note: Call-10 requires all 3 fail Aces. You can enable Call Unknown (Card Under) in Settings → Rules to call a void-suit Ace.';
    }
    tip = 'Are you sure you want to pick up the blind with this hand?';
  } else if (warning.canUseCallTenRule) {
    explanation =
      'Based on your current 6-card hand, you hold all 3 fail Aces and Call-10 is turned off—so unless you change settings for future hands, you will have to Go It Alone (1 vs. 4) for 4× stakes.';
    extraNote =
      'Enable Call-10 Fallback in Settings → Rules to call a 10 when holding all 3 fail Aces.';
    tip = 'Are you sure you want to pick up the blind and play alone?';
  } else if (warning.canUseUnknownRule) {
    explanation =
      'Based on your current 6-card hand, no Ace is callable right now (Call-10 requires holding all 3 fail Aces). Unless the 2-card blind gives you a callable card, you will have to Go It Alone (1 vs. 4) for 4× stakes.';
    extraNote =
      'You can enable Call Unknown (Card Under) in Settings → Rules to call a void-suit Ace.';
    tip = 'Are you sure you want to pick up the blind?';
  } else {
    explanation =
      'Based on your current 6-card hand, no partner card is callable right now. Unless the 2-card blind opens up a callable suit, you will have to Go It Alone (1 vs. 4) for 4× stakes.';
    tip = 'Are you sure you want to pick up the blind?';
  }

  return (
    <AppModal
      visible={visible}
      title={formatAccessibleSuitText(title)}
      transparent
      animationType="fade"
      onRequestClose={onCancel}
    >
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onCancel}
          accessibilityRole="button"
          accessibilityLabel="Close warning and return to pick decision"
        />

        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.kicker}>{kicker}</Text>
            <Heading level={1} style={styles.title}>
              <SuitText text={title} style={styles.title} />
            </Heading>
          </View>

          <ScrollView contentContainerStyle={styles.content} bounces={false}>
            <SuitText text={explanation} style={styles.bodyText} />

            {extraNote ? (
              <Text style={styles.noteText}>{extraNote}</Text>
            ) : null}

            <View style={styles.tipBox}>
              <Text style={styles.tipText}>{tip}</Text>
            </View>

            {/* Do Not Show Again Checkbox */}
            <Pressable
              onPress={() => setDontShowAgain((prev) => !prev)}
              hitSlop={4}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: dontShowAgain }}
              aria-checked={dontShowAgain}
              accessibilityLabel="Don't show this confirmation again"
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
                  Don&apos;t show this confirmation again
                </Text>
                <Text style={styles.checkboxSub}>
                  You can turn it back on anytime in Settings → Rules &amp; Coach.
                </Text>
              </View>
            </Pressable>

            <View style={styles.actionsRow}>
              <ChessButton
                title="Pass"
                variant="secondary"
                onPress={onPass}
                style={styles.actionBtn}
              />
              <ChessButton
                title="Pick Up Blind"
                variant="gold"
                onPress={() => onConfirm(dontShowAgain)}
                style={styles.actionBtn}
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
    maxHeight: '88%',
    backgroundColor: THEME.bgCard,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: THEME.borderGold,
    overflow: 'hidden',
  },
  header: {
    paddingHorizontal: 18,
    paddingVertical: 14,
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
    padding: 16,
    gap: 12,
  },
  bodyText: {
    color: THEME.textSecondary,
    fontSize: 14,
    lineHeight: 20,
  },
  noteText: {
    color: THEME.textMuted,
    fontSize: 12.5,
    lineHeight: 18,
  },
  tipBox: {
    backgroundColor: THEME.goldSubtle,
    borderWidth: 1,
    borderColor: THEME.borderGold,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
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
    paddingVertical: 4,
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
    gap: 2,
  },
  checkboxLabel: {
    color: THEME.textPrimary,
    fontSize: 13.5,
    fontWeight: '700',
  },
  checkboxSub: {
    color: THEME.textMuted,
    fontSize: 11.5,
    lineHeight: 16,
  },
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 2,
  },
  actionBtn: {
    flex: 1,
    minWidth: 136,
  },
});

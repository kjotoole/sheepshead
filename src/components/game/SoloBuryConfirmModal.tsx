import React, { useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { countPoints, formatCardShort } from '../../engine/cards';
import { pluralize } from '../../engine/grammar';
import { BuryGoAloneWarning } from '../../engine/rules';
import { Card, DeckColorMode, DeckStyleId } from '../../engine/types';
import type { ThemePalette } from '../../theme/colors';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import { shouldStackModalActions } from '../../utils/modalLayout';
import { formatAccessibleSuitText } from '../../utils/suitText';
import { SvgCard } from '../cards/SvgCard';
import { AppModal } from '../ui/AppModal';
import { ChessButton } from '../ui/ChessButton';
import { Heading } from '../ui/Heading';
import { SheepsheadIcon } from '../ui/SheepsheadIcon';
import { SuitText } from '../ui/SuitText';

interface SoloBuryConfirmModalProps {
  visible: boolean;
  buriedCards: readonly Card[];
  warning: BuryGoAloneWarning | null;
  deckStyle: DeckStyleId;
  colorMode?: DeckColorMode;
  showTrumpBadges: boolean;
  showPointBadges?: boolean;
  onCancel: () => void;
  onConfirm: (dontShowAgain: boolean) => void;
}

export function SoloConfirmCheckbox({
  checked,
  onToggle,
}: {
  checked: boolean;
  onToggle: () => void;
}) {
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createSoloConfirmStyles);
  return (
    <Pressable
      onPress={onToggle}
      hitSlop={4}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      aria-checked={checked}
      accessibilityLabel="Don't show this confirmation again"
      style={({ pressed }) => [
        styles.checkboxRow,
        pressed && styles.checkboxRowPressed,
      ]}
    >
      <View
        style={[
          styles.checkboxBox,
          checked && styles.checkboxBoxChecked,
        ]}
      >
        {checked ? (
          <SheepsheadIcon name="check" size={13} color={THEME.textOnAccent} decorative />
        ) : null}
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
  );
}

export const SoloBuryConfirmModal = React.memo(function SoloBuryConfirmModal({
  visible,
  buriedCards,
  warning,
  deckStyle,
  colorMode = '4-color',
  showTrumpBadges,
  showPointBadges = true,
  onCancel,
  onConfirm,
}: SoloBuryConfirmModalProps) {
  const styles = useThemedStyles(createSoloConfirmStyles);
  const { width } = useWindowDimensions();
  const stackActions = shouldStackModalActions(width, 400);
  const [dontShowAgain, setDontShowAgain] = useState(false);

  if (!visible || !warning || !warning.forcesGoAlone || buriedCards.length !== 2) {
    return null;
  }

  const handleClose = () => {
    setDontShowAgain(false);
    onCancel();
  };
  const handleConfirm = () => {
    const skip = dontShowAgain;
    setDontShowAgain(false);
    onConfirm(skip);
  };

  const buryPts = countPoints(buriedCards);
  const isNoFail = warning.reason === 'no-fail-cards';
  const isBothJacks = warning.reason === 'holding-jack-diamonds';
  const title = isBothJacks
    ? 'You Hold J♦ — Going Alone'
    : isNoFail
      ? 'No Fail Cards Left'
      : 'No Callable Partner Left';

  let explanation: string;
  let tip: string;
  if (isBothJacks) {
    explanation =
      'In Jack of Diamonds mode, holding or burying J♦ means you play alone against all 4 defenders (1 vs. 4, 4× stakes). Nobody else knows until J♦ is played—or until the final trick ends if you bury it.';
    tip = 'Go back if you want to adjust which 2 cards you bury for your secret solo hand.';
  } else if (isNoFail && warning.canAvoidGoAlone) {
    explanation =
      'Burying these cards leaves your hand all trump with no fail cards. In Called Ace Sheepshead, you must keep a fail card to call a partner—so you will be forced to Go It Alone (1 vs. 4) for 4x stakes.';
    tip = 'Keep at least one fail card if you want to call a partner.';
  } else if (isNoFail) {
    explanation =
      'Burying these cards leaves no fail cards, and no other bury in this hand leaves a callable partner—so you will Go It Alone (1 vs. 4) for 4x stakes.';
    tip = 'Go back if you want to adjust which 2 cards you bury for a solo hand.';
  } else if (warning.canAvoidGoAlone) {
    explanation =
      'This bury leaves no callable partner card (such as burying the Ace of your only fail suit without holding all 3 fail Aces), forcing you to Go It Alone (1 vs. 4) for 4x stakes.';
    tip = 'Change your bury if you want to call a partner.';
  } else {
    explanation = warning.canUseCallTenRule
      ? 'You hold all 3 fail Aces and Call-10 is turned off, so you must Go It Alone (1 vs. 4) for 4x stakes.'
      : warning.canUseUnknownRule
        ? 'No Ace is callable in this hand (Call-10 requires holding all 3 fail Aces), so you must Go It Alone (1 vs. 4) for 4x stakes.'
        : 'No partner card is callable from this hand (Call-10 requires holding all 3 fail Aces), so you will Go It Alone (1 vs. 4) for 4x stakes.';
    tip = warning.canUseCallTenRule
      ? 'Enable Call-10 Fallback in Settings → Rules to call a 10 next time, or go back to adjust your bury for a solo hand.'
      : warning.canUseUnknownRule
        ? 'Enable Call Unknown (Card Under) in Settings → Rules to call a void-suit Ace next time, or go back to adjust your bury.'
        : 'Go back if you want to adjust which 2 cards you bury for a solo hand.';
  }

  return (
    <AppModal
      visible={visible}
      title={formatAccessibleSuitText(title)}
      transparent
      animationType="fade"
      onRequestClose={handleClose}
    >
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={handleClose}
          accessibilityRole="button"
          accessibilityLabel="Cancel bury and return to hand"
        />

        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.kicker}>GOING IT ALONE · 1 VS. 4 (4x STAKES)</Text>
            <Heading level={1} style={styles.title}>
              <SuitText text={title} colorMode={colorMode} style={styles.title} />
            </Heading>
          </View>

          <ScrollView style={styles.scroll} contentContainerStyle={styles.content} bounces={false}>
            {/* Selected Bury Preview */}
            <View style={styles.previewCard}>
              <View style={styles.cardsPair}>
                {buriedCards.map((card) => (
                  <SvgCard
                    key={card.id}
                    card={card}
                    deckStyle={deckStyle}
                    colorMode={colorMode}
                    width={48}
                    showTrumpBadge={showTrumpBadges}
                    showPointBadge={showPointBadges}
                  />
                ))}
              </View>
              <View style={styles.previewTextCol}>
                <SuitText
                  text={`Burying ${formatCardShort(buriedCards[0])} & ${formatCardShort(buriedCards[1])}`}
                  colorMode={colorMode}
                  style={styles.previewTitle}
                />
                <View
                  style={[
                    styles.ptsPill,
                    buryPts > 0 ? styles.ptsPillActive : styles.ptsPillMuted,
                  ]}
                >
                  <Text
                    style={[
                      styles.ptsPillText,
                      buryPts > 0 ? styles.ptsPillTextActive : styles.ptsPillTextMuted,
                    ]}
                  >
                    {buryPts > 0
                      ? `+${pluralize(buryPts, 'pt')} buried`
                      : '0 pts buried'}
                  </Text>
                </View>
              </View>
            </View>

            <SuitText
              text={explanation}
              colorMode={colorMode}
              style={styles.bodyText}
            />
            <View style={styles.tipBox}>
              <SuitText text={tip} colorMode={colorMode} style={styles.tipText} />
            </View>

            <SoloConfirmCheckbox
              checked={dontShowAgain}
              onToggle={() => setDontShowAgain((prev) => !prev)}
            />

            <View style={stackActions ? styles.actionsColumn : styles.actionsRow}>
              <ChessButton
                title="Change Bury"
                variant="secondary"
                onPress={handleClose}
                style={stackActions ? styles.actionBtnStacked : styles.actionBtn}
              />
              <ChessButton
                title="Bury & Go Alone"
                variant="gold"
                onPress={handleConfirm}
                style={stackActions ? styles.actionBtnStacked : styles.actionBtn}
              />
            </View>
          </ScrollView>
        </View>
      </View>
    </AppModal>
  );
});

export const createSoloConfirmStyles = (THEME: ThemePalette) => StyleSheet.create({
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
    flexShrink: 0,
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: THEME.borderSubtle,
  },
  scroll: {
    flexGrow: 0,
    flexShrink: 1,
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
  previewCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: THEME.bgDeep,
    borderWidth: 1,
    borderColor: THEME.borderGold,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  cardsPair: {
    flexDirection: 'row',
    gap: 6,
  },
  previewTextCol: {
    flex: 1,
    minWidth: 0,
    alignItems: 'flex-start',
    gap: 6,
  },
  previewTitle: {
    color: THEME.goldLight,
    fontSize: 14,
    fontWeight: '900',
  },
  ptsPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  ptsPillActive: {
    backgroundColor: THEME.accentEmeraldSubtleStrong,
    borderColor: THEME.accentEmerald,
  },
  ptsPillMuted: {
    backgroundColor: THEME.bgCard,
    borderColor: THEME.borderStrong,
  },
  ptsPillText: {
    fontSize: 11.5,
    fontWeight: '800',
  },
  ptsPillTextActive: {
    color: THEME.accentEmeraldText,
  },
  ptsPillTextMuted: {
    color: THEME.textSecondary,
  },
  bodyText: {
    color: THEME.textSecondary,
    fontSize: 13.5,
    lineHeight: 19.5,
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
    fontSize: 12.5,
    fontWeight: '700',
    lineHeight: 17.5,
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
    alignItems: 'stretch',
    gap: 10,
    marginTop: 2,
  },
  actionsColumn: {
    flexDirection: 'column',
    gap: 10,
    marginTop: 2,
  },
  actionBtnStacked: {
    width: '100%',
  },
  actionBtn: {
    flex: 1,
  },
});

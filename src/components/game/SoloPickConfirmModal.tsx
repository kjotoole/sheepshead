import React, { useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { PrePickGoAloneWarning } from '../../engine/rules';
import { useThemedStyles } from '../../theme/ThemeContext';
import { shouldStackModalActions } from '../../utils/modalLayout';
import { formatAccessibleSuitText } from '../../utils/suitText';
import { AppModal } from '../ui/AppModal';
import { ChessButton } from '../ui/ChessButton';
import { Heading } from '../ui/Heading';
import { SuitText } from '../ui/SuitText';
import { createSoloConfirmStyles, SoloConfirmCheckbox } from './SoloBuryConfirmModal';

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
  const styles = useThemedStyles(createSoloConfirmStyles);
  const { width } = useWindowDimensions();
  const stackActions = shouldStackModalActions(width, 400);
  const [dontShowAgain, setDontShowAgain] = useState(false);

  if (!visible || !warning || !warning.forcesGoAlone) {
    return null;
  }

  const handleClose = () => {
    setDontShowAgain(false);
    onCancel();
  };
  const handlePass = () => {
    setDontShowAgain(false);
    onPass();
  };
  const handleConfirm = () => {
    const skip = dontShowAgain;
    setDontShowAgain(false);
    onConfirm(skip);
  };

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
      onRequestClose={handleClose}
    >
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={handleClose}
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

          <ScrollView style={styles.scroll} contentContainerStyle={styles.content} bounces={false}>
            <SuitText text={explanation} style={styles.bodyText} />

            {extraNote ? (
              <Text style={styles.noteText}>{extraNote}</Text>
            ) : null}

            <View style={styles.tipBox}>
              <Text style={styles.tipText}>{tip}</Text>
            </View>

            <SoloConfirmCheckbox
              checked={dontShowAgain}
              onToggle={() => setDontShowAgain((prev) => !prev)}
            />

            <View style={stackActions ? styles.actionsColumn : styles.actionsRow}>
              <ChessButton
                title="Pass"
                variant="secondary"
                onPress={handlePass}
                style={stackActions ? styles.actionBtnStacked : styles.actionBtn}
              />
              <ChessButton
                title="Pick Up Blind"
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

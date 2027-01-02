import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { formatCardShort, SUIT_NAMES } from '../../engine/cards';
import {
  formatSubjectVerb,
  objectName,
  pluralize,
} from '../../engine/grammar';
import {
  type BuryGoAloneWarning,
  formatBlitzDisplayName,
  formatBlitzPairLabel,
} from '../../engine/rules';
import { getPickingOrderCallout } from '../../engine/tableRoles';
import type {
  BlitzType,
  CallOption,
  Card,
  CardId,
  DeckColorMode,
  DeckStyleId,
  GameState,
} from '../../engine/types';
import type { ThemePalette } from '../../theme/colors';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import { SvgCard } from '../cards/SvgCard';
import { ChessButton } from '../ui/ChessButton';
import { SheepsheadIcon } from '../ui/SheepsheadIcon';
import { SuitText } from '../ui/SuitText';

export interface FeltPhasePromptProps {
  phase: GameState['phase'];
  state: GameState;
  deckStyle: DeckStyleId;
  colorMode: DeckColorMode;
  trickCardWidth: number;
  isMyTurn: boolean;
  selectedBuryCards: Card[];
  selectedBuryCount: number;
  selectedBuryPoints: number;
  selectedBuryWarning: BuryGoAloneWarning | null;
  activePendingUnknownOption: Extract<CallOption, { type: 'call' }> | null;
  callOptions: CallOption[];
  waitingSeat?: number;
  blitzOption?: BlitzType | null;
}

/**
 * Shared center-felt prompt for non-trick phases (`picking`, `burying`, `calling`, `cracking`).
 */
export const FeltPhasePrompt = React.memo(function FeltPhasePrompt({
  phase,
  state,
  deckStyle,
  colorMode,
  trickCardWidth,
  isMyTurn,
  selectedBuryCards,
  selectedBuryCount,
  selectedBuryPoints,
  selectedBuryWarning,
  activePendingUnknownOption,
  callOptions,
  waitingSeat,
  blitzOption = null,
}: FeltPhasePromptProps) {
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  const activeSeat = waitingSeat ?? state.turnSeat;
  const pickingOrder =
    (phase === 'picking' || phase === 'cracking') && isMyTurn
      ? getPickingOrderCallout(state, activeSeat)
      : null;

  if (phase === 'picking') {
    return (
      <View style={styles.blindBox}>
        <Text style={styles.feltLabel}>THE BLIND (2 CARDS)</Text>
        <View style={styles.blindCards}>
          <SvgCard faceDown deckStyle={deckStyle} width={trickCardWidth} />
          <SvgCard faceDown deckStyle={deckStyle} width={trickCardWidth} />
        </View>
        {pickingOrder && (
          <View
            testID="picking-order-callout"
            role="status"
            accessibilityLiveRegion="polite"
            accessibilityLabel={pickingOrder.accessibilityLabel}
            style={styles.pickingOrderPill}
          >
            <View
              aria-hidden
              accessible={false}
              style={styles.pickingOrderNumBadge}
            >
              <Text
                aria-hidden
                accessible={false}
                style={styles.pickingOrderNumText}
              >
                {pickingOrder.position}
              </Text>
            </View>
            <Text style={styles.pickingOrderText}>
              {pickingOrder.promptLabel}
            </Text>
          </View>
        )}
        <SuitText
          text={
            isMyTurn
              ? blitzOption
                ? `Your turn: Pick, Blitz ${formatBlitzDisplayName(blitzOption)} (2x), or Pass?`
                : 'Your turn: Pick up the blind or Pass?'
              : `Waiting on ${objectName(state.players[activeSeat]?.name)}...`
          }
          colorMode={colorMode}
          style={styles.feltSub}
          numberOfLines={2}
        />
      </View>
    );
  }

  if (phase !== 'burying' && phase !== 'calling' && phase !== 'cracking') {
    return null;
  }

  return (
    <View style={styles.blindBox}>
      <Text style={styles.feltLabel}>
        {phase === 'burying'
          ? 'BURY 2 CARDS'
          : phase === 'calling'
            ? 'PARTNER CALL'
            : 'CRACKING STAKES'}
      </Text>
      {pickingOrder && (
        <View
          testID="cracking-order-callout"
          role="status"
          accessibilityLiveRegion="polite"
          accessibilityLabel={pickingOrder.accessibilityLabel}
          style={styles.pickingOrderPill}
        >
          <View
            aria-hidden
            accessible={false}
            style={styles.pickingOrderNumBadge}
          >
            <Text
              aria-hidden
              accessible={false}
              style={styles.pickingOrderNumText}
            >
              {pickingOrder.position}
            </Text>
          </View>
          <Text style={styles.pickingOrderText}>
            {pickingOrder.promptLabel}
          </Text>
        </View>
      )}
      {phase === 'burying' && isMyTurn && (
        <View style={styles.buryPreviewRow}>
          {selectedBuryCards.map((c) => (
            <View key={c.id} style={styles.buryCardChip}>
              <SuitText
                text={`${formatCardShort(c)} · ${pluralize(c.points, 'pt')}`}
                colorMode={colorMode}
                style={styles.buryCardChipText}
              />
            </View>
          ))}
          <View
            style={[
              styles.trickPtsPill,
              selectedBuryPoints > 0 && styles.buryTotalPillActive,
            ]}
          >
            <Text
              style={[
                styles.buryTotalText,
                selectedBuryPoints > 0 && styles.trickPtsText,
              ]}
            >
              {selectedBuryPoints > 0 ? `Burying +${selectedBuryPoints} pts` : 'Burying 0 pts'}
            </Text>
          </View>
        </View>
      )}
      {phase === 'burying' &&
        isMyTurn &&
        selectedBuryWarning?.forcesGoAlone && (
          <View style={styles.soloBuryWarnPill}>
            <SheepsheadIcon name="warning" size={14} color={THEME.goldLight} decorative />
            <SuitText
              text={
                selectedBuryWarning.reason === 'holding-jack-diamonds'
                  ? 'Hold J♦ — Secretly Going Alone (4x)'
                  : selectedBuryWarning.reason === 'no-fail-cards'
                    ? 'No fail cards left — Going It Alone (4x)'
                    : 'No callable partner — Going It Alone (4x)'
              }
              colorMode={colorMode}
              style={styles.soloBuryWarnText}
            />
          </View>
        )}
      <SuitText
        text={
          isMyTurn
            ? phase === 'burying'
              ? `Tap 2 cards in your hand to bury (${selectedBuryCount}/2 selected). Buried points count for you!`
              : phase === 'calling'
                ? activePendingUnknownOption
                  ? `Tap 1 fail card in your hand as your face-down Card Under for ${formatCardShort(activePendingUnknownOption.cardId)} (counts as lowest ${SUIT_NAMES[activePendingUnknownOption.suit]} and cannot win that trick).`
                  : callOptions.some((o) => o.type === 'call' && o.rank === '10')
                      ? 'You hold all 3 fail Aces — call a fail 10 as your secret partner, or Go It Alone!'
                      : callOptions.some((o) => o.type === 'call' && o.isUnknown)
                        ? 'Void in an unheld fail Ace — call an Unknown Ace (Card Under), or Go It Alone!'
                        : callOptions.some((o) => o.type === 'call')
                          ? 'Choose a fail Ace to call as your secret partner, or Go It Alone!'
                          : 'No partner card is callable — Go It Alone for 4x stakes!'
                : state.turnSeat === state.pickerSeat
                  ? 'A defender cracked! Recrack for 4x stakes or accept 2x?'
                  : 'Want to Crack (double stakes) against the Picker?'
            : `${formatSubjectVerb(state.players[activeSeat]?.name, 'are', 'is')} deciding...`
        }
        colorMode={colorMode}
        style={styles.feltSub}
        numberOfLines={3}
      />
    </View>
  );
});

export interface TableActionDockProps {
  phase: GameState['phase'];
  isMyTurn: boolean;
  isPickerCracking: boolean;
  canCrack?: boolean;
  isShort: boolean;
  isMobile?: boolean;
  isCompactSize: boolean;
  disabled?: boolean;
  selectedBuryCount: number;
  selectedBuryPoints: number;
  selectedBuryWarning: BuryGoAloneWarning | null;
  activePendingUnknownOption: Extract<CallOption, { type: 'call' }> | null;
  activeSelectedUnderCardId: CardId | null;
  callOptions: CallOption[];
  blitzOption?: BlitzType | null;
  onPick: (pick: boolean, blitz?: BlitzType) => void;
  onConfirmBury: () => void;
  onClearBury: () => void;
  onConfirmUnknownCall: () => void;
  onCancelUnknownCall: () => void;
  onCallOption: (opt: CallOption) => void;
  onCrack: (crack: boolean) => void;
}

/**
 * Shared contextual action buttons dock rendered below the felt during
 * picking, burying, calling, and cracking turns.
 */
export const TableActionDock = React.memo(function TableActionDock({
  phase,
  isMyTurn,
  isPickerCracking,
  canCrack = true,
  isShort,
  isMobile = false,
  isCompactSize,
  disabled = false,
  selectedBuryCount,
  selectedBuryPoints,
  selectedBuryWarning,
  activePendingUnknownOption,
  activeSelectedUnderCardId,
  callOptions,
  blitzOption = null,
  onPick,
  onConfirmBury,
  onClearBury,
  onConfirmUnknownCall,
  onCancelUnknownCall,
  onCallOption,
  onCrack,
}: TableActionDockProps) {
  const styles = useThemedStyles(createStyles);
  if (!isMyTurn) return null;
  const btnSize = isCompactSize ? 'sm' : 'md';

  if (phase === 'picking') {
    return (
      <View style={[styles.actionDock, isShort && styles.actionDockShort]}>
        {blitzOption && (
          <ChessButton
            title={`Blitz & Pick (${formatBlitzPairLabel(blitzOption)})`}
            size={btnSize}
            disabled={disabled}
            onPress={() => onPick(true, blitzOption)}
            variant="gold"
          />
        )}
        <ChessButton
          title="Pick Up Blind"
          size={btnSize}
          disabled={disabled}
          onPress={() => onPick(true)}
          variant="primary"
        />
        <ChessButton
          title="Pass"
          size={btnSize}
          disabled={disabled}
          onPress={() => onPick(false)}
          variant="secondary"
        />
      </View>
    );
  }

  if (phase === 'burying') {
    return (
      <View style={[styles.actionDock, isShort && styles.actionDockShort]}>
        <ChessButton
          title={
            selectedBuryCount === 2
              ? selectedBuryWarning?.forcesGoAlone
                ? `Bury & Go Alone (${selectedBuryPoints > 0 ? `+${selectedBuryPoints}` : '0'} pts)`
                : `Confirm Bury (${selectedBuryPoints > 0 ? `+${selectedBuryPoints}` : '0'} pts)`
              : selectedBuryCount === 1
                ? `Confirm Bury (1/2 · ${selectedBuryPoints > 0 ? `+${selectedBuryPoints}` : '0'} pts)`
                : 'Confirm Bury (0/2)'
          }
          size={btnSize}
          onPress={onConfirmBury}
          disabled={selectedBuryCount !== 2 || disabled}
          variant={
            selectedBuryCount === 2 && selectedBuryWarning?.forcesGoAlone
              ? 'gold'
              : 'primary'
          }
        />
        {selectedBuryCount > 0 && (
          <ChessButton
            title="Clear"
            size={btnSize}
            disabled={disabled}
            onPress={onClearBury}
            variant="secondary"
          />
        )}
      </View>
    );
  }

  if (phase === 'calling') {
    if (activePendingUnknownOption) {
      return (
        <View style={[styles.actionDock, isShort && styles.actionDockShort]}>
          <ChessButton
            title={
              activeSelectedUnderCardId
                ? `Confirm ${formatCardShort(activePendingUnknownOption.cardId)} (Under: ${formatCardShort(activeSelectedUnderCardId)})`
                : 'Select Card Under'
            }
            size={btnSize}
            onPress={onConfirmUnknownCall}
            disabled={!activeSelectedUnderCardId || disabled}
            variant="gold"
          />
          <ChessButton
            title="Back"
            size={btnSize}
            disabled={disabled}
            onPress={onCancelUnknownCall}
            variant="secondary"
          />
        </View>
      );
    }

    const useMobileCallGrid = isMobile && callOptions.length >= 3;
    return (
      <View
        testID="table-call-options-grid"
        style={[
          styles.callDock,
          useMobileCallGrid && styles.callDockGridMobile,
          isShort && styles.actionDockShort,
        ]}
      >
        {callOptions.map((opt) => (
          <ChessButton
            key={opt.label}
            title={opt.label}
            size={useMobileCallGrid ? 'sm' : btnSize}
            style={useMobileCallGrid ? styles.callBtnGridItem : undefined}
            disabled={disabled}
            onPress={() => onCallOption(opt)}
            variant={
              opt.type === 'alone'
                ? 'danger'
                : opt.type === 'call' && opt.isUnknown
                  ? 'gold'
                  : 'primary'
            }
          />
        ))}
      </View>
    );
  }

  if (phase === 'cracking') {
    const crackDisabled = disabled || (!isPickerCracking && !canCrack);
    return (
      <View style={[styles.actionDock, isShort && styles.actionDockShort]}>
        <ChessButton
          title={isPickerCracking ? 'Recrack (4x)!' : canCrack ? 'Crack (2x)!' : 'Crack (Partner)'}
          size={btnSize}
          disabled={crackDisabled}
          onPress={() => onCrack(true)}
          variant="danger"
        />
        <ChessButton
          title={isPickerCracking ? 'Accept 2x' : 'No Crack'}
          size={btnSize}
          disabled={disabled}
          onPress={() => onCrack(false)}
          variant="secondary"
        />
      </View>
    );
  }

  return null;
});

const createStyles = (THEME: ThemePalette) => StyleSheet.create({
  blindBox: {
    alignItems: 'center',
    gap: 8,
  },
  blindCards: {
    flexDirection: 'row',
    gap: 12,
  },
  feltLabel: {
    color: THEME.goldLight,
    fontSize: 12.5,
    fontWeight: '900',
    letterSpacing: 1.0,
  },
  pickingOrderPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    backgroundColor: THEME.turnActiveSubtle,
    borderWidth: 1,
    borderColor: THEME.turnActiveBorder,
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    maxWidth: '100%',
  },
  pickingOrderNumBadge: {
    minWidth: 20,
    height: 20,
    paddingHorizontal: 4,
    borderRadius: 10,
    backgroundColor: THEME.bgDeep,
    borderWidth: 1,
    borderColor: THEME.turnActiveBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pickingOrderNumText: {
    color: THEME.turnActiveText,
    fontSize: 11.5,
    lineHeight: 14,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  pickingOrderText: {
    color: THEME.turnActiveText,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '800',
    flexShrink: 1,
  },
  feltSub: {
    color: THEME.textSecondary,
    fontSize: 14,
    textAlign: 'center',
    maxWidth: 460,
    lineHeight: 20,
  },
  buryPreviewRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
  },
  buryCardChip: {
    backgroundColor: THEME.bgCard,
    borderWidth: 1,
    borderColor: THEME.borderGold,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  buryCardChipText: {
    color: THEME.goldLight,
    fontSize: 12.5,
    fontWeight: '800',
  },
  trickPtsPill: {
    backgroundColor: THEME.bgDeep,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
  trickPtsText: {
    color: THEME.accentEmeraldText,
    fontSize: 12.5,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  buryTotalPillActive: {
    borderWidth: 1,
    borderColor: THEME.accentEmerald,
  },
  buryTotalText: {
    color: THEME.textSecondary,
    fontSize: 12.5,
    fontWeight: '800',
  },
  soloBuryWarnPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: THEME.goldSubtle,
    borderWidth: 1,
    borderColor: THEME.borderGold,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  soloBuryWarnText: {
    color: THEME.goldLight,
    fontSize: 12.5,
    fontWeight: '800',
    textAlign: 'center',
  },
  actionDock: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    marginBottom: 6,
  },
  actionDockShort: {
    gap: 8,
    marginBottom: 4,
  },
  callDock: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignItems: 'stretch',
    gap: 8,
    paddingHorizontal: 12,
    marginBottom: 6,
  },
  callDockGridMobile: {
    width: '100%',
    paddingHorizontal: 8,
    gap: 6,
  },
  callBtnGridItem: {
    flexBasis: '47%',
    flexGrow: 1,
    maxWidth: '49%',
    paddingHorizontal: 8,
  },
});

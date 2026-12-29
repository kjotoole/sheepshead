import React from 'react';
import { LayoutChangeEvent, Platform, StyleSheet, Text, View, ViewStyle } from 'react-native';
import type { HandSlot } from '../../engine/protocol';
import type { CardId, DeckColorMode, DeckStyleId, GameState } from '../../engine/types';
import type { ThemePalette } from '../../theme/colors';
import { useThemedStyles } from '../../theme/ThemeContext';
import { SvgCard } from '../cards/SvgCard';
import type { RectLayout } from './BotBanterBubble';

const ILLEGAL_CARD_WEB_STYLE =
  Platform.OS === 'web' ? ({ cursor: 'not-allowed' } as unknown as ViewStyle) : null;

export interface PlayerHandFanProps {
  handSlots: HandSlot[];
  state: GameState;
  viewerSeat: number;
  deckStyle: DeckStyleId;
  colorMode: DeckColorMode;
  showTrumpBadges: boolean;
  showPointBadges: boolean;
  useTwoRowHand: boolean;
  handCardWidth: number;
  handCardHeight: number;
  handOverlap: number;
  useLeftAlignedHandIndices: boolean;
  isShort: boolean;
  isMobile: boolean;
  isLandscapeShort: boolean;
  canInteract: boolean;
  onCardPress: (cardId: CardId) => void;
  selectedCardIds: CardId[];
  legalPlayIds: Set<CardId>;
  illegalPlayReasons: Partial<Record<CardId, string>>;
  isPlayDisabledActive: boolean;
  /** Optional handler invoked when a disabled card is tapped/clicked (e.g. to show a tooltip). */
  onDisabledCardPress?: (cardId: CardId) => void;
  /** Optional Coach-suggested card IDs (omitted in online multiplayer). */
  suggestedCardIds?: Set<CardId>;
  /** Optional card ID played optimistically before server confirmation. */
  optimisticallyPlayedCardId?: CardId | null;
  onHandFanLayout?: (layout: RectLayout) => void;
  onCardSlotLayout?: (cardId: CardId, layout: RectLayout) => void;
  onCardPointerEnter?: (cardId: CardId) => void;
  onCardPointerLeave?: (cardId: CardId) => void;
}

/**
 * Shared player hand fan / 2-row grid with fixed-slot empty halo frames,
 * reserved UNDER pills, illegal-play hover tooltips, and stable `onPressCard`.
 */
export const PlayerHandFan = React.memo(function PlayerHandFan({
  handSlots,
  state,
  viewerSeat,
  deckStyle,
  colorMode,
  showTrumpBadges,
  showPointBadges,
  useTwoRowHand,
  handCardWidth,
  handCardHeight,
  handOverlap,
  useLeftAlignedHandIndices,
  isShort,
  isMobile,
  isLandscapeShort,
  canInteract,
  onCardPress,
  onDisabledCardPress,
  selectedCardIds,
  legalPlayIds,
  illegalPlayReasons,
  isPlayDisabledActive,
  suggestedCardIds,
  optimisticallyPlayedCardId = null,
  onHandFanLayout,
  onCardSlotLayout,
  onCardPointerEnter,
  onCardPointerLeave,
}: PlayerHandFanProps) {
  const styles = useThemedStyles(createStyles);
  const rows = useTwoRowHand
    ? [
        handSlots.slice(0, Math.ceil(handSlots.length / 2)),
        handSlots.slice(Math.ceil(handSlots.length / 2)),
      ]
    : [handSlots];

  return (
    <View
      testID="play-hand-fan"
      onLayout={
        onHandFanLayout
          ? (e: LayoutChangeEvent) => {
              const { x, y, width, height } = e.nativeEvent.layout;
              onHandFanLayout({ x, y, width, height });
            }
          : undefined
      }
      style={[
        useTwoRowHand ? styles.handGrid : styles.handFan,
        isShort && !useTwoRowHand && styles.handFanShort,
        isMobile && !useTwoRowHand && styles.handFanMobile,
        isLandscapeShort && styles.handFanLandscape,
        {
          minHeight: useTwoRowHand
            ? handCardHeight * 2 + 24
            : handCardHeight + (isLandscapeShort ? 8 : isMobile ? 14 : isShort ? 10 : 16),
        },
      ]}
    >
      {rows.map((rowSlots, rowIdx) => (
        <View
          key={rowIdx}
          style={useTwoRowHand ? styles.handGridRow : styles.handSingleRow}
        >
          {rowSlots.map((slot, idx) => {
            const { card, played } = slot;
            if (played || optimisticallyPlayedCardId === card.id) {
              return (
                <View
                  key={card.id}
                  pointerEvents="none"
                  accessible={false}
                  importantForAccessibility="no-hide-descendants"
                  style={{
                    marginLeft: idx === 0 ? 0 : handOverlap,
                    zIndex: 0,
                  }}
                >
                  <View
                    style={[
                      styles.emptyCardHalo,
                      { width: handCardWidth, height: handCardHeight },
                    ]}
                  >
                    <View style={styles.emptyCardHaloInner} />
                  </View>
                </View>
              );
            }

            const isSelected = selectedCardIds.includes(card.id);
            const isReservedUnderCard =
              !state.goingAlone &&
              !state.calledSuitLed &&
              viewerSeat === state.pickerSeat &&
              state.calledCard?.isUnknown === true &&
              state.calledCard.underCardId === card.id;
            const isLegalPlay = isPlayDisabledActive && legalPlayIds.has(card.id);
            const isDisabled = isPlayDisabledActive && !isLegalPlay;
            const illegalReason = isDisabled ? illegalPlayReasons[card.id] : undefined;
            const isSuggested = Boolean(suggestedCardIds && suggestedCardIds.has(card.id));

            return (
              <View
                key={card.id}
                onLayout={
                  onCardSlotLayout && !useTwoRowHand
                    ? (e: LayoutChangeEvent) => {
                        const { x, y, width, height } = e.nativeEvent.layout;
                        onCardSlotLayout(card.id, { x, y, width, height });
                      }
                    : undefined
                }
                onPointerEnter={onCardPointerEnter ? () => onCardPointerEnter(card.id) : undefined}
                onPointerLeave={onCardPointerLeave ? () => onCardPointerLeave(card.id) : undefined}
                style={[
                  {
                    marginLeft: idx === 0 ? 0 : handOverlap,
                    zIndex: isSelected ? 40 : idx + 1,
                  },
                  isDisabled && illegalReason ? ILLEGAL_CARD_WEB_STYLE : null,
                ]}
              >
                <SvgCard
                  card={card}
                  deckStyle={deckStyle}
                  colorMode={colorMode}
                  width={handCardWidth}
                  selected={isSelected}
                  highlighted={isSuggested && !isSelected}
                  disabled={isDisabled}
                  disabledReason={illegalReason}
                  showTrumpBadge={showTrumpBadges}
                  showPointBadge={showPointBadges}
                  leftAlignedIndices={useLeftAlignedHandIndices}
                  onPressCard={canInteract ? onCardPress : undefined}
                  onDisabledPressCard={
                    canInteract && isDisabled && illegalReason ? onDisabledCardPress : undefined
                  }
                />
                {isReservedUnderCard && (
                  <View pointerEvents="none" style={styles.handUnderPill}>
                    <Text style={styles.handUnderPillText}>UNDER</Text>
                  </View>
                )}
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
});

const createStyles = (THEME: ThemePalette) => StyleSheet.create({
  handFan: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'flex-end',
    paddingTop: 12,
    paddingBottom: 2,
    width: '100%',
    maxWidth: 1120,
  },
  handSingleRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'flex-end',
  },
  handGrid: {
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 10,
    paddingTop: 10,
    paddingBottom: 2,
    width: '100%',
  },
  handGridRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'flex-end',
  },
  handFanShort: {
    paddingTop: 6,
    paddingBottom: 0,
  },
  handFanMobile: {
    paddingTop: 10,
    paddingBottom: 0,
  },
  handFanLandscape: {
    width: undefined,
    flex: 1,
    paddingTop: 6,
    paddingBottom: 0,
  },
  emptyCardHalo: {
    borderRadius: 9,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: THEME.goldHaloBorder,
    backgroundColor: THEME.feltInset,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 5,
  },
  emptyCardHaloInner: {
    flex: 1,
    width: '100%',
    borderRadius: 6,
    borderWidth: 1,
    borderColor: THEME.neutralTintBg,
  },
  handUnderPill: {
    position: 'absolute',
    bottom: 2,
    alignSelf: 'center',
    backgroundColor: THEME.goldPillBg,
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
  handUnderPillText: {
    color: THEME.textOnGold,
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.4,
  },
});

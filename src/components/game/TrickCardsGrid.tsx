import React, { useEffect, useState } from 'react';
import { Animated, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { objectName } from '../../engine/grammar';
import { canSeatSeeGoingAlone } from '../../engine/rules';
import {
  canMarkSeatAsSuspect,
  getSeatRoleIndicator,
  SeatRoleIndicator,
} from '../../engine/tableRoles';
import {
  Card,
  DeckColorMode,
  DeckStyleId,
  GameState,
  PlayedCard,
  PlayerConfig,
} from '../../engine/types';
import type { ThemePalette } from '../../theme/colors';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import { SvgCard } from '../cards/SvgCard';
import { SheepsheadIcon } from '../ui/SheepsheadIcon';
import { RoleBadge } from './RoleBadge';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';

const AnimatedTrickCard = React.memo(function AnimatedTrickCard({
  card,
  deckStyle,
  colorMode,
  width,
  isWinner,
  showTrumpBadge,
  showPointBadge,
  playerName,
  compact,
  seat,
  roleIndicator,
  goingAlone,
  partnerRevealed,
  isCardUnder = false,
  canToggleSuspect,
  onToggleSuspect,
  blockBackdropPress = false,
  reduceMotion = false,
}: {
  card: Card;
  deckStyle: DeckStyleId;
  colorMode: DeckColorMode;
  width: number;
  isWinner: boolean;
  showTrumpBadge: boolean;
  showPointBadge: boolean;
  playerName: string;
  compact: boolean;
  seat: number;
  roleIndicator: SeatRoleIndicator;
  goingAlone: boolean;
  partnerRevealed: boolean;
  isCardUnder?: boolean;
  canToggleSuspect: boolean;
  onToggleSuspect?: (seat: number) => void;
  blockBackdropPress?: boolean;
  reduceMotion?: boolean;
}) {
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [anim] = useState(() => new Animated.Value(reduceMotion ? 1 : 0));
  const [winScale] = useState(() => new Animated.Value(1));
  const [translateY] = useState(() =>
    anim.interpolate({
      inputRange: [0, 1],
      outputRange: [-14, 0],
    }),
  );
  const [enterScale] = useState(() =>
    anim.interpolate({
      inputRange: [0, 1],
      outputRange: [0.88, 1],
    }),
  );
  const [combinedScale] = useState(() => Animated.multiply(enterScale, winScale));

  useEffect(() => {
    if (reduceMotion) {
      anim.setValue(1);
      return;
    }
    Animated.timing(anim, {
      toValue: 1,
      duration: 180,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  }, [anim, reduceMotion]);

  useEffect(() => {
    if (isWinner && !reduceMotion) {
      Animated.spring(winScale, {
        toValue: 1.06,
        friction: 6,
        tension: 120,
        useNativeDriver: USE_NATIVE_DRIVER,
      }).start();
    } else {
      winScale.setValue(isWinner ? 1.04 : 1);
    }
  }, [isWinner, winScale, reduceMotion]);

  const useFullRoleLabel = width >= 72 || !compact;
  const roleBadge =
    roleIndicator === 'picker' ? (
      <RoleBadge
        role="picker"
        label={
          goingAlone
            ? useFullRoleLabel
              ? 'ALONE'
              : 'SOLO'
            : useFullRoleLabel
              ? 'PICKER'
              : 'PICK'
        }
        compact={!useFullRoleLabel}
      />
    ) : roleIndicator === 'partner' ? (
      <RoleBadge
        role="partner"
        label={useFullRoleLabel ? (partnerRevealed ? 'PARTNER' : 'SECRET') : 'PART'}
        compact={!useFullRoleLabel}
      />
    ) : roleIndicator === 'suspect' ? (
      <RoleBadge role="suspect" compact />
    ) : null;

  const slotContent = (
    <>
      <SvgCard
        card={card}
        deckStyle={deckStyle}
        colorMode={colorMode}
        width={width}
        selected={isWinner}
        selectedLift={-6}
        showTrumpBadge={showTrumpBadge}
        showPointBadge={showPointBadge}
      />
      <View style={styles.trickPlayerRow}>
        {isWinner ? (
          <SheepsheadIcon
            name="trick-winner"
            size={compact ? 10 : 11}
            color={THEME.goldLight}
            decorative
          />
        ) : null}
        <Text
          style={[
            styles.trickPlayerTag,
            compact && styles.trickPlayerTagCompact,
            { maxWidth: Math.max(width + (isWinner ? 2 : 12), compact ? 66 : 80) },
            isWinner && styles.trickWinnerTag,
          ]}
          numberOfLines={1}
        >
          {playerName}
        </Text>
      </View>
      <View style={[styles.trickRoleSlot, compact && styles.trickRoleSlotCompact]}>
        {isCardUnder ? (
          <View style={styles.cardUnderBadge}>
            <Text style={styles.cardUnderBadgeText}>UNDER</Text>
          </View>
        ) : (
          roleBadge
        )}
      </View>
    </>
  );

  return (
    <Animated.View
      pointerEvents="auto"
      style={[
        styles.trickCardSlot,
        {
          opacity: anim,
          transform: [{ translateY }, { scale: combinedScale }],
        },
      ]}
    >
      {canToggleSuspect && onToggleSuspect ? (
        <Pressable
          onPress={(e) => {
            e.stopPropagation?.();
            onToggleSuspect(seat);
          }}
          style={({ pressed }) => [
            styles.trickCardSlotPressable,
            pressed && styles.trickCardSlotPressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel={
            roleIndicator === 'suspect'
              ? `Remove partner suspect mark from ${objectName(playerName)}`
              : `Mark ${objectName(playerName)} as a partner suspect`
          }
          aria-pressed={roleIndicator === 'suspect'}
        >
          {slotContent}
        </Pressable>
      ) : blockBackdropPress ? (
        <View
          onStartShouldSetResponder={() => true}
          style={styles.trickCardSlotPressable}
        >
          {slotContent}
        </View>
      ) : (
        slotContent
      )}
    </Animated.View>
  );
});

export interface TrickCardsGridProps {
  plays: PlayedCard[];
  phase: GameState['phase'];
  winnerSeat: number | null;
  players: PlayerConfig[];
  state: GameState;
  viewerSeat: number;
  viewerSuspectSeats: ReadonlySet<number>;
  deckStyle: DeckStyleId;
  colorMode: DeckColorMode;
  showTrumpBadges: boolean;
  showPointBadges: boolean;
  trickCardWidth: number;
  trickRowHeight: number;
  trickRowGap: number;
  useTwoRowTrick: boolean;
  isMobile: boolean;
  width: number;
  canToggleSuspects: boolean;
  onToggleSuspect?: (seat: number) => void;
  blockBackdropPress?: boolean;
  reduceMotion?: boolean;
  emptyText: string;
  getPlayerLabel?: (seat: number) => string;
}

/**
 * Shared trick card grid used by both PlayTable and OnlineTableView.
 * In 2-row mobile mode, BOTH rows always keep their fixed height so cards 1–3
 * stay anchored in the top row and never jump or rearrange when card 4 is played.
 */
export const TrickCardsGrid = React.memo(function TrickCardsGrid({
  plays,
  phase,
  winnerSeat,
  players,
  state,
  viewerSeat,
  viewerSuspectSeats,
  deckStyle,
  colorMode,
  showTrumpBadges,
  showPointBadges,
  trickCardWidth,
  trickRowHeight,
  trickRowGap,
  useTwoRowTrick,
  isMobile,
  width,
  canToggleSuspects,
  onToggleSuspect,
  blockBackdropPress = false,
  reduceMotion = false,
  emptyText,
  getPlayerLabel,
}: TrickCardsGridProps) {
  const styles = useThemedStyles(createStyles);
  if (plays.length === 0) {
    return (
      <Text style={styles.feltSub} pointerEvents="none">
        {emptyText}
      </Text>
    );
  }

  const renderCard = (play: PlayedCard) => {
    const isWinner = phase === 'trick-over' && winnerSeat === play.seat;
    const roleIndicator = getSeatRoleIndicator(
      state,
      viewerSeat,
      play.seat,
      viewerSuspectSeats,
    );
    const canToggleCardSuspect =
      canToggleSuspects && canMarkSeatAsSuspect(state, viewerSeat, play.seat);
    const label = getPlayerLabel
      ? getPlayerLabel(play.seat)
      : (players[play.seat]?.name ?? '');
    return (
      <AnimatedTrickCard
        key={play.card.id}
        card={play.card}
        deckStyle={deckStyle}
        colorMode={colorMode}
        width={trickCardWidth}
        isWinner={isWinner}
        showTrumpBadge={showTrumpBadges}
        showPointBadge={showPointBadges}
        playerName={label}
        compact={isMobile}
        seat={play.seat}
        roleIndicator={roleIndicator}
        goingAlone={canSeatSeeGoingAlone(state, viewerSeat)}
        partnerRevealed={state.partnerRevealed}
        isCardUnder={Boolean(play.isCardUnder)}
        canToggleSuspect={canToggleCardSuspect}
        onToggleSuspect={onToggleSuspect}
        blockBackdropPress={blockBackdropPress}
        reduceMotion={reduceMotion}
      />
    );
  };

  if (useTwoRowTrick) {
    return (
      <View pointerEvents="box-none" style={[styles.trickTwoRowWrap, { gap: trickRowGap }]}>
        {[plays.slice(0, 3), plays.slice(3, 5)].map((rowPlays, rowIdx) => (
          <View
            key={rowIdx}
            pointerEvents="box-none"
            style={[styles.trickTwoRowLine, { height: trickRowHeight }]}
          >
            {rowPlays.map(renderCard)}
          </View>
        ))}
      </View>
    );
  }

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.trickCardsRow,
        isMobile && styles.trickCardsRowMobile,
        width >= 340 && styles.trickCardsNoWrap,
      ]}
    >
      {plays.map(renderCard)}
    </View>
  );
});

const createStyles = (THEME: ThemePalette) => StyleSheet.create({
  feltSub: {
    color: THEME.textSecondary,
    fontSize: 14,
    textAlign: 'center',
    maxWidth: 460,
    lineHeight: 20,
  },
  trickTwoRowWrap: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  trickTwoRowLine: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'flex-end',
    gap: 8,
    paddingTop: 8,
  },
  trickCardsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignItems: 'flex-start',
    gap: 10,
  },
  trickCardsRowMobile: {
    gap: 4,
  },
  trickCardsNoWrap: {
    flexWrap: 'nowrap',
  },
  trickCardSlot: {
    alignItems: 'center',
    gap: 3,
  },
  trickCardSlotPressable: {
    alignItems: 'center',
    gap: 3,
  },
  trickCardSlotPressed: {
    opacity: 0.82,
  },
  trickPlayerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  trickPlayerTag: {
    color: THEME.textSecondary,
    fontSize: 12.5,
    fontWeight: '700',
    maxWidth: 92,
  },
  trickPlayerTagCompact: {
    fontSize: 12.5,
    maxWidth: 76,
  },
  trickWinnerTag: {
    color: THEME.goldLight,
    fontWeight: '900',
  },
  trickRoleSlot: {
    minHeight: 22,
    justifyContent: 'center',
    alignItems: 'center',
  },
  trickRoleSlotCompact: {
    minHeight: 21,
  },
  cardUnderBadge: {
    backgroundColor: THEME.goldSubtleStrong,
    borderWidth: 1,
    borderColor: THEME.borderGold,
    borderRadius: 5,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  cardUnderBadgeText: {
    color: THEME.goldLight,
    fontSize: 10.5,
    fontWeight: '900',
    letterSpacing: 0.4,
  },
});

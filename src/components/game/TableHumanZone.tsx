import React from 'react';
import { LayoutChangeEvent, Text, View } from 'react-native';
import type { GameState } from '../../engine/types';
import { useThemedStyles } from '../../theme/ThemeContext';
import { PlayerHandFan, type PlayerHandFanProps } from './PlayerHandFan';
import { PlayerSeatBadge } from './PlayerSeatBadge';
import { createTableArenaStyles } from './tableArenaStyles';

export interface TableHumanZoneProps extends PlayerHandFanProps {
  width: number;
  isVeryShort: boolean;
  isMyTurn: boolean;
  turnLabel: string;
  idleHint: string;
  cardsLeftOverride?: number;
  onHumanZoneLayout?: (e: LayoutChangeEvent) => void;
}

/**
 * Shared viewer seat header row + PlayerHandFan container across
 * Solo, Online, and Coach Academy tables.
 */
export const TableHumanZone = React.memo(function TableHumanZone({
  width,
  isVeryShort,
  isMyTurn,
  turnLabel,
  idleHint,
  cardsLeftOverride,
  onHumanZoneLayout,
  state,
  viewerSeat,
  isShort,
  isMobile,
  isLandscapeShort,
  ...handFanProps
}: TableHumanZoneProps) {
  const styles = useThemedStyles(createTableArenaStyles);
  const viewerPlayer = (state as GameState).players[viewerSeat];

  return (
    <View
      testID="play-human-zone"
      onLayout={onHumanZoneLayout}
      style={[
        styles.humanZone,
        isShort && styles.humanZoneShort,
        isMobile && styles.humanZoneMobile,
        isLandscapeShort && styles.humanZoneLandscape,
      ]}
    >
      {!isLandscapeShort ? (
        <View
          style={[
            styles.humanHeaderRow,
            (isVeryShort || isMobile) && styles.humanHeaderRowTight,
          ]}
        >
          <PlayerSeatBadge
            player={viewerPlayer}
            state={state}
            viewerSeat={viewerSeat}
            compact
            slim={isMobile || isVeryShort}
            showPillsInSlim={isMobile}
            width={isMobile ? Math.min(242, Math.max(196, width - 126)) : 176}
            cardsLeftOverride={cardsLeftOverride}
          />
          {isMyTurn ? (
            <View style={[styles.yourTurnPill, isMobile && styles.yourTurnPillMobile]}>
              <Text style={styles.yourTurnText}>{turnLabel}</Text>
            </View>
          ) : (
            <Text style={styles.handHint} numberOfLines={1}>
              {idleHint}
            </Text>
          )}
        </View>
      ) : (
        <PlayerSeatBadge
          player={viewerPlayer}
          state={state}
          viewerSeat={viewerSeat}
          compact
          slim
          width={136}
          cardsLeftOverride={cardsLeftOverride}
        />
      )}

      <PlayerHandFan
        state={state}
        viewerSeat={viewerSeat}
        isShort={isShort}
        isMobile={isMobile}
        isLandscapeShort={isLandscapeShort}
        {...handFanProps}
      />
    </View>
  );
});

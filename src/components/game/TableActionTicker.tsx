import React from 'react';
import { View } from 'react-native';
import type { DeckColorMode } from '../../engine/types';
import { useThemedStyles } from '../../theme/ThemeContext';
import { SuitText } from '../ui/SuitText';
import { createTableArenaStyles } from './tableArenaStyles';

export interface TableActionTickerProps {
  text: string | null;
  emphasis?: 'normal' | 'highlight' | 'warn';
  colorMode: DeckColorMode;
  isMobile: boolean;
  isLandscapeShort: boolean;
  hideTicker?: boolean;
  mobileOverlay?: React.ReactNode;
}

/**
 * Shared fixed-height action ticker anchored beneath the felt oval across
 * Solo, Online, and Coach Academy tables so log updates never shift layout.
 */
export const TableActionTicker = React.memo(function TableActionTicker({
  text,
  emphasis,
  colorMode,
  isMobile,
  isLandscapeShort,
  hideTicker = false,
  mobileOverlay,
}: TableActionTickerProps) {
  const styles = useThemedStyles(createTableArenaStyles);

  if (isLandscapeShort) return null;

  return (
    <>
      <View style={[styles.tickerSlot, isMobile && styles.tickerSlotMobile]} />
      {text && !hideTicker ? (
        <View style={styles.tickerAnchor} pointerEvents="none">
          <View
            testID="play-action-ticker"
            style={[styles.ticker, isMobile && styles.tickerMobile]}
          >
            <SuitText
              text={text}
              colorMode={colorMode}
              style={[
                styles.tickerText,
                isMobile && styles.tickerTextMobile,
                emphasis === 'highlight' && styles.tickerHighlight,
                emphasis === 'warn' && styles.tickerWarn,
              ]}
            />
          </View>
        </View>
      ) : null}
      {mobileOverlay ?? null}
    </>
  );
});

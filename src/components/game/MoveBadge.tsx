import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { MoveClassification } from '../../engine/types';
import type { ThemePalette } from '../../theme/colors';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import { SheepsheadIcon } from '../ui/SheepsheadIcon';

interface MoveBadgeProps {
  classification: MoveClassification;
  showLabel?: boolean;
  size?: 'sm' | 'md';
}

export const MoveBadge = React.memo(function MoveBadge({
  classification,
  showLabel = false,
  size = 'md',
}: MoveBadgeProps) {
  const { moveClassStyle } = useTheme();
  const styles = useThemedStyles(createStyles);
  const style = moveClassStyle[classification];
  const vectorName =
    classification === 'best'
      ? 'trick-winner'
      : classification === 'good'
        ? 'verified'
        : null;
  const iconSize = showLabel ? 12 : size === 'sm' ? 11.5 : 14;

  if (!showLabel) {
    return (
      <View
        style={[
          styles.circle,
          size === 'sm' ? styles.circleSm : styles.circleMd,
          { backgroundColor: style.bg },
        ]}
      >
        {vectorName ? (
          <SheepsheadIcon name={vectorName} size={iconSize} color={style.text} decorative />
        ) : (
          <Text
            style={[
              styles.symbol,
              size === 'sm' ? styles.symbolSm : styles.symbolMd,
              { color: style.text },
            ]}
          >
            {style.symbol}
          </Text>
        )}
      </View>
    );
  }

  return (
    <View style={[styles.pill, { backgroundColor: style.bg }]}>
      {vectorName ? (
        <SheepsheadIcon name={vectorName} size={iconSize} color={style.text} decorative />
      ) : (
        <Text style={[styles.pillSymbol, { color: style.text }]}>{style.symbol}</Text>
      )}
      <Text style={[styles.pillLabel, { color: style.text }]}>{style.label}</Text>
    </View>
  );
});

const createStyles = (_THEME: ThemePalette) => StyleSheet.create({
  circle: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  circleSm: {
    width: 20,
    height: 20,
    borderRadius: 10,
  },
  circleMd: {
    width: 26,
    height: 26,
    borderRadius: 13,
  },
  symbol: {
    fontWeight: '900',
  },
  symbolSm: {
    fontSize: 11,
  },
  symbolMd: {
    fontSize: 12.5,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  pillSymbol: {
    fontSize: 12,
    fontWeight: '900',
  },
  pillLabel: {
    fontSize: 12,
    fontWeight: '800',
  },
});

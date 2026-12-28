import React from 'react';
import { Platform, View } from 'react-native';
import Svg, { G, Path, Rect } from 'react-native-svg';
import { getSuitColors, getSurfaceSuitColors, SUIT_NAMES } from '../../engine/cards';
import type { DeckColorMode, DeckStyleId, Suit } from '../../engine/types';
import { useTheme } from '../../theme/ThemeContext';

export const DIAMOND_GEO_PATH = 'M 0 -10 L 8.2 0 L 0 10 L -8.2 0 Z';
export const DIAMOND_CLASSIC_PATH =
  'M 0 -10.5 Q 3.5 -3.5 8.5 0 Q 3.5 3.5 0 10.5 Q -3.5 3.5 -8.5 0 Q -3.5 -3.5 0 -10.5 Z';
export const HEART_GEO_PATH =
  'M 0 9.5 L -8.8 0.5 A 4.8 4.8 0 0 1 0 -5.2 A 4.8 4.8 0 0 1 8.8 0.5 Z';
export const HEART_CLASSIC_PATH =
  'M 0 10 C -1.5 7.5 -9.5 3 -9.5 -2.8 C -9.5 -7.2 -6 -9.8 -2.8 -9.8 C -1 -9.8 0 -8.4 0 -7.2 C 0 -8.4 1 -9.8 2.8 -9.8 C 6 -9.8 9.5 -7.2 9.5 -2.8 C 9.5 3 1.5 7.5 0 10 Z';
export const SPADE_PATH =
  'M 0 -10.5 C 2.2 -6.5 9.2 -2 9.2 2.8 C 9.2 6.2 6.5 7.8 4 7.8 C 2.2 7.8 1.2 6.8 0.6 5.8 C 1 8 2.4 9.5 4.2 10.5 L -4.2 10.5 C -2.4 9.5 -1 8 -0.6 5.8 C -1.2 6.8 -2.2 7.8 -4 7.8 C -6.5 7.8 -9.2 6.2 -9.2 2.8 C -9.2 -2 -2.2 -6.5 0 -10.5 Z';
// Single-path compound club trefoil + flared stem (replaces 3 Circles + 1 Path -> 75% fewer SVG nodes)
export const CLUB_PATH =
  'M 0 -9.8 A 4.4 4.4 0 1 1 0 -1.0 A 4.4 4.4 0 1 1 0 -9.8 Z ' +
  'M -5.1 -2.8 A 4.3 4.3 0 1 1 -5.1 5.8 A 4.3 4.3 0 1 1 -5.1 -2.8 Z ' +
  'M 5.1 -2.8 A 4.3 4.3 0 1 1 5.1 5.8 A 4.3 4.3 0 1 1 5.1 -2.8 Z ' +
  'M -2.2 1.2 L 2.2 1.2 L 1.2 6.5 C 1.8 8.5 3 9.7 4.4 10.5 L -4.4 10.5 C -3 9.7 -1.8 8.5 -1.2 6.5 Z';

export function getSuitPath(suit: Suit, geometric = false): string {
  if (suit === 'diamonds') {
    return geometric ? DIAMOND_GEO_PATH : DIAMOND_CLASSIC_PATH;
  }
  if (suit === 'hearts') {
    return geometric ? HEART_GEO_PATH : HEART_CLASSIC_PATH;
  }
  if (suit === 'spades') {
    return SPADE_PATH;
  }
  return CLUB_PATH;
}

export function isGeometricDeckStyle(deckStyle?: DeckStyleId): boolean {
  return deckStyle === 'jumbo' || deckStyle === 'modern';
}

export interface SuitIconProps {
  suit: Suit;
  size?: number;
  colorMode?: DeckColorMode;
  surface?: 'dark' | 'card';
  color?: string;
  geometric?: boolean;
  decorative?: boolean;
  inline?: boolean;
}

/**
 * Pure vector SVG suit icon sharing the exact pip geometry rendered on `SvgCard`,
 * replacing inconsistent OS emoji glyphs across HUDs, ticker text, buttons, and legends.
 */
export const SuitIcon = React.memo(function SuitIcon({
  suit,
  size = 13,
  colorMode = '4-color',
  surface = 'dark',
  color,
  geometric = true,
  decorative = false,
  inline = false,
}: SuitIconProps) {
  const { resolvedTheme } = useTheme();
  const fill =
    color ??
    (surface === 'card'
      ? getSuitColors(colorMode)[suit].primary
      : getSurfaceSuitColors(colorMode, resolvedTheme)[suit]);
  const d = getSuitPath(suit, geometric);
  const label = SUIT_NAMES[suit];

  const webInlineStyle =
    inline && Platform.OS === 'web'
      ? ({
          display: 'inline-block',
          verticalAlign: '-0.14em',
          marginLeft: 1,
          marginRight: 0.5,
          flexShrink: 0,
        } as any)
      : undefined;

  const svg = decorative ? (
    <Svg
      width={size}
      height={size}
      viewBox="-11 -11.5 22 23"
      style={webInlineStyle}
      aria-hidden
      accessible={false}
      focusable={false}
    >
      <G>
        <Path d={d} fill={fill} />
      </G>
    </Svg>
  ) : (
    <Svg
      width={size}
      height={size}
      viewBox="-11 -11.5 22 23"
      style={webInlineStyle}
      role="img"
      aria-label={label}
      accessibilityLabel={label}
      focusable={false}
    >
      <G>
        <Path d={d} fill={fill} />
      </G>
    </Svg>
  );

  if (inline && Platform.OS !== 'web') {
    return (
      <View
        style={{
          width: size + 1,
          height: size,
          alignItems: 'center',
          justifyContent: 'center',
          transform: [{ translateY: 1 }],
        }}
      >
        {svg}
      </View>
    );
  }

  return svg;
});

export interface MiniCardIconProps {
  size?: number;
  color?: string;
}

/**
 * Crisp vector mini playing-card icon replacing the tiny Unicode card-back emoji (`🂠`).
 */
export const MiniCardIcon = React.memo(function MiniCardIcon({
  size = 12,
  color,
}: MiniCardIconProps) {
  const { theme } = useTheme();
  const strokeColor = color ?? theme.textSecondary;
  const width = Math.max(8, Math.round(size * 0.78));
  return (
    <Svg
      width={width}
      height={size}
      viewBox="0 0 12 16"
      aria-hidden
      accessible={false}
      focusable={false}
    >
      <Rect
        x={0.9}
        y={0.9}
        width={10.2}
        height={14.2}
        rx={2}
        fill="none"
        stroke={strokeColor}
        strokeWidth={1.35}
      />
      <Rect
        x={2.8}
        y={2.8}
        width={6.4}
        height={10.4}
        rx={1}
        fill={strokeColor}
        fillOpacity={0.22}
        stroke={strokeColor}
        strokeOpacity={0.65}
        strokeWidth={0.75}
      />
      <Path d="M 6 5.2 L 8.2 8 L 6 10.8 L 3.8 8 Z" fill={strokeColor} fillOpacity={0.85} />
    </Svg>
  );
});

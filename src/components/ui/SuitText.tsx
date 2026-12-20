import React from 'react';
import { StyleProp, Text, TextStyle } from 'react-native';
import { getDarkSurfaceSuitColors } from '../../engine/cards';
import { DeckColorMode, Suit } from '../../engine/types';

interface SuitTextProps {
  text: string;
  colorMode?: DeckColorMode;
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
}

const SUIT_TOKEN_REGEX =
  /((?:A|K|Q|J|10|[0-9]+)[♣♠♥♦]|[♣♠♥♦](?:\s+(?:Clubs|Spades|Hearts|Diamonds))?)/g;

function detectSuit(token: string): Suit | null {
  if (token.includes('♣')) return 'clubs';
  if (token.includes('♠')) return 'spades';
  if (token.includes('♥')) return 'hearts';
  if (token.includes('♦')) return 'diamonds';
  return null;
}

/**
 * Renders text on dark surfaces with inline card codes (e.g. Q♣, 10♥, 9♦)
 * and suit names (e.g. ♣ Clubs, ♦ Diamonds) highlighted in the active 4-color or 2-color palette.
 */
export const SuitText = React.memo(function SuitText({
  text,
  colorMode = '4-color',
  style,
  numberOfLines,
}: SuitTextProps) {
  const palette = getDarkSurfaceSuitColors(colorMode);
  const parts = text.split(SUIT_TOKEN_REGEX);

  return (
    <Text style={style} numberOfLines={numberOfLines}>
      {parts.map((part, idx) => {
        if (!part) return null;
        const suit = detectSuit(part);
        if (!suit) {
          return <React.Fragment key={idx}>{part}</React.Fragment>;
        }
        return (
          <Text key={idx} style={{ color: palette[suit], fontWeight: '900' }}>
            {part}
          </Text>
        );
      })}
    </Text>
  );
});

import React, { useMemo } from 'react';
import { Platform, StyleProp, StyleSheet, Text, TextStyle } from 'react-native';
import { getSuitColors, getSurfaceSuitColors } from '../../engine/cards';
import { DeckColorMode, DeckStyleId } from '../../engine/types';
import { useOptionalDeckAppearance } from '../../state/GameSettingsContext';
import { useTheme } from '../../theme/ThemeContext';
import { parseSuitText } from '../../utils/suitText';
import { isGeometricDeckStyle, SuitIcon } from '../cards/SuitIcon';

interface SuitTextProps {
  text: string;
  colorMode?: DeckColorMode;
  deckStyle?: DeckStyleId;
  surface?: 'dark' | 'card' | 'inherit';
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
}

/**
 * Renders text with inline card codes (e.g. Q♣, 10♥, 9♦) and suit names
 * (e.g. ♣ Clubs, ♦ Diamonds) using crisp vector SVG suit icons that match
 * the active deck style and 4-color / 2-color palette instead of OS emojis.
 */
export const SuitText = React.memo(function SuitText({
  text,
  colorMode,
  deckStyle,
  surface = 'dark',
  style,
  numberOfLines,
}: SuitTextProps) {
  const appearance = useOptionalDeckAppearance();
  const { resolvedTheme, theme } = useTheme();
  const effectiveColorMode = colorMode ?? appearance.deckColorMode;
  const effectiveDeckStyle = deckStyle ?? appearance.deckStyle;
  const geometric = isGeometricDeckStyle(effectiveDeckStyle);

  const flatStyle = StyleSheet.flatten(style);
  const fontSize = typeof flatStyle?.fontSize === 'number' ? flatStyle.fontSize : 13;
  const iconSize = Math.max(10, Math.round(fontSize * 0.94));
  const surfacePalette = getSurfaceSuitColors(effectiveColorMode, resolvedTheme);
  const cardPalette = getSuitColors(effectiveColorMode);
  const inheritColor =
    typeof flatStyle?.color === 'string' ? flatStyle.color : theme.textPrimary;

  const segments = useMemo(() => parseSuitText(text), [text]);

  return (
    <Text style={style} numberOfLines={numberOfLines}>
      {segments.map((seg, idx) => {
        if (seg.type === 'text') {
          return <React.Fragment key={idx}>{seg.text}</React.Fragment>;
        }

        const tokenColor =
          surface === 'inherit'
            ? inheritColor
            : surface === 'card'
              ? cardPalette[seg.suit].primary
              : surfacePalette[seg.suit];

        if (seg.rank) {
          return (
            <Text
              key={idx}
              style={[
                { color: tokenColor, fontWeight: '900' },
                Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : null,
              ]}
            >
              {`${seg.rank}\u2060`}
              <SuitIcon
                suit={seg.suit}
                size={iconSize}
                color={tokenColor}
                geometric={geometric}
                inline
                decorative={false}
              />
            </Text>
          );
        }

        if (seg.suitName) {
          return (
            <React.Fragment key={idx}>
              <SuitIcon
                suit={seg.suit}
                size={iconSize}
                color={tokenColor}
                geometric={geometric}
                inline
                decorative
              />
              <Text style={{ color: tokenColor, fontWeight: '900' }}>
                {` ${seg.suitName}`}
              </Text>
            </React.Fragment>
          );
        }

        return (
          <SuitIcon
            key={idx}
            suit={seg.suit}
            size={iconSize}
            color={tokenColor}
            geometric={geometric}
            inline
            decorative={false}
          />
        );
      })}
    </Text>
  );
});

import React from 'react';
import { Pressable, StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { getSuitColors } from '../../engine/cards';
import { useOptionalDeckAppearance } from '../../state/GameSettingsContext';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';
import type { ThemePalette } from '../../theme/colors';
import { FONT_FAMILY } from '../../theme/typography';
import { formatAccessibleSuitText, hasSuitSymbol, parseSuitText } from '../../utils/suitText';
import { isGeometricDeckStyle, SuitIcon } from '../cards/SuitIcon';
import { SheepsheadIcon } from './SheepsheadIcon';
import { SuitText } from './SuitText';
import type { SheepsheadIconName } from '../../utils/sheepsheadIcons';

type ChessButtonVariant = 'primary' | 'secondary' | 'coach' | 'danger' | 'gold';
type ChessButtonSize = 'sm' | 'md' | 'lg';

interface ChessButtonProps {
  title: string;
  subtitle?: string;
  icon?: SheepsheadIconName;
  onPress: () => void;
  onPressIn?: () => void;
  onHoverIn?: () => void;
  variant?: ChessButtonVariant;
  size?: ChessButtonSize;
  disabled?: boolean;
  numberOfLines?: number;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  testID?: string;
}

function getVariantStyle(
  variant: ChessButtonVariant,
  THEME: ThemePalette,
): { bg: string; hoverBg: string; border: string; lip: string; text: string; sub: string } {
  switch (variant) {
    case 'secondary':
      return {
        bg: THEME.secondaryBtn,
        hoverBg: THEME.bgCardElevated,
        border: THEME.borderStrong,
        lip: THEME.secondaryBtnLip,
        text: THEME.textPrimary,
        sub: THEME.textSecondary,
      };
    case 'coach':
      return {
        bg: THEME.coachAction,
        hoverBg: THEME.coachActionLip,
        border: THEME.borderLightHairline,
        lip: THEME.coachActionLip,
        text: THEME.textOnAccent,
        sub: THEME.coachActionSub,
      };
    case 'danger':
      return {
        bg: THEME.dangerAction,
        hoverBg: THEME.dangerActionLip,
        border: THEME.borderLightHairline,
        lip: THEME.dangerActionLip,
        text: THEME.textOnAccent,
        sub: THEME.dangerActionSub,
      };
    case 'gold':
      return {
        bg: THEME.goldAction,
        hoverBg: THEME.goldLight,
        border: THEME.borderLightHairline,
        lip: THEME.goldActionLip,
        text: THEME.textOnGold,
        sub: THEME.textOnGold,
      };
    default:
      return {
        bg: THEME.actionPrimary,
        hoverBg: THEME.actionPrimaryHover,
        border: THEME.borderLightHairline,
        lip: THEME.actionPrimaryLip,
        text: THEME.textOnAccent,
        sub: THEME.actionPrimarySub,
      };
  }
}

export const ChessButton = React.memo(function ChessButton({
  title,
  subtitle,
  icon,
  onPress,
  onPressIn,
  onHoverIn,
  variant = 'primary',
  size = 'md',
  disabled = false,
  numberOfLines,
  style,
  accessibilityLabel,
  testID,
}: ChessButtonProps) {
  const appearance = useOptionalDeckAppearance();
  const { theme } = useTheme();
  const styles = useThemedStyles(createStyles);
  const palette = getVariantStyle(variant, theme);
  const lipHeight = size === 'sm' ? 2 : 3;
  const titleHasSuit = hasSuitSymbol(title);
  const subtitleHasSuit = hasSuitSymbol(subtitle);
  const geometric = isGeometricDeckStyle(appearance.deckStyle);
  const cardPalette = getSuitColors(appearance.deckColorMode);
  const titleSizeStyle =
    size === 'sm' ? styles.titleSm : size === 'lg' ? styles.titleLg : styles.titleMd;
  const miniIconSize = size === 'sm' ? 11 : size === 'lg' ? 14 : 12.5;
  const leadingIconSize = size === 'sm' ? 14 : size === 'lg' ? 17 : 15;
  const computedA11yLabel =
    accessibilityLabel ?? (titleHasSuit ? formatAccessibleSuitText(title) : title);

  return (
    <Pressable
      testID={testID}
      onPress={disabled ? undefined : onPress}
      onPressIn={disabled ? undefined : onPressIn}
      onHoverIn={disabled ? undefined : onHoverIn}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={computedA11yLabel}
      accessibilityState={{ disabled }}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.base,
        size === 'sm' ? styles.sm : size === 'lg' ? styles.lg : styles.md,
        {
          backgroundColor: hovered && !disabled && !pressed ? palette.hoverBg : palette.bg,
          borderColor: palette.border,
          borderBottomColor: palette.lip,
          borderBottomWidth: pressed && !disabled ? 1 : lipHeight,
        },
        pressed && !disabled && { transform: [{ translateY: lipHeight - 1 }] },
        disabled && styles.disabled,
        style,
      ]}
    >
      {titleHasSuit ? (
        <View style={styles.titleSuitRow}>
          {icon ? (
            <SheepsheadIcon name={icon} size={leadingIconSize} color={palette.text} decorative />
          ) : null}
          {parseSuitText(title).map((seg, idx) => {
            if (seg.type === 'text') {
              const trimmed = seg.text.trim();
              if (!trimmed) return null;
              return (
                <Text
                  key={idx}
                  style={[styles.title, titleSizeStyle, { color: palette.text }]}
                  numberOfLines={numberOfLines}
                >
                  {trimmed}
                </Text>
              );
            }

            if (seg.rank) {
              const cardInk = cardPalette[seg.suit].primary;
              return (
                <View key={idx} style={styles.miniCardBadge}>
                  <Text
                    style={[
                      styles.miniCardRank,
                      size === 'sm'
                        ? styles.miniCardRankSm
                        : size === 'lg'
                          ? styles.miniCardRankLg
                          : styles.miniCardRankMd,
                      { color: cardInk },
                    ]}
                  >
                    {seg.rank}
                  </Text>
                  <SuitIcon
                    suit={seg.suit}
                    size={miniIconSize}
                    color={cardInk}
                    geometric={geometric}
                    decorative
                  />
                </View>
              );
            }

            return (
              <View key={idx} style={styles.inlineSuitWrap}>
                <SuitIcon
                  suit={seg.suit}
                  size={miniIconSize}
                  color={palette.text}
                  geometric={geometric}
                  decorative
                />
                {seg.suitName ? (
                  <Text
                    style={[styles.title, titleSizeStyle, { color: palette.text }]}
                    numberOfLines={numberOfLines}
                  >
                    {seg.suitName}
                  </Text>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : icon ? (
        <View style={styles.iconTitleRow}>
          <SheepsheadIcon name={icon} size={leadingIconSize} color={palette.text} decorative />
          <Text
            style={[styles.title, titleSizeStyle, { color: palette.text }]}
            numberOfLines={numberOfLines}
          >
            {title}
          </Text>
        </View>
      ) : (
        <Text
          style={[styles.title, titleSizeStyle, { color: palette.text }]}
          numberOfLines={numberOfLines}
        >
          {title}
        </Text>
      )}
      {subtitle ? (
        subtitleHasSuit ? (
          <SuitText
            text={subtitle}
            colorMode={appearance.deckColorMode}
            deckStyle={appearance.deckStyle}
            surface="inherit"
            style={[styles.subtitle, { color: palette.sub }]}
            numberOfLines={numberOfLines}
          />
        ) : (
          <Text style={[styles.subtitle, { color: palette.sub }]} numberOfLines={numberOfLines}>
            {subtitle}
          </Text>
        )
      ) : null}
    </Pressable>
  );
});

const createStyles = (THEME: ThemePalette) => StyleSheet.create({
  base: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    borderWidth: 1,
  },
  sm: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  md: {
    paddingHorizontal: 14,
    paddingVertical: 11,
    minWidth: 100,
  },
  lg: {
    paddingHorizontal: 18,
    paddingVertical: 13,
    borderRadius: 12,
  },
  titleSuitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 4,
  },
  iconTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  inlineSuitWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  miniCardBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    backgroundColor: THEME.surfaceLight,
    borderRadius: 5,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderWidth: 1,
    borderColor: THEME.surfaceLightBorder,
  },
  miniCardRank: {
    fontFamily: FONT_FAMILY.display,
    fontWeight: '900',
    lineHeight: 16,
  },
  miniCardRankSm: {
    fontSize: 12,
    lineHeight: 15,
  },
  miniCardRankMd: {
    fontSize: 14,
    lineHeight: 17,
  },
  miniCardRankLg: {
    fontSize: 15.5,
    lineHeight: 19,
  },
  title: {
    fontFamily: FONT_FAMILY.display,
    fontWeight: '700',
    letterSpacing: 0.1,
    textAlign: 'center',
  },
  titleSm: {
    fontSize: 13,
  },
  titleMd: {
    fontSize: 15,
  },
  titleLg: {
    fontSize: 17,
    fontWeight: '800',
  },
  subtitle: {
    fontFamily: FONT_FAMILY.sans,
    fontSize: 12.5,
    fontWeight: '600',
    marginTop: 2,
    textAlign: 'center',
  },
  disabled: {
    opacity: 0.45,
  },
});

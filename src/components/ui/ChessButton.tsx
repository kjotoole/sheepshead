import React from 'react';
import { Pressable, StyleProp, StyleSheet, Text, ViewStyle } from 'react-native';
import { THEME } from '../../theme/colors';
import { FONT_FAMILY } from '../../theme/typography';

export type ChessButtonVariant = 'primary' | 'secondary' | 'coach' | 'danger' | 'gold';
export type ChessButtonSize = 'sm' | 'md' | 'lg';

interface ChessButtonProps {
  title: string;
  subtitle?: string;
  onPress: () => void;
  variant?: ChessButtonVariant;
  size?: ChessButtonSize;
  disabled?: boolean;
  numberOfLines?: number;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

const VARIANT_STYLES: Record<
  ChessButtonVariant,
  { bg: string; hoverBg: string; border: string; lip: string; text: string; sub: string }
> = {
  primary: {
    bg: THEME.actionPrimary,
    hoverBg: THEME.actionPrimaryHover,
    border: THEME.borderLightHairline,
    lip: THEME.actionPrimaryLip,
    text: THEME.textOnAccent,
    sub: THEME.actionPrimarySub,
  },
  secondary: {
    bg: THEME.secondaryBtn,
    hoverBg: THEME.bgCardElevated,
    border: THEME.borderStrong,
    lip: THEME.secondaryBtnLip,
    text: THEME.textPrimary,
    sub: THEME.textSecondary,
  },
  coach: {
    bg: THEME.coachAction,
    hoverBg: THEME.coachActionLip,
    border: THEME.borderLightHairline,
    lip: THEME.coachActionLip,
    text: THEME.textOnAccent,
    sub: THEME.coachActionSub,
  },
  danger: {
    bg: THEME.dangerAction,
    hoverBg: THEME.dangerActionLip,
    border: THEME.borderLightHairline,
    lip: THEME.dangerActionLip,
    text: THEME.textOnAccent,
    sub: THEME.dangerActionSub,
  },
  gold: {
    bg: THEME.goldAction,
    hoverBg: THEME.gold,
    border: THEME.borderLightHairline,
    lip: THEME.goldActionLip,
    text: THEME.textOnGold,
    sub: THEME.textOnGold,
  },
};

export const ChessButton = React.memo(function ChessButton({
  title,
  subtitle,
  onPress,
  variant = 'primary',
  size = 'md',
  disabled = false,
  numberOfLines,
  style,
  accessibilityLabel,
}: ChessButtonProps) {
  const palette = VARIANT_STYLES[variant];
  const lipHeight = size === 'sm' ? 2 : 3;

  return (
    <Pressable
      onPress={disabled ? undefined : onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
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
      <Text
        style={[
          styles.title,
          size === 'sm' ? styles.titleSm : size === 'lg' ? styles.titleLg : styles.titleMd,
          { color: palette.text },
        ]}
        numberOfLines={numberOfLines}
      >
        {title}
      </Text>
      {subtitle ? (
        <Text style={[styles.subtitle, { color: palette.sub }]} numberOfLines={numberOfLines}>
          {subtitle}
        </Text>
      ) : null}
    </Pressable>
  );
});

const styles = StyleSheet.create({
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
  title: {
    fontFamily: FONT_FAMILY.display,
    fontWeight: '700',
    letterSpacing: 0.1,
    textAlign: 'center',
  },
  titleSm: {
    fontSize: 12.5,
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
    fontSize: 12,
    fontWeight: '600',
    marginTop: 2,
    textAlign: 'center',
  },
  disabled: {
    opacity: 0.45,
  },
});

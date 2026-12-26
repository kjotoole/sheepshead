import React from 'react';
import { Pressable, StyleProp, StyleSheet, Text, ViewStyle } from 'react-native';
import { THEME } from '../../theme/colors';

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
  { bg: string; lip: string; text: string; sub: string }
> = {
  primary: {
    bg: THEME.chessGreenDark,
    lip: '#2C4F24',
    text: '#FFFFFF',
    sub: '#EEF8EA',
  },
  secondary: {
    bg: THEME.secondaryBtn,
    lip: THEME.secondaryBtnShadow,
    text: '#FFFFFF',
    sub: THEME.textSecondary,
  },
  coach: {
    bg: '#127A75',
    lip: '#0B5551',
    text: '#FFFFFF',
    sub: '#E6FBF9',
  },
  danger: {
    bg: THEME.crimson,
    lip: THEME.crimsonDark,
    text: '#FFFFFF',
    sub: '#FFF1F2',
  },
  gold: {
    bg: '#E58F2A',
    lip: '#A66316',
    text: '#1F1E1C',
    sub: '#262421',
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
  const lipHeight = size === 'sm' ? 3 : 4;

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
          backgroundColor: palette.bg,
          borderBottomColor: palette.lip,
          borderBottomWidth: pressed && !disabled ? 1 : lipHeight,
        },
        hovered && !disabled && !pressed && styles.hovered,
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
    paddingVertical: 14,
    borderRadius: 12,
  },
  title: {
    fontWeight: '800',
    letterSpacing: 0.2,
    textAlign: 'center',
  },
  titleSm: {
    fontSize: 12,
  },
  titleMd: {
    fontSize: 15,
  },
  titleLg: {
    fontSize: 18,
    fontWeight: '900',
  },
  subtitle: {
    fontSize: 12,
    fontWeight: '700',
    marginTop: 2,
    textAlign: 'center',
  },
  hovered: {
    opacity: 0.94,
  },
  disabled: {
    opacity: 0.45,
  },
});

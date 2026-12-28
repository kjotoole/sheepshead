import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import type { ThemePalette } from '../../theme/colors';
import { useTheme, useThemedStyles } from '../../theme/ThemeContext';

export type RoleBadgeKind = 'picker' | 'partner' | 'suspect';

interface RoleIconProps {
  role: RoleBadgeKind;
  size?: number;
  color?: string;
}

export const RoleIcon = React.memo(function RoleIcon({
  role,
  size = 11,
  color,
}: RoleIconProps) {
  const { theme: THEME } = useTheme();
  const fill =
    color ??
    (role === 'picker' ? THEME.textOnGold : THEME.textOnAccent);

  if (role === 'picker') {
    return (
      <Svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden accessible={false} focusable={false}>
        <Path
          d="M2 12L1.2 4.6L5.1 7.8L8 2.8L10.9 7.8L14.8 4.6L14 12H2Z"
          fill={fill}
        />
        <Path d="M2.2 13.2H13.8V14.6H2.2V13.2Z" fill={fill} />
      </Svg>
    );
  }

  if (role === 'partner') {
    return (
      <Svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden accessible={false} focusable={false}>
        <Circle cx={5.5} cy={4.6} r={2.2} fill={fill} />
        <Circle cx={11} cy={5.4} r={1.8} fill={fill} />
        <Path
          d="M1.6 13.4C1.6 10.6 3.3 8.8 5.5 8.8C7.7 8.8 9.4 10.6 9.4 13.4H1.6Z"
          fill={fill}
        />
        <Path
          d="M10.2 13.4C10.2 11.4 11.1 9.8 12.6 9.3C13.7 9.7 14.6 11.2 14.6 13.4H10.2Z"
          fill={fill}
        />
      </Svg>
    );
  }

  return (
    <Svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden accessible={false} focusable={false}>
      <Path
        d="M5.4 5.5C5.4 3.9 6.6 2.8 8.2 2.8C9.8 2.8 10.9 3.8 10.9 5.2C10.9 6.4 10.1 7.1 9.1 7.7C8.4 8.2 8.1 8.7 8.1 9.7V10.1"
        stroke={fill}
        strokeWidth={2.1}
        strokeLinecap="round"
      />
      <Circle cx={8.1} cy={12.9} r={1.25} fill={fill} />
    </Svg>
  );
});

interface RoleBadgeProps {
  role: RoleBadgeKind;
  label?: string;
  compact?: boolean;
  muted?: boolean;
}

export const RoleBadge = React.memo(function RoleBadge({
  role,
  label,
  compact = false,
  muted = false,
}: RoleBadgeProps) {
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  const palette =
    role === 'picker'
      ? {
          bg: THEME.gold,
          border: THEME.goldDark,
          fg: THEME.textOnGold,
        }
      : role === 'partner'
        ? {
            bg: THEME.actionPrimary,
            border: THEME.accentEmerald,
            fg: THEME.textOnAccent,
          }
        : muted
          ? {
              bg: THEME.neutralTintBg,
              border: THEME.neutralTintBorder,
              fg: THEME.textMuted,
            }
          : {
              bg: THEME.coachSubtle,
              border: THEME.coachBorder,
              fg: THEME.coachTealText,
            };

  const iconSize = compact ? 11 : 12;

  return (
    <View
      style={[
        styles.pill,
        compact && styles.pillCompact,
        {
          backgroundColor: palette.bg,
          borderColor: palette.border,
        },
      ]}
    >
      <RoleIcon role={role} size={iconSize} color={palette.fg} />
      {label ? (
        <Text
          style={[
            styles.label,
            compact && styles.labelCompact,
            { color: palette.fg },
          ]}
          numberOfLines={1}
        >
          {label}
        </Text>
      ) : null}
    </View>
  );
});

const createStyles = (THEME: ThemePalette) => StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3.5,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  pillCompact: {
    paddingHorizontal: 5.5,
    paddingVertical: 1.5,
    gap: 2.5,
    borderRadius: 5,
  },
  label: {
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 0.25,
  },
  labelCompact: {
    fontSize: 10.5,
    letterSpacing: 0.15,
  },
});

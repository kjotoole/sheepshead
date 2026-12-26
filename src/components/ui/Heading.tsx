import React from 'react';
import { Platform, StyleSheet, Text, type TextProps } from 'react-native';
import { FONT_FAMILY } from '../../theme/typography';

export interface HeadingProps extends TextProps {
  level: 1 | 2 | 3 | 4;
  visuallyHidden?: boolean;
}

/**
 * Cross-platform semantic heading component.
 * Renders real `<h1>`–`<h4>` elements on web via `role="heading"` + `aria-level`,
 * and `accessibilityRole="header"` on iOS/Android.
 */
export function Heading({ level, visuallyHidden = false, style, children, ...rest }: HeadingProps) {
  if (visuallyHidden && Platform.OS !== 'web') {
    return null;
  }

  if (Platform.OS === 'web') {
    return (
      <Text
        {...rest}
        role="heading"
        aria-level={level}
        style={visuallyHidden ? styles.visuallyHidden : [styles.headingBase, style]}
      >
        {children}
      </Text>
    );
  }

  return (
    <Text {...rest} accessibilityRole="header" style={[styles.headingBase, style]}>
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  headingBase: {
    fontFamily: FONT_FAMILY.display,
  },
  visuallyHidden: {
    position: 'absolute',
    width: 1,
    height: 1,
    margin: -1,
    padding: 0,
    overflow: 'hidden',
    opacity: 0,
    pointerEvents: 'none',
    ...(Platform.OS === 'web'
      ? ({
          clip: 'rect(0, 0, 0, 0)',
          clipPath: 'inset(50%)',
          whiteSpace: 'nowrap',
        } as Record<string, unknown>)
      : null),
  },
});

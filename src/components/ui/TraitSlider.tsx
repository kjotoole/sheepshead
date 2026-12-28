import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ThemePalette } from '../../theme/colors';
import { useThemedStyles } from '../../theme/ThemeContext';

interface TraitSliderProps {
  label: string;
  lowLabel: string;
  highLabel: string;
  value: number; // 0..100
  onChange: (nextValue: number) => void;
}

const STEPS = [10, 25, 40, 55, 70, 85, 95];

export function TraitSlider({
  label,
  lowLabel,
  highLabel,
  value,
  onChange,
}: TraitSliderProps) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <Text style={styles.label}>{label}</Text>
        <Text style={styles.valueText}>{value}%</Text>
      </View>
      <View style={styles.barRow} role="group" aria-label={label}>
        {STEPS.map((step) => {
          const active = value >= step - 6;
          return (
            <Pressable
              key={step}
              onPress={() => onChange(step)}
              style={styles.segmentTarget}
              accessibilityRole="button"
              aria-pressed={active}
              accessibilityLabel={`${label} ${step} percent`}
            >
              <View style={[styles.segment, active ? styles.segmentActive : styles.segmentInactive]} />
            </Pressable>
          );
        })}
      </View>
      <View style={styles.captionRow}>
        <Text style={styles.caption}>{lowLabel}</Text>
        <Text style={styles.caption}>{highLabel}</Text>
      </View>
    </View>
  );
}

const createStyles = (THEME: ThemePalette) => StyleSheet.create({
  container: {
    marginTop: 10,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  label: {
    color: THEME.textPrimary,
    fontSize: 13,
    fontWeight: '600',
  },
  valueText: {
    color: THEME.goldLight,
    fontSize: 12,
    fontWeight: '700',
  },
  barRow: {
    flexDirection: 'row',
    gap: 5,
  },
  segmentTarget: {
    flex: 1,
    minHeight: 34,
    paddingVertical: 8,
    justifyContent: 'center',
  },
  segment: {
    height: 18,
    borderRadius: 5,
  },
  segmentActive: {
    backgroundColor: THEME.accentEmerald,
  },
  segmentInactive: {
    backgroundColor: THEME.neutralTintBorder,
  },
  captionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  caption: {
    color: THEME.textMuted,
    fontSize: 12,
  },
});

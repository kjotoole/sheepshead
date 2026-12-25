import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { THEME } from '../../theme/colors';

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
  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <Text style={styles.label}>{label}</Text>
        <Text style={styles.valueText}>{value}%</Text>
      </View>
      <View style={styles.barRow}>
        {STEPS.map((step) => {
          const active = value >= step - 6;
          return (
            <Pressable
              key={step}
              onPress={() => onChange(step)}
              hitSlop={{ top: 13, bottom: 13, left: 2, right: 2 }}
              style={[styles.segment, active ? styles.segmentActive : styles.segmentInactive]}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              accessibilityLabel={`${label} ${step} percent`}
            />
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

const styles = StyleSheet.create({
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
  segment: {
    flex: 1,
    height: 18,
    borderRadius: 5,
  },
  segmentActive: {
    backgroundColor: THEME.chessGreen,
  },
  segmentInactive: {
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  captionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  caption: {
    color: THEME.textMuted,
    fontSize: 11,
  },
});

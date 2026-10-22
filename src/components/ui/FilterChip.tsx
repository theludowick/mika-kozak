import React from 'react';
import { Text, StyleSheet } from 'react-native';
import { Touchable } from './Touchable';
import { C, FONT } from '../../constants/theme';

interface FilterChipProps {
  label: string;
  selected: boolean;
  onPress: () => void;
}

export function FilterChip({ label, selected, onPress }: FilterChipProps) {
  return (
    <Touchable
      onPress={onPress}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={label}
      style={[styles.chip, selected && styles.chipSelected]}
    >
      <Text style={[styles.label, selected && styles.labelSelected]}>{label}</Text>
    </Touchable>
  );
}

const styles = StyleSheet.create({
  chip: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    minHeight: 40,
    justifyContent: 'center',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  chipSelected: {
    borderColor: C.primary,
    backgroundColor: C.primary,
  },
  label: {
    color: C.text,
    fontSize: 12.5,
    fontFamily: FONT.semiBold,
  },
  labelSelected: {
    color: C.bg,
    fontFamily: FONT.bold,
  },
});

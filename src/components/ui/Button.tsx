import React from 'react';
import {
  Text,
  ActivityIndicator,
  StyleSheet,
  type PressableProps,
} from 'react-native';
import { Touchable, type FeedbackMode } from './Touchable';
import { C, FONT } from '../../constants/theme';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';

interface ButtonProps extends PressableProps {
  label: string;
  variant?: Variant;
  loading?: boolean;
  feedback?: FeedbackMode;
}

export function Button({ label, variant = 'primary', loading, disabled, style, ...rest }: ButtonProps) {
  const isDisabled = disabled || loading;

  return (
    <Touchable
      accessibilityRole="button"
      accessibilityLabel={label}
      {...rest}
      disabled={isDisabled}
      style={[styles.base, styles[variant], isDisabled && styles.disabled, style as object]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={variant === 'primary' ? C.bg : C.text} />
      ) : (
        <Text style={[styles.text, styles[`${variant}Text`]]}>{label}</Text>
      )}
    </Touchable>
  );
}

const styles = StyleSheet.create({
  base: {
    paddingVertical: 14,
    paddingHorizontal: 24,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 50,
  },
  primary: {
    backgroundColor: C.primary,
  },
  secondary: {
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.borderBright,
  },
  ghost: {
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: C.borderBright,
  },
  danger: {
    backgroundColor: C.errorMuted,
    borderWidth: 1,
    borderColor: C.error,
  },
  disabled: { opacity: 0.35 },
  text: {
    fontSize: 14.5,
    fontFamily: FONT.bold,
    letterSpacing: 0.2,
  },
  primaryText:   { color: C.bg, fontFamily: FONT.extraBold },
  secondaryText: { color: C.textSub },
  ghostText:     { color: C.textSub },
  dangerText:    { color: C.error },
});

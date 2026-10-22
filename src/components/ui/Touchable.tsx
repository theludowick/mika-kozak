import React from 'react';
import {
  Pressable, Platform, StyleSheet,
  type PressableProps, type StyleProp, type ViewStyle,
} from 'react-native';
import { C } from '../../constants/theme';

type InteractiveState = { pressed: boolean; hovered: boolean };

/**
 * 'lift' (default): soft hover-lift + shadow, press scale-down. For compact,
 *   self-contained controls — buttons, chips, grid tiles — where scaling the
 *   whole element reads as "this is a pressable object."
 * 'tint': background tints to a soft grey on hover/press, no transform. For
 *   rows inside popovers/popup menus/modals (matches the 3-dot menu list) and
 *   for wide/tall rows where a scale transform would look like the layout
 *   jumping rather than a button reacting.
 * 'outline': a thin primary-green border appears on hover/press, no
 *   transform. For settings/checklist toggle rows.
 * false: no visual feedback (structural/backdrop wrappers).
 */
export type FeedbackMode = boolean | 'lift' | 'tint' | 'outline';

interface TouchableProps extends Omit<PressableProps, 'style'> {
  style?: StyleProp<ViewStyle> | ((state: InteractiveState) => StyleProp<ViewStyle>);
  feedback?: FeedbackMode;
  /** Accepted for drop-in compatibility with old TouchableOpacity call sites; unused. */
  activeOpacity?: number;
}

// Shared press/hover feedback so every tappable surface (buttons, menu items,
// SOP/menu rows, chips, nav tabs) reacts the same way. Hover only fires on
// web (react-native-web reports `hovered`; native ignores it).
export const Touchable = React.forwardRef<React.ElementRef<typeof Pressable>, TouchableProps>(
  function Touchable({ style, feedback = 'lift', disabled, activeOpacity: _activeOpacity, ...rest }, ref) {
    const mode = feedback === true ? 'lift' : feedback;
    return (
      <Pressable
        ref={ref}
        disabled={disabled}
        style={(state) => {
          const s = state as InteractiveState;
          const hovered = !!mode && Platform.OS === 'web' && s.hovered && !disabled && !s.pressed;
          const pressed = !!mode && s.pressed && !disabled;
          return [
            !!mode && Platform.OS === 'web' && !disabled && styles.webBase,
            typeof style === 'function' ? style(s) : style,
            mode === 'lift' && hovered && styles.lift,
            mode === 'lift' && pressed && styles.press,
            mode === 'tint' && (hovered || pressed) && styles.tint,
            mode === 'outline' && (hovered || pressed) && styles.outline,
          ];
        }}
        {...rest}
      />
    );
  },
);

const styles = StyleSheet.create({
  webBase: {
    cursor: 'pointer',
    transitionProperty: 'transform, box-shadow, opacity, background-color, border-color',
    transitionDuration: '120ms',
    transitionTimingFunction: 'ease-out',
  },
  lift: {
    transform: [{ translateY: -1 }, { scale: 1.015 }],
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
  },
  press: {
    transform: [{ scale: 0.97 }],
    opacity: 0.85,
  },
  tint: {
    backgroundColor: C.bg,
  },
  outline: {
    borderWidth: 1.5,
    borderColor: C.primary,
  },
});

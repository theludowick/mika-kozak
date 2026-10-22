import React from 'react';
import { View, Text, StyleSheet, Platform, useWindowDimensions } from 'react-native';
import type { Tabs } from 'expo-router';
import { Touchable } from './Touchable';
import { C, FONT } from '../../constants/theme';

export const SIDEBAR_WIDTH = 212;
export const SIDEBAR_BREAKPOINT = 900;

export function useHasSidebar(): boolean {
  const { width } = useWindowDimensions();
  return Platform.OS === 'web' && width >= SIDEBAR_BREAKPOINT;
}

// Width actually available to a tab screen — the window minus the sidebar
// when it's showing. Use this (not useWindowDimensions) for grid math.
export function useContentWidth(): number {
  const { width } = useWindowDimensions();
  return Platform.OS === 'web' && width >= SIDEBAR_BREAKPOINT ? width - SIDEBAR_WIDTH : width;
}

type TabBarProps = Parameters<NonNullable<React.ComponentProps<typeof Tabs>['tabBar']>>[0];

// Left sidebar navigation for wide web (tabBarPosition: 'left'). Phones and
// narrow windows keep the standard bottom tab bar.
export function SideTabBar({ state, descriptors, navigation }: TabBarProps) {
  return (
    <View style={styles.bar} accessibilityRole="tablist">
      <Text style={styles.brand}>Mika</Text>
      {state.routes.map((route, index) => {
        const options = descriptors[route.key]?.options;
        if (!options) return null;
        const focused = state.index === index;
        const label =
          typeof options.tabBarLabel === 'string'
            ? options.tabBarLabel
            : (options.title ?? route.name);
        const color = focused ? C.bg : C.textMuted;

        const onPress = () => {
          const event = navigation.emit({
            type: 'tabPress',
            target: route.key,
            canPreventDefault: true,
          });
          if (!focused && !event.defaultPrevented) navigation.navigate(route.name, route.params);
        };

        return (
          <Touchable
            key={route.key}
            feedback={focused ? false : 'tint'}
            style={[styles.item, focused && styles.itemActive]}
            onPress={onPress}
            accessibilityRole="tab"
            accessibilityState={{ selected: focused }}
            accessibilityLabel={label}
          >
            {options.tabBarIcon?.({ focused, color, size: 20 })}
            <Text style={[styles.label, focused && styles.labelActive]}>{label}</Text>
          </Touchable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    width: SIDEBAR_WIDTH,
    backgroundColor: C.surface,
    borderRightWidth: 1,
    borderRightColor: C.border,
    paddingVertical: 22,
    paddingHorizontal: 16,
    gap: 6,
  },
  brand: {
    fontFamily: FONT.extraBold,
    fontSize: 22,
    color: C.text,
    letterSpacing: -0.4,
    paddingHorizontal: 10,
    paddingBottom: 18,
  },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 10,
    paddingVertical: 11,
    paddingHorizontal: 12,
  },
  itemActive: { backgroundColor: C.primary },
  label: { fontFamily: FONT.semiBold, fontSize: 14, color: C.textMuted },
  labelActive: { fontFamily: FONT.extraBold, color: C.bg },
});

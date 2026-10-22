import React, { useRef } from 'react';
import { View, Text, StyleSheet, Modal, Pressable, useWindowDimensions } from 'react-native';
import { Touchable } from './Touchable';
import { renderSvgIcon, type IconSpec } from './Icon';
import { C, FONT } from '../../constants/theme';

// Shared "3-dot" list-actions popover: search-bar trigger + anchored menu.
// Used by SOP list and Menu list screens so both follow the same design
// (Add / Filter / Change View / Settings). Web renders real inline SVG icons
// from the asset paths below; native falls back to text glyphs.

export interface MenuAnchor {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type ActionIconName = 'threeDot' | 'add' | 'filter' | 'gridView' | 'lineView' | 'setting';

const ICON_PATHS: Record<ActionIconName, IconSpec> = {
  threeDot: {
    viewBox: '0 -192 512 512',
    d: [
      'm320 64c0 35.347656-28.652344 64-64 64s-64-28.652344-64-64 28.652344-64 64-64 64 28.652344 64 64zm0 0',
      'm128 64c0 35.347656-28.652344 64-64 64s-64-28.652344-64-64 28.652344-64 64-64 64 28.652344 64 64zm0 0',
      'm512 64c0 35.347656-28.652344 64-64 64s-64-28.652344-64-64 28.652344-64 64-64 64 28.652344 64 64zm0 0',
    ],
  },
  add: {
    viewBox: '0 0 152 152',
    d: [
      'm117 0h-82a35.1 35.1 0 0 0 -35 35v82a35.1 35.1 0 0 0 35 35h82a35.1 35.1 0 0 0 35-35v-82a35.1 35.1 0 0 0 -35-35zm-9.79 82.55h-23.07a1.34 1.34 0 0 0 -1.35 1.35v23.1a6.79 6.79 0 0 1 -13.58 0v-23.1a1.34 1.34 0 0 0 -1.35-1.35h-23.07a6.79 6.79 0 1 1 0-13.58h23.07a1.34 1.34 0 0 0 1.35-1.35v-23.07a6.79 6.79 0 0 1 13.58 0v23.07a1.34 1.34 0 0 0 1.35 1.38h23.07a6.79 6.79 0 0 1 0 13.58z',
    ],
  },
  filter: {
    viewBox: '0 0 64 64',
    d: [
      'm53.39 8h-42.78a5.61 5.61 0 0 0 -4.15 9.38l18.54 20.39v19.23a2 2 0 0 0 1.13 1.8 1.94 1.94 0 0 0 .87.2 2 2 0 0 0 1.25-.44l3.75-3 6.25-5a2 2 0 0 0 .75-1.56v-11.23l18.54-20.39a5.61 5.61 0 0 0 -4.15-9.38z',
    ],
  },
  gridView: {
    viewBox: '0 0 24 24',
    d: [
      'M4 1h4a3 3 0 0 1 3 3v4a3 3 0 0 1 -3 3h-4a3 3 0 0 1 -3-3v-4a3 3 0 0 1 3-3z',
      'M16 1h4a3 3 0 0 1 3 3v4a3 3 0 0 1 -3 3h-4a3 3 0 0 1 -3-3v-4a3 3 0 0 1 3-3z',
      'M4 13h4a3 3 0 0 1 3 3v4a3 3 0 0 1 -3 3h-4a3 3 0 0 1 -3-3v-4a3 3 0 0 1 3-3z',
      'M16 13h4a3 3 0 0 1 3 3v4a3 3 0 0 1 -3 3h-4a3 3 0 0 1 -3-3v-4a3 3 0 0 1 3-3z',
    ],
  },
  lineView: {
    viewBox: '0 0 16 16',
    d: [
      'm13.5.5h-11a2 2 0 0 0 0 4h11a2 2 0 0 0 0-4z',
      'm13.5 6h-11a2 2 0 0 0 0 4h11a2 2 0 0 0 0-4z',
      'm13.5 11.5h-11a2 2 0 0 0 0 4h11a2 2 0 0 0 0-4z',
    ],
  },
  setting: {
    viewBox: '0 0 32 32',
    d: [
      'm29.21 11.84a3.92 3.92 0 0 1 -3.09-5.3 1.84 1.84 0 0 0 -.55-2.07 14.75 14.75 0 0 0 -4.4-2.55 1.85 1.85 0 0 0 -2.09.58 3.91 3.91 0 0 1 -6.16 0 1.85 1.85 0 0 0 -2.09-.58 14.82 14.82 0 0 0 -4.1 2.3 1.86 1.86 0 0 0 -.58 2.13 3.9 3.9 0 0 1 -3.25 5.36 1.85 1.85 0 0 0 -1.62 1.49 14.14 14.14 0 0 0 -.28 2.8 14.32 14.32 0 0 0 .19 2.35 1.85 1.85 0 0 0 1.63 1.55 3.9 3.9 0 0 1 3.18 5.51 1.82 1.82 0 0 0 .51 2.18 14.86 14.86 0 0 0 4.36 2.51 2 2 0 0 0 .63.11 1.84 1.84 0 0 0 1.5-.78 3.87 3.87 0 0 1 3.2-1.68 3.92 3.92 0 0 1 3.14 1.58 1.84 1.84 0 0 0 2.16.61 15 15 0 0 0 4-2.39 1.85 1.85 0 0 0 .54-2.11 3.9 3.9 0 0 1 3.13-5.39 1.85 1.85 0 0 0 1.57-1.52 14.5 14.5 0 0 0 .26-2.53 14.35 14.35 0 0 0 -.25-2.67 1.83 1.83 0 0 0 -1.54-1.49zm-8.21 4.16a5 5 0 1 1 -5-5 5 5 0 0 1 5 5z',
    ],
  },
};

export function ActionIcon({
  name,
  size,
  color,
}: {
  name: ActionIconName;
  size: number;
  color: string;
}) {
  const svg = renderSvgIcon(ICON_PATHS[name], size, color);
  if (svg) return <>{svg}</>;
  const glyph =
    name === 'threeDot'
      ? '⋯'
      : name === 'add'
        ? '+'
        : name === 'filter'
          ? '▽'
          : name === 'gridView'
            ? '▦'
            : name === 'lineView'
              ? '☰'
              : '⚙';
  return <Text style={{ fontSize: size, color, fontWeight: '700' as const }}>{glyph}</Text>;
}

export function MenuTriggerButton({
  onOpen,
  style,
}: {
  onOpen: (anchor: MenuAnchor) => void;
  style?: object;
}) {
  const btnRef = useRef<React.ElementRef<typeof Touchable>>(null);
  return (
    <Touchable
      ref={btnRef}
      style={style}
      onPress={() => {
        btnRef.current?.measureInWindow((x, y, width, height) => onOpen({ x, y, width, height }));
      }}
      accessibilityRole="button"
      accessibilityLabel="More actions"
    >
      <ActionIcon name="threeDot" size={16} color={C.textSub} />
    </Touchable>
  );
}

export interface ListMenuItemConfig {
  key: string;
  icon: ActionIconName;
  label: string;
  onPress: () => void;
  active?: boolean;
}

const MENU_WIDTH = 180;

export function ListActionsMenu({
  anchor,
  onClose,
  items,
}: {
  anchor: MenuAnchor | null;
  onClose: () => void;
  items: ListMenuItemConfig[];
}) {
  const { width: screenW } = useWindowDimensions();
  if (!anchor) return null;

  const MARGIN = 8;
  const left = Math.max(
    MARGIN,
    Math.min(anchor.x + anchor.width - MENU_WIDTH, screenW - MENU_WIDTH - MARGIN),
  );
  const top = anchor.y + anchor.height + 4;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.popoverRoot}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[styles.menuPopover, { top, left, width: MENU_WIDTH }]}>
          {items.map((item) => (
            <Touchable
              key={item.key}
              feedback={false}
              style={({ pressed, hovered }: { pressed: boolean; hovered: boolean }) => [
                styles.menuItem,
                (hovered || pressed) && styles.menuItemHover,
              ]}
              onPress={item.onPress}
            >
              <ActionIcon name={item.icon} size={15} color={item.active ? C.primary : C.textSub} />
              <Text style={[styles.menuItemText, item.active && styles.menuItemTextActive]}>
                {item.label}
              </Text>
            </Touchable>
          ))}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  popoverRoot: { flex: 1 },
  menuPopover: {
    position: 'absolute',
    backgroundColor: C.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.border,
    paddingVertical: 4,
    shadowColor: '#000',
    shadowOpacity: 0.16,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 10,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  menuItemHover: { backgroundColor: C.bg },
  menuItemText: { fontSize: 13.5, color: C.text, fontFamily: FONT.medium },
  menuItemTextActive: { color: C.primary, fontFamily: FONT.bold },
});

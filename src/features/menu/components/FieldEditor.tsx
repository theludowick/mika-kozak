import React, { useState, useRef } from 'react';
import { View, Text, StyleSheet, Modal, Dimensions } from 'react-native';
import { Touchable } from '../../../components/ui/Touchable';
import type { LocationCode, MenuItemFields, MenuItemOverrides } from '../../../types/menu';
import { useCompanyLocations } from '../../company/useCompanyLocations';
import { LocationMultiSelect } from './LocationMultiSelect';
import { BlockFieldEditor } from './BlockFieldEditor';
import { showAppAlert } from '../../../components/ui/AppAlert';
import { blocksToPlainText } from '../../../utils/blocksToText';
import type { BnBlock } from '../../../types/sop';
import { C, FONT } from '../../../constants/theme';

interface OverrideGroup {
  locations: LocationCode[];
  value: BnBlock[];
}

function buildGroups(overrides: MenuItemOverrides, field: keyof MenuItemFields): OverrideGroup[] {
  const groups: { key: string; value: BnBlock[]; locations: LocationCode[] }[] = [];
  for (const loc of Object.keys(overrides)) {
    const val = overrides[loc]?.[field];
    if (val === undefined || val.length === 0) continue;
    const key = JSON.stringify(val);
    const existing = groups.find((g) => g.key === key);
    if (existing) existing.locations.push(loc);
    else groups.push({ key, value: val, locations: [loc] });
  }
  return groups.map(({ value, locations }) => ({ value, locations }));
}

function applyOverride(
  overrides: MenuItemOverrides,
  field: keyof MenuItemFields,
  newLocs: LocationCode[],
  value: BnBlock[],
  oldLocs: LocationCode[],
): MenuItemOverrides {
  const result: MenuItemOverrides = {};
  for (const loc of new Set([...Object.keys(overrides), ...newLocs])) {
    const existing = { ...(overrides[loc] ?? {}) };
    if (oldLocs.includes(loc)) delete existing[field];
    if (newLocs.includes(loc) && value.length > 0) existing[field] = value;
    if (Object.keys(existing).length > 0) result[loc] = existing;
  }
  return result;
}

function removeOverride(
  overrides: MenuItemOverrides,
  field: keyof MenuItemFields,
  locsToRemove: LocationCode[],
): MenuItemOverrides {
  const result: MenuItemOverrides = {};
  for (const loc of Object.keys(overrides)) {
    const existing = { ...(overrides[loc] ?? {}) };
    if (locsToRemove.includes(loc)) delete existing[field];
    if (Object.keys(existing).length > 0) result[loc] = existing;
  }
  return result;
}

interface FieldEditorProps {
  label: string;
  field: keyof MenuItemFields;
  baseValue: BnBlock[];
  onChangeBase: (v: BnBlock[]) => void;
  overrides: MenuItemOverrides;
  onChangeOverrides: (o: MenuItemOverrides) => void;
  selectedLocation?: LocationCode;
}

interface InlineOverrideForm {
  locations: LocationCode[];
  value: BnBlock[];
  oldLocs: LocationCode[];
}

export function FieldEditor({
  label,
  field,
  baseValue,
  onChangeBase,
  overrides,
  onChangeOverrides,
  selectedLocation,
}: FieldEditorProps) {
  const { codes: companyLocationCodes, nameOf } = useCompanyLocations();
  const groups = buildGroups(overrides, field);
  const [form, setForm] = useState<InlineOverrideForm | null>(null);
  const [formSession, setFormSession] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; right: number }>({ top: 0, right: 0 });
  const menuBtnRef = useRef<View>(null);

  const openMenu = () => {
    menuBtnRef.current?.measure((_x, _y, width, height, pageX, pageY) => {
      setMenuPos({
        top: pageY + height + 4,
        right: Dimensions.get('window').width - pageX - width,
      });
      setMenuOpen(true);
    });
  };

  // Opening add/edit while a dirty form is already up would otherwise
  // silently discard whatever the admin was mid-typing — confirm first.
  const openReplacingForm = (next: () => void) => {
    const dirty =
      form !== null && (blocksToPlainText(form.value).trim() !== '' || form.locations.length > 0);
    if (!dirty) {
      next();
      return;
    }
    showAppAlert('Discard changes?', 'You have an unsaved override. Discard it?', [
      { text: 'Discard', style: 'destructive', onPress: next },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const openAdd = () => {
    setMenuOpen(false);
    openReplacingForm(() => {
      setFormSession((n) => n + 1);
      setForm({ locations: [], value: [], oldLocs: [] });
    });
  };
  const openEdit = (g: OverrideGroup) =>
    openReplacingForm(() => {
      setFormSession((n) => n + 1);
      setForm({ locations: [...g.locations], value: g.value, oldLocs: [...g.locations] });
    });

  const saveForm = () => {
    if (!form) return;
    onChangeOverrides(applyOverride(overrides, field, form.locations, form.value, form.oldLocs));
    setForm(null);
  };

  const deleteGroup = (g: OverrideGroup) => {
    onChangeOverrides(removeOverride(overrides, field, g.locations));
  };

  // Locations that already have an override for this field
  const locationsWithOverride = companyLocationCodes.filter(
    (loc) => overrides[loc]?.[field] !== undefined,
  );
  // When adding: all overridden locs are disabled
  // When editing a group: only locs from OTHER groups are disabled
  const disabledForForm: LocationCode[] =
    form && form.oldLocs.length > 0
      ? locationsWithOverride.filter((l) => !form.oldLocs.includes(l))
      : locationsWithOverride;

  // Visual clue: does the current selected location have an override?
  const selectedLocationHasOverride =
    selectedLocation !== undefined && overrides[selectedLocation]?.[field] !== undefined;

  return (
    <View style={styles.root}>
      <View style={styles.labelRow}>
        <Text style={styles.label}>{label}</Text>
        <View ref={menuBtnRef} collapsable={false}>
          <Touchable
            style={styles.menuBtn}
            onPress={openMenu}
            accessibilityLabel={`More options for ${label}`}
          >
            <Text style={styles.menuBtnIcon}>⋮</Text>
          </Touchable>
        </View>
      </View>

      <Modal
        visible={menuOpen}
        transparent
        animationType="none"
        onRequestClose={() => setMenuOpen(false)}
      >
        <Touchable style={styles.menuBackdrop} feedback={false} onPress={() => setMenuOpen(false)}>
          <View style={[styles.menu, { top: menuPos.top, right: menuPos.right }]}>
            <Touchable feedback="tint" style={styles.menuItem} onPress={openAdd}>
              <Text style={styles.menuItemText}>Add location override</Text>
            </Touchable>
          </View>
        </Touchable>
      </Modal>

      {selectedLocationHasOverride && selectedLocation && (
        <View style={styles.overrideNotice}>
          <Text style={styles.overrideNoticeText}>
            ⚑ {nameOf(selectedLocation)} has a custom override — editing the base text below
            won’t affect what that location displays
          </Text>
        </View>
      )}

      {/* Base value */}
      <BlockFieldEditor
        initialValue={baseValue}
        onChange={onChangeBase}
        placeholder={`Base ${label.toLowerCase()}…`}
      />

      {/* Existing override groups */}
      {groups.map((g, i) => (
        <View key={i} style={styles.group}>
          <View style={styles.groupHeader}>
            <View style={styles.groupLocs}>
              {g.locations.map((l) => (
                <View key={l} style={styles.locBadge}>
                  <Text style={styles.locBadgeText}>{nameOf(l)}</Text>
                </View>
              ))}
            </View>
            <View style={styles.groupActions}>
              <Touchable onPress={() => openEdit(g)} style={styles.actionBtn}>
                <Text style={styles.actionBtnText}>Edit</Text>
              </Touchable>
              <Touchable
                onPress={() => deleteGroup(g)}
                style={[styles.actionBtn, styles.actionBtnDanger]}
              >
                <Text style={styles.actionBtnText}>✕</Text>
              </Touchable>
            </View>
          </View>
          <Text style={styles.groupValue} numberOfLines={2}>
            {blocksToPlainText(g.value)}
          </Text>
        </View>
      ))}

      {/* Inline override form */}
      {form && (
        <View style={styles.form}>
          <LocationMultiSelect
            label="Apply to locations"
            selected={form.locations}
            onChange={(locs) => setForm((f) => (f ? { ...f, locations: locs } : f))}
            disabledLocations={disabledForForm}
          />
          <View style={{ marginTop: 10 }}>
            <BlockFieldEditor
              key={formSession}
              initialValue={form.value}
              onChange={(v) => setForm((f) => (f ? { ...f, value: v } : f))}
              placeholder={`Override ${label.toLowerCase()} for selected locations…`}
            />
          </View>
          <View style={styles.formActions}>
            <Touchable style={styles.saveBtn} onPress={saveForm}>
              <Text style={styles.saveBtnText}>Save Override</Text>
            </Touchable>
            <Touchable style={styles.cancelBtn} onPress={() => setForm(null)}>
              <Text style={styles.cancelBtnText}>Cancel</Text>
            </Touchable>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { marginBottom: 24 },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  label: {
    fontSize: 10,
    letterSpacing: 2,
    textTransform: 'uppercase',
    color: C.textMuted,
    fontFamily: FONT.semiBold,
  },
  menuBtn: { paddingHorizontal: 8, paddingVertical: 2 },
  menuBtnIcon: { fontSize: 18, color: C.textMuted, lineHeight: 18 },
  menuBackdrop: { flex: 1 },
  menu: {
    position: 'absolute',
    width: 190,
    backgroundColor: C.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.borderBright,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
    overflow: 'hidden',
  },
  menuItem: { paddingHorizontal: 14, paddingVertical: 12 },
  menuItemText: { fontSize: 14, color: C.text, fontFamily: FONT.regular },

  overrideNotice: {
    marginBottom: 8,
    padding: 8,
    borderRadius: 8,
    backgroundColor: C.goldMuted,
    borderWidth: 1,
    borderColor: C.gold,
  },
  overrideNoticeText: { fontSize: 11, color: C.goldText, fontFamily: FONT.medium, lineHeight: 16 },

  group: {
    marginTop: 8,
    borderWidth: 1,
    borderColor: C.borderBright,
    borderRadius: 10,
    padding: 10,
    backgroundColor: C.primaryMuted,
  },
  groupHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  groupLocs: { flexDirection: 'row', gap: 4, flexWrap: 'wrap', flex: 1, marginRight: 8 },
  locBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: C.primary,
  },
  locBadgeText: { fontSize: 10, fontFamily: FONT.bold, color: '#fff', letterSpacing: 0.3 },

  groupActions: { flexDirection: 'row', gap: 6 },
  actionBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: C.surfaceHigh,
  },
  actionBtnDanger: { backgroundColor: C.errorMuted },
  actionBtnText: { fontSize: 11, color: C.text, fontFamily: FONT.medium },
  groupValue: { fontSize: 13, color: C.textSub, fontFamily: FONT.regular, lineHeight: 19 },

  form: {
    marginTop: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: C.borderBright,
    borderRadius: 12,
    backgroundColor: C.surface,
  },
  formActions: { flexDirection: 'row', gap: 8, marginTop: 10 },
  saveBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: C.primary,
    alignItems: 'center',
  },
  saveBtnText: { color: '#fff', fontSize: 13, fontFamily: FONT.semiBold },
  cancelBtn: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
  },
  cancelBtnText: { color: C.textSub, fontSize: 13, fontFamily: FONT.medium },
});

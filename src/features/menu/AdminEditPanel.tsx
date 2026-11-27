import React, { useState, useRef, useCallback, useMemo, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  ScrollView,
  FlatList,
  StyleSheet,
  Platform,
  ActivityIndicator,
} from 'react-native';
import { Touchable } from '../../components/ui/Touchable';
import * as ImagePicker from 'expo-image-picker';
import { Stack, useNavigation } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import type {
  MenuItem,
  MenuItemFields,
  MenuItemOverrides,
  MenuItemPhoto,
  LocationCode,
} from '../../types/menu';
import { useCompanyLocations } from '../company/useCompanyLocations';
import { useAuth } from '../auth/AuthContext';
import { refreshTrainingContent } from '../../services/trainingContentService';
import type { BnBlock } from '../../types/sop';
import { PhotoCarousel } from './components/PhotoCarousel';
import { FieldEditor } from './components/FieldEditor';
import { LocationMultiSelect } from './components/LocationMultiSelect';
import {
  uploadMenuPhoto,
  deleteMenuPhoto,
  updatePhotoMeta,
  reorderPhotos,
} from '../../services/photoService';
import { ImageWithFallback } from '../../components/ui/ImageWithFallback';
import { resizeImageUrl } from '../../utils/imageUtils';
import { updateMenuItem } from '../../services/menuService';
import { useCategories } from '../../services/categoryService';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { QuizQuestionsPanel } from '../quiz/admin/QuizQuestionsPanel';
import { showAppAlert } from '../../components/ui/AppAlert';
import { EditHistoryModal } from '../../components/ui/EditHistoryModal';
import { useEditLock } from '../../services/editLockService';
import { C, FONT } from '../../constants/theme';

interface AdminEditPanelProps {
  item: MenuItem;
  selectedLocation: LocationCode;
  allItems: MenuItem[];
  onSave: () => void;
  onCancel: () => void;
}

// ── Inline dropdown picker ────────────────────────────────────────────────────

function InlinePicker({
  label,
  value,
  options,
  placeholder,
  onChange,
  allowCustom = false,
}: {
  label: string;
  value: string;
  options: string[];
  placeholder: string;
  onChange: (v: string) => void;
  allowCustom?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [customVal, setCustomVal] = useState('');

  return (
    <View>
      <Text style={pickerStyles.label}>{label}</Text>
      <Touchable
        style={pickerStyles.trigger}
        onPress={() => setOpen((v) => !v)}
        accessibilityRole="button"
      >
        <Text
          style={value ? pickerStyles.triggerValue : pickerStyles.triggerPlaceholder}
          numberOfLines={1}
        >
          {value || placeholder}
        </Text>
        <Text style={pickerStyles.arrow}>{open ? '▲' : '▼'}</Text>
      </Touchable>
      {open && (
        <View style={pickerStyles.dropdown}>
          <ScrollView style={{ maxHeight: 200 }} nestedScrollEnabled>
            {options.length === 0 && !allowCustom && (
              <Text style={pickerStyles.emptyOption}>No options available</Text>
            )}
            {value !== '' && (
              <Touchable
                style={pickerStyles.option}
                onPress={() => {
                  onChange('');
                  setOpen(false);
                }}
              >
                <Text
                  style={[pickerStyles.optionText, { color: C.textMuted, fontStyle: 'italic' }]}
                >
                  None
                </Text>
              </Touchable>
            )}
            {options.map((opt) => (
              <Touchable
                key={opt}
                style={[pickerStyles.option, opt === value && pickerStyles.optionActive]}
                onPress={() => {
                  onChange(opt);
                  setOpen(false);
                }}
              >
                <Text
                  style={[pickerStyles.optionText, opt === value && pickerStyles.optionTextActive]}
                >
                  {opt}
                </Text>
                {opt === value && <Text style={pickerStyles.optionCheck}>✓</Text>}
              </Touchable>
            ))}
            {allowCustom && (
              <View style={pickerStyles.customRow}>
                <TextInput
                  style={pickerStyles.customInput}
                  value={customVal}
                  onChangeText={setCustomVal}
                  placeholder="New sub-category…"
                  placeholderTextColor={C.textMuted}
                  returnKeyType="done"
                  onSubmitEditing={() => {
                    if (customVal.trim()) {
                      onChange(customVal.trim());
                      setCustomVal('');
                      setOpen(false);
                    }
                  }}
                />
                <Touchable
                  style={[pickerStyles.customAddBtn, !customVal.trim() && { opacity: 0.4 }]}
                  disabled={!customVal.trim()}
                  onPress={() => {
                    onChange(customVal.trim());
                    setCustomVal('');
                    setOpen(false);
                  }}
                >
                  <Text style={pickerStyles.customAddBtnText}>Add</Text>
                </Touchable>
              </View>
            )}
          </ScrollView>
        </View>
      )}
    </View>
  );
}

// ── Photo reorder strip ───────────────────────────────────────────────────────

const REORDER_THUMB = 68;

function PhotoReorderStrip({
  photos,
  onReorder,
  saving,
}: {
  photos: MenuItemPhoto[];
  onReorder: (ids: string[]) => Promise<void>;
  saving: boolean;
}) {
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [localPhotos, setLocalPhotos] = useState(photos);

  const photoKey = photos.map((p) => p.id).join(',');
  useEffect(() => {
    setLocalPhotos(photos);
    setSelectedIdx(null);
  }, [photoKey]);

  const handleTap = (idx: number) => {
    if (saving) return;
    if (selectedIdx === null) {
      setSelectedIdx(idx);
      return;
    }
    if (selectedIdx === idx) {
      setSelectedIdx(null);
      return;
    }
    const next = [...localPhotos];
    const tmp = next[selectedIdx]!;
    next[selectedIdx] = next[idx]!;
    next[idx] = tmp;
    setLocalPhotos(next);
    setSelectedIdx(null);
    void onReorder(next.map((p) => p.id));
  };

  return (
    <View style={stripStyles.wrap}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={stripStyles.track}
      >
        {localPhotos.map((photo, i) => {
          const isSelected = selectedIdx === i;
          return (
            <Touchable
              key={photo.id}
              style={[stripStyles.thumb, isSelected && stripStyles.thumbSelected]}
              onPress={() => handleTap(i)}
              activeOpacity={0.75}
            >
              <ImageWithFallback
                uri={resizeImageUrl(photo.imageUrl, 'w200') ?? photo.imageUrl ?? ''}
                aspectRatio={1}
                contentFit="cover"
                accessibilityLabel={`Photo ${i + 1}`}
              />
              <View style={[stripStyles.badge, isSelected && stripStyles.badgeSelected]}>
                <Text style={[stripStyles.badgeText, isSelected && stripStyles.badgeTextSelected]}>
                  {i + 1}
                </Text>
              </View>
            </Touchable>
          );
        })}
      </ScrollView>
      <View style={stripStyles.footer}>
        <Text style={stripStyles.hint}>
          {selectedIdx !== null
            ? 'Now tap another photo to swap'
            : 'Tap a photo, then tap another to swap'}
        </Text>
        {saving && <ActivityIndicator size="small" color={C.primary} style={{ marginLeft: 8 }} />}
      </View>
    </View>
  );
}

const stripStyles = StyleSheet.create({
  wrap: { marginTop: 10 },
  track: { flexDirection: 'row', gap: 8, paddingVertical: 2 },
  thumb: {
    width: REORDER_THUMB,
    height: REORDER_THUMB,
    borderRadius: 10,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  thumbSelected: { borderColor: C.primary },
  badge: {
    position: 'absolute',
    top: 4,
    left: 4,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeSelected: { backgroundColor: C.primary },
  badgeText: { fontSize: 10, color: '#fff', fontFamily: FONT.semiBold },
  badgeTextSelected: { color: '#fff' },
  footer: { flexDirection: 'row', alignItems: 'center', marginTop: 6 },
  hint: { fontSize: 11, color: C.textMuted, fontFamily: FONT.regular, fontStyle: 'italic' },
});

// ── Inline dropdown picker ────────────────────────────────────────────────────

const pickerStyles = StyleSheet.create({
  label: {
    fontSize: 10,
    letterSpacing: 2,
    textTransform: 'uppercase',
    color: C.textMuted,
    fontFamily: FONT.semiBold,
    marginBottom: 8,
  },
  trigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  triggerValue: { fontSize: 14, color: C.text, fontFamily: FONT.regular, flex: 1 },
  triggerPlaceholder: { fontSize: 14, color: C.textMuted, fontFamily: FONT.regular, flex: 1 },
  arrow: { fontSize: 10, color: C.textMuted, marginLeft: 8 },
  dropdown: {
    borderWidth: 1,
    borderColor: C.borderBright,
    borderRadius: 10,
    backgroundColor: C.surface,
    marginTop: 4,
    overflow: 'hidden',
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  optionActive: { backgroundColor: C.primaryMuted },
  optionText: { fontSize: 14, color: C.text, fontFamily: FONT.regular },
  optionTextActive: { color: C.primary, fontFamily: FONT.semiBold },
  optionCheck: { fontSize: 13, color: C.primary, fontFamily: FONT.bold },
  emptyOption: {
    padding: 14,
    fontSize: 13,
    color: C.textMuted,
    fontFamily: FONT.regular,
    fontStyle: 'italic',
  },
  customRow: {
    flexDirection: 'row',
    gap: 8,
    padding: 10,
    borderTopWidth: 1,
    borderTopColor: C.border,
  },
  customInput: {
    flex: 1,
    backgroundColor: C.surfaceHigh,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    color: C.text,
    fontFamily: FONT.regular,
    fontSize: 13,
  },
  customAddBtn: {
    paddingHorizontal: 14,
    borderRadius: 8,
    backgroundColor: C.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  customAddBtnText: { color: '#fff', fontSize: 12, fontFamily: FONT.semiBold },
});

// ── Main panel ────────────────────────────────────────────────────────────────

export function AdminEditPanel({
  item,
  selectedLocation,
  allItems,
  onSave,
  onCancel,
}: AdminEditPanelProps) {
  const queryClient = useQueryClient();
  const { data: categoryData } = useCategories();
  const { codes: allLocations, nameOf } = useCompanyLocations();
  const { company } = useAuth();

  // Presence-based edit lock (migration 027) — AdminEditPanel is inherently
  // admin-only, so this always attempts to acquire on mount.
  const { acquired: hasEditLock, lockedByName } = useEditLock('menu_item', item.id, true);

  // ── Draft state ───────────────────────────────────────────────────────────
  const [name, setName] = useState(item.name);
  const [category, setCategory] = useState(item.category);
  const [subCategory, setSubCategory] = useState(item.subCategory);
  const [fields, setFields] = useState<MenuItemFields>({ ...item.fields });
  const [overrides, setOverrides] = useState<MenuItemOverrides>({ ...item.overrides });
  const [itemLocations, setItemLocations] = useState<LocationCode[]>(
    item.locations.length === 0 ? [...allLocations] : [...item.locations],
  );
  const [relatedIds, setRelatedIds] = useState<string[]>([...item.relatedIds]);
  const [saving, setSaving] = useState(false);
  const [deletingPhotoId, setDeletingPhotoId] = useState<string | null>(null);
  const [reorderSaving, setReorderSaving] = useState(false);

  // ── Pending upload sub-screen ─────────────────────────────────────────────
  const [pendingUri, setPendingUri] = useState<string | null>(null);
  const [pendingLocs, setPendingLocs] = useState<LocationCode[]>([selectedLocation]);
  const [pendingNote, setPendingNote] = useState('');
  const [uploading, setUploading] = useState(false);

  // ── Edit-photo sub-screen ─────────────────────────────────────────────────
  const [editingPhoto, setEditingPhoto] = useState<MenuItemPhoto | null>(null);
  const [editPhotoLocs, setEditPhotoLocs] = useState<LocationCode[]>([]);
  const [editPhotoNote, setEditPhotoNote] = useState<string>('');
  const [savingPhotoMeta, setSavingPhotoMeta] = useState(false);

  // ── Related items sub-screen ──────────────────────────────────────────────
  const [relatedItemsOpen, setRelatedItemsOpen] = useState(false);
  const [quizPanelOpen, setQuizPanelOpen] = useState(false);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [relatedSearch, setRelatedSearch] = useState('');

  // ── Derived picker options ────────────────────────────────────────────────
  const categoryOptions = useMemo(() => (categoryData ?? []).map((c) => c.name), [categoryData]);
  const subCategoryOptions = useMemo(() => {
    const source = category ? allItems.filter((i) => i.category === category) : allItems;
    return [...new Set(source.map((i) => i.subCategory).filter(Boolean))].sort();
  }, [allItems, category]);

  const setField = (field: keyof MenuItemFields) => (value: BnBlock[]) =>
    setFields((f) => ({ ...f, [field]: value }));

  // ── Unsaved-changes detection ─────────────────────────────────────────────
  const hasUnsavedChanges = useCallback((): boolean => {
    const origLocs = item.locations.length === 0 ? [...allLocations] : [...item.locations];
    return (
      name !== item.name ||
      category !== item.category ||
      subCategory !== item.subCategory ||
      JSON.stringify(fields) !== JSON.stringify(item.fields) ||
      JSON.stringify(overrides) !== JSON.stringify(item.overrides) ||
      JSON.stringify([...itemLocations].sort()) !== JSON.stringify([...origLocs].sort()) ||
      JSON.stringify([...relatedIds].sort()) !== JSON.stringify([...item.relatedIds].sort())
    );
  }, [name, category, subCategory, fields, overrides, itemLocations, relatedIds, item]);

  // ── Save ──────────────────────────────────────────────────────────────────
  const handleSave = useCallback(async () => {
    if (!hasEditLock) {
      showAppAlert(
        lockedByName ? `${lockedByName} is currently editing this item` : 'Cannot save right now',
      );
      return;
    }
    if (!name.trim()) {
      showAppAlert('Name is required');
      return;
    }
    if (!hasUnsavedChanges()) {
      onSave();
      return;
    }
    setSaving(true);
    try {
      const locationsToSave = itemLocations.length === allLocations.length ? [] : itemLocations;
      await updateMenuItem(item.id, {
        name: name.trim(),
        category: category.trim(),
        subCategory: subCategory.trim(),
        ...fields,
        locations: locationsToSave,
        overrides,
        relatedIds,
      });
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.menuItems });
      // Regenerates this dish's training content if it was generated before and its text changed.
      if (company) void refreshTrainingContent(company.id, [{ type: 'menu_item', id: item.id }]).catch(() => {});
      setSaving(false);
      onSave();
    } catch (e) {
      setSaving(false);
      showAppAlert('Save failed', (e as Error).message);
    }
  }, [
    name,
    category,
    subCategory,
    fields,
    overrides,
    itemLocations,
    relatedIds,
    item.id,
    onSave,
    queryClient,
    hasUnsavedChanges,
    hasEditLock,
    lockedByName,
  ]);

  // ── Cancel ────────────────────────────────────────────────────────────────
  const handleRequestCancel = useCallback(() => {
    if (!hasUnsavedChanges()) {
      onCancel();
      return;
    }
    showAppAlert('Unsaved changes', 'What would you like to do with your edits?', [
      { text: 'Save Changes', onPress: () => void handleSave() },
      { text: 'Discard', style: 'destructive', onPress: onCancel },
      { text: 'Keep Editing', style: 'cancel' },
    ]);
  }, [hasUnsavedChanges, onCancel, handleSave]);

  const requestCancelRef = useRef(handleRequestCancel);
  requestCancelRef.current = handleRequestCancel;

  // ── Handle save ref (stable ref to avoid stale closure in header) ─────────
  const handleSaveRef = useRef(handleSave);
  handleSaveRef.current = handleSave;

  // ── Dynamic header — main panel only ─────────────────────────────────────
  const navigation = useNavigation();
  useEffect(() => {
    if (pendingUri || editingPhoto || relatedItemsOpen) return;
    navigation.setOptions({
      headerLeft: () => (
        <Touchable
          style={headerStyles.closeBtn}
          onPress={() => requestCancelRef.current()}
          accessibilityLabel="Close"
        >
          <Text style={headerStyles.closeIcon}>✕</Text>
        </Touchable>
      ),
      headerTitle: '',
      headerRight: () => (
        <Touchable
          style={headerStyles.saveBtn}
          onPress={() => void handleSaveRef.current()}
          disabled={saving || !hasEditLock}
        >
          {saving ? (
            <ActivityIndicator color="#fff" size="small" />
          ) : (
            <Text style={headerStyles.saveBtnText}>Save</Text>
          )}
        </Touchable>
      ),
      gestureEnabled: false,
    });
  }, [saving, pendingUri, editingPhoto, relatedItemsOpen, navigation, hasEditLock]);

  // ── Photo: pick ───────────────────────────────────────────────────────────
  const handlePickPhoto = async (source: 'camera' | 'library') => {
    if (source === 'camera') {
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      if (status !== 'granted') {
        showAppAlert('Permission needed', 'Camera access is required to take photos.');
        return;
      }
    } else {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== 'granted') {
        showAppAlert('Permission needed', 'Photo library access is required.');
        return;
      }
    }
    const result =
      source === 'camera'
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.9 })
        : await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ['images'],
            quality: 0.9,
            allowsMultipleSelection: false,
          });
    if (result.canceled || !result.assets[0]) return;
    setPendingUri(result.assets[0].uri);
    setPendingLocs([selectedLocation]);
    setPendingNote('');
  };

  const promptPhotoSource = () => {
    if (Platform.OS === 'web') {
      void handlePickPhoto('library');
      return;
    }
    showAppAlert('Add Photo', 'Choose source', [
      { text: 'Take Photo', onPress: () => void handlePickPhoto('camera') },
      { text: 'Choose from Library', onPress: () => void handlePickPhoto('library') },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  // ── Photo: upload ─────────────────────────────────────────────────────────
  const handleConfirmUpload = async () => {
    if (!pendingUri) return;
    setUploading(true);
    try {
      await uploadMenuPhoto(item.id, pendingUri, pendingLocs, pendingNote.trim() || undefined);
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.menuItems });
      setPendingUri(null);
    } catch (e) {
      showAppAlert('Upload failed', (e as Error).message);
    } finally {
      setUploading(false);
    }
  };

  // ── Photo: delete ─────────────────────────────────────────────────────────
  const handleDeletePhoto = (photo: MenuItemPhoto) => {
    const doDelete = async () => {
      setDeletingPhotoId(photo.id);
      try {
        await deleteMenuPhoto(photo.id, photo.imageUrl);
        void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.menuItems });
      } catch (e) {
        showAppAlert('Error', (e as Error).message);
      } finally {
        setDeletingPhotoId(null);
      }
    };
    showAppAlert('Delete photo?', 'This cannot be undone.', [
      { text: 'Delete', style: 'destructive', onPress: () => void doDelete() },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  // ── Photo: reorder ───────────────────────────────────────────────────────
  const handleReorderPhotos = useCallback(
    async (orderedIds: string[]) => {
      setReorderSaving(true);
      try {
        await reorderPhotos(item.id, orderedIds);
        void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.menuItems });
      } catch (e) {
        showAppAlert('Error', (e as Error).message);
      } finally {
        setReorderSaving(false);
      }
    },
    [item.id, queryClient],
  );

  // ── Photo: edit meta ──────────────────────────────────────────────────────
  const handleOpenEditPhoto = (photo: MenuItemPhoto) => {
    setEditingPhoto(photo);
    setEditPhotoLocs([...photo.locations]);
    setEditPhotoNote(photo.note ?? '');
  };

  const handleSavePhotoMeta = async () => {
    if (!editingPhoto) return;
    setSavingPhotoMeta(true);
    try {
      await updatePhotoMeta(editingPhoto.id, editPhotoLocs, editPhotoNote.trim() || null);
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.menuItems });
      setEditingPhoto(null);
    } catch (e) {
      showAppAlert('Error', (e as Error).message);
    } finally {
      setSavingPhotoMeta(false);
    }
  };

  // ── Shared X-button ───────────────────────────────────────────────────────
  const XButton = ({ onPress }: { onPress: () => void }) => (
    <Touchable style={headerStyles.closeBtn} onPress={onPress} accessibilityLabel="Close">
      <Text style={headerStyles.closeIcon}>✕</Text>
    </Touchable>
  );

  // ── Sub-screen: pending upload ────────────────────────────────────────────
  if (pendingUri) {
    const { Image } = require('react-native') as typeof import('react-native');
    return (
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
        <Stack.Screen
          options={{
            headerLeft: () => <XButton onPress={() => setPendingUri(null)} />,
            headerRight: () => null,
            gestureEnabled: false,
          }}
        />
        <Text style={styles.sectionHeader}>Assign Photo to Locations</Text>
        <View style={styles.carouselWrap}>
          <View style={styles.previewWrap}>
            <Image source={{ uri: pendingUri }} style={styles.previewImage} resizeMode="cover" />
          </View>
        </View>
        <LocationMultiSelect
          label="Assign to locations"
          selected={pendingLocs}
          onChange={setPendingLocs}
          showSelectAll
        />
        <Text style={[styles.sectionHeader, { marginTop: 20 }]}>Note (optional)</Text>
        <TextInput
          style={styles.input}
          value={pendingNote}
          onChangeText={setPendingNote}
          placeholder="e.g. Summer plating, gluten-free version…"
          placeholderTextColor={C.textMuted}
          returnKeyType="done"
          blurOnSubmit
        />
        <View style={[styles.actionRow, { marginTop: 20 }]}>
          <Touchable
            style={[styles.saveBtn, (uploading || pendingLocs.length === 0) && styles.btnDisabled]}
            onPress={() => void handleConfirmUpload()}
            disabled={uploading || pendingLocs.length === 0}
          >
            {uploading ? (
              <ActivityIndicator color="#fff" size="small" />
            ) : (
              <Text style={styles.saveBtnText}>Upload</Text>
            )}
          </Touchable>
          <Touchable
            style={styles.cancelBtn}
            onPress={() => setPendingUri(null)}
            disabled={uploading}
          >
            <Text style={styles.cancelBtnText}>Cancel</Text>
          </Touchable>
        </View>
      </ScrollView>
    );
  }

  // ── Sub-screen: edit photo ────────────────────────────────────────────────
  if (editingPhoto) {
    return (
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
        <Stack.Screen
          options={{
            headerLeft: () => <XButton onPress={() => setEditingPhoto(null)} />,
            headerRight: () => null,
            gestureEnabled: false,
          }}
        />
        <Text style={styles.sectionHeader}>Edit Photo</Text>
        <View style={styles.carouselWrap}>
          <PhotoCarousel
            photos={[editingPhoto]}
            fallbackUrl={null}
            location={selectedLocation}
            forceShowAll
          />
        </View>
        <LocationMultiSelect
          label="Assign to locations"
          selected={editPhotoLocs}
          onChange={setEditPhotoLocs}
          showSelectAll
        />
        <Text style={[styles.sectionHeader, { marginTop: 20 }]}>Note (optional)</Text>
        <TextInput
          style={styles.input}
          value={editPhotoNote}
          onChangeText={setEditPhotoNote}
          placeholder="e.g. Summer plating, gluten-free version…"
          placeholderTextColor={C.textMuted}
          returnKeyType="done"
          blurOnSubmit
        />
        <View style={[styles.actionRow, { marginTop: 20 }]}>
          <Touchable
            style={[styles.saveBtn, savingPhotoMeta && styles.btnDisabled]}
            onPress={() => void handleSavePhotoMeta()}
            disabled={savingPhotoMeta}
          >
            {savingPhotoMeta ? (
              <ActivityIndicator color="#fff" size="small" />
            ) : (
              <Text style={styles.saveBtnText}>Save</Text>
            )}
          </Touchable>
          <Touchable
            style={styles.cancelBtn}
            onPress={() => setEditingPhoto(null)}
            disabled={savingPhotoMeta}
          >
            <Text style={styles.cancelBtnText}>Cancel</Text>
          </Touchable>
        </View>
      </ScrollView>
    );
  }

  // ── Sub-screen: related items (pinned selected to top) ────────────────────
  if (relatedItemsOpen) {
    const searchLower = relatedSearch.trim().toLowerCase();
    const candidateItems = allItems
      .filter(
        (i) =>
          i.id !== item.id &&
          (!searchLower ||
            i.name.toLowerCase().includes(searchLower) ||
            i.category.toLowerCase().includes(searchLower)),
      )
      .sort((a, b) => {
        // Selected items always float to the top
        const aSelected = relatedIds.includes(a.csvId);
        const bSelected = relatedIds.includes(b.csvId);
        if (aSelected && !bSelected) return -1;
        if (!aSelected && bSelected) return 1;
        return a.name.localeCompare(b.name);
      });

    const toggleRelated = (csvId: string) =>
      setRelatedIds((prev) =>
        prev.includes(csvId) ? prev.filter((id) => id !== csvId) : [...prev, csvId],
      );

    return (
      <View style={{ flex: 1 }}>
        <Stack.Screen
          options={{
            headerLeft: () => (
              <XButton
                onPress={() => {
                  setRelatedItemsOpen(false);
                  setRelatedSearch('');
                }}
              />
            ),
            headerRight: () => null,
            gestureEnabled: false,
          }}
        />
        <View style={styles.relatedHeader}>
          <Text style={styles.sectionHeader}>Related Items</Text>
          <TextInput
            style={styles.input}
            value={relatedSearch}
            onChangeText={setRelatedSearch}
            placeholder="Search by name or category…"
            placeholderTextColor={C.textMuted}
            returnKeyType="done"
            blurOnSubmit
          />
        </View>
        <FlatList
          data={candidateItems}
          keyExtractor={(i) => i.id}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item: relItem, index }) => {
            const selected = relatedIds.includes(relItem.csvId);
            const prevSelected =
              index > 0 && relatedIds.includes(candidateItems[index - 1]?.csvId ?? '');
            const showDivider = !selected && index > 0 && prevSelected;
            return (
              <>
                {showDivider && <View style={styles.relatedDivider} />}
                <Touchable
                  style={[styles.relatedRow, selected && styles.relatedRowSelected]}
                  onPress={() => toggleRelated(relItem.csvId)}
                >
                  <View style={styles.relatedRowInfo}>
                    <Text style={styles.relatedRowName}>{relItem.name}</Text>
                    {relItem.category ? (
                      <Text style={styles.relatedRowCat}>{relItem.category}</Text>
                    ) : null}
                  </View>
                  {selected && <Text style={styles.relatedRowCheck}>✓</Text>}
                </Touchable>
              </>
            );
          }}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 20 }}
          ListEmptyComponent={
            <Text style={styles.emptyText}>
              {searchLower ? `No items match "${relatedSearch}"` : 'No other items available'}
            </Text>
          }
        />
        <View style={styles.relatedFooter}>
          <Touchable
            style={styles.saveBtn}
            onPress={() => {
              setRelatedItemsOpen(false);
              setRelatedSearch('');
            }}
          >
            <Text style={styles.saveBtnText}>Done — {relatedIds.length} selected</Text>
          </Touchable>
        </View>
      </View>
    );
  }

  // ── Main edit panel ───────────────────────────────────────────────────────
  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
      {!hasEditLock && !!lockedByName && (
        <View style={styles.lockBanner}>
          <Text style={styles.lockBannerText}>
            {lockedByName} is currently editing this item — changes here will not be saved.
          </Text>
        </View>
      )}

      {/* 1. Photos — first block */}
      <Text style={styles.sectionHeader}>Photos</Text>
      <View style={styles.carouselWrap}>
        <PhotoCarousel
          photos={item.photos}
          fallbackUrl={item.imageUrl}
          location={selectedLocation}
          isEditMode
          deletingPhotoId={deletingPhotoId}
          onDeletePhoto={handleDeletePhoto}
          onEditPhoto={handleOpenEditPhoto}
        />
      </View>
      {item.photos.length > 1 && (
        <PhotoReorderStrip
          photos={item.photos}
          onReorder={handleReorderPhotos}
          saving={reorderSaving}
        />
      )}

      {itemLocations.length > 0 && !itemLocations.includes(selectedLocation) && (
        <View style={styles.locationWarning}>
          <Text style={styles.locationWarningText}>
            ⚠ This item is not available at {nameOf(selectedLocation)}
          </Text>
        </View>
      )}
      <Touchable
        style={[styles.addPhotoBtn, item.photos.length >= 5 && styles.btnDisabled]}
        onPress={promptPhotoSource}
        disabled={item.photos.length >= 5}
      >
        <Text style={styles.addPhotoBtnText}>
          {item.photos.length >= 5 ? 'Max 5 photos reached' : '+ Add Photo'}
        </Text>
      </Touchable>

      <View style={styles.divider} />

      {/* 2. Name */}
      <Text style={styles.sectionHeader}>Item Name</Text>
      <TextInput
        style={styles.input}
        value={name}
        onChangeText={setName}
        placeholder="Item name…"
        placeholderTextColor={C.textMuted}
        returnKeyType="done"
        blurOnSubmit
      />

      {/* 3. Category + SubCategory dropdowns */}
      <View style={[styles.twoCol, { marginTop: 16 }]}>
        <View style={{ flex: 1 }}>
          <InlinePicker
            label="Category"
            value={category}
            options={categoryOptions}
            placeholder="Select category…"
            onChange={(v) => {
              setCategory(v);
              setSubCategory('');
            }}
          />
        </View>
        <View style={{ flex: 1 }}>
          <InlinePicker
            label="Sub-Category"
            value={subCategory}
            options={subCategoryOptions}
            placeholder="Select sub-category…"
            onChange={setSubCategory}
            allowCustom
          />
        </View>
      </View>

      <View style={styles.divider} />

      {/* 4. Availability */}
      <LocationMultiSelect
        label="Available at locations"
        selected={itemLocations}
        onChange={setItemLocations}
        showSelectAll
      />

      <View style={styles.divider} />

      {/* 5. Field editors */}
      {(
        [
          ['Ingredients', 'ingredients'],
          ['Description', 'description'],
          ['Presentation', 'presentation'],
          ['Facts', 'facts'],
          ['Upsell', 'upsell'],
          ['Takeout', 'takeout'],
        ] as [string, keyof MenuItemFields][]
      ).map(([label, field]) => (
        <FieldEditor
          key={field}
          label={label}
          field={field}
          baseValue={fields[field]}
          onChangeBase={setField(field)}
          overrides={overrides}
          onChangeOverrides={setOverrides}
          selectedLocation={selectedLocation}
        />
      ))}

      <View style={styles.divider} />

      {/* 6. Related items — last content block */}
      <Text style={styles.sectionHeader}>Related Items</Text>
      {relatedIds.length > 0 ? (
        <View style={styles.relatedChips}>
          {relatedIds.map((csvId) => {
            const relItem = allItems.find((i) => i.csvId === csvId);
            if (!relItem) return null;
            return (
              <View key={csvId} style={styles.relatedChip}>
                <Text style={styles.relatedChipText} numberOfLines={1}>
                  {relItem.name}
                </Text>
                <Touchable
                  style={styles.relatedChipX}
                  onPress={() => setRelatedIds((prev) => prev.filter((id) => id !== csvId))}
                >
                  <Text style={styles.relatedChipXText}>✕</Text>
                </Touchable>
              </View>
            );
          })}
        </View>
      ) : (
        <Text style={styles.emptyText}>No related items linked</Text>
      )}
      <Touchable
        style={[styles.addPhotoBtn, { marginTop: 10 }]}
        onPress={() => setRelatedItemsOpen(true)}
      >
        <Text style={styles.addPhotoBtnText}>Browse & Connect Items</Text>
      </Touchable>

      <View style={styles.divider} />

      {/* 7. Quiz questions */}
      <Text style={styles.sectionHeader}>Quiz Questions</Text>
      <Touchable style={styles.addPhotoBtn} onPress={() => setQuizPanelOpen(true)}>
        <Text style={styles.addPhotoBtnText}>Manage Quiz Questions</Text>
      </Touchable>

      <QuizQuestionsPanel
        visible={quizPanelOpen}
        sourceType="menu_item"
        sourceId={item.id}
        sourceLabel={item.name}
        onClose={() => setQuizPanelOpen(false)}
      />

      <View style={styles.divider} />

      {/* 8. Edit history */}
      <Text style={styles.sectionHeader}>Edit History</Text>
      <Touchable style={styles.addPhotoBtn} onPress={() => setHistoryModalOpen(true)}>
        <Text style={styles.addPhotoBtnText}>View Edit History</Text>
      </Touchable>

      <EditHistoryModal
        visible={historyModalOpen}
        entityType="menu_item"
        entityId={item.id}
        onClose={() => setHistoryModalOpen(false)}
      />
    </ScrollView>
  );
}

const headerStyles = StyleSheet.create({
  closeBtn: {
    marginLeft: 12,
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: C.surfaceHigh,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeIcon: { fontSize: 14, color: C.textSub, fontFamily: FONT.semiBold },
  saveBtn: {
    marginRight: 12,
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: C.primary,
  },
  saveBtnText: { fontSize: 14, color: '#fff', fontFamily: FONT.semiBold },
  saveBtnDisabled: { opacity: 0.45 },
});

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  content: { padding: 16, paddingBottom: 48, maxWidth: 820, width: '100%', alignSelf: 'center' },

  lockBanner: {
    backgroundColor: C.goldMuted,
    borderWidth: 1,
    borderColor: C.gold,
    borderRadius: 10,
    padding: 12,
    marginBottom: 16,
  },
  lockBannerText: { fontSize: 13, color: C.gold, fontFamily: FONT.medium, lineHeight: 19 },

  sectionHeader: {
    fontSize: 10,
    letterSpacing: 2,
    textTransform: 'uppercase',
    color: C.textMuted,
    fontFamily: FONT.semiBold,
    marginBottom: 10,
  },
  input: {
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: C.text,
    fontFamily: FONT.regular,
    fontSize: 15,
  },
  twoCol: { flexDirection: 'row', gap: 12 },

  carouselWrap: { width: '65%', alignSelf: 'center' },
  previewWrap: { marginBottom: 16 },
  previewImage: { width: '100%', aspectRatio: 4 / 3, borderRadius: 14 },

  locationWarning: {
    marginTop: 8,
    padding: 10,
    borderRadius: 8,
    backgroundColor: C.surfaceHigh,
    borderWidth: 1,
    borderColor: C.borderBright,
  },
  locationWarningText: {
    fontSize: 12,
    color: C.textSub,
    fontFamily: FONT.medium,
    textAlign: 'center',
  },

  addPhotoBtn: {
    marginTop: 10,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.borderBright,
    alignItems: 'center',
    backgroundColor: C.surface,
  },
  addPhotoBtnText: { fontSize: 13, color: C.textSub, fontFamily: FONT.medium },

  divider: { height: 1, backgroundColor: C.border, marginVertical: 20 },

  relatedChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 4 },
  relatedChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: C.primaryMuted,
    borderWidth: 1,
    borderColor: C.borderBright,
    borderRadius: 20,
    paddingLeft: 12,
    paddingRight: 6,
    paddingVertical: 5,
    maxWidth: 200,
  },
  relatedChipText: { fontSize: 12, color: C.text, fontFamily: FONT.medium, flex: 1 },
  relatedChipX: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: C.surfaceHigh,
    alignItems: 'center',
    justifyContent: 'center',
  },
  relatedChipXText: { fontSize: 9, color: C.textSub, fontFamily: FONT.bold },

  emptyText: {
    fontSize: 13,
    color: C.textMuted,
    fontFamily: FONT.regular,
    fontStyle: 'italic',
    marginBottom: 4,
  },

  // Related sub-screen
  relatedHeader: { padding: 16, borderBottomWidth: 1, borderBottomColor: C.border },
  relatedDivider: {
    height: 1,
    backgroundColor: C.borderBright,
    marginHorizontal: 16,
    marginVertical: 4,
  },
  relatedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  relatedRowSelected: { backgroundColor: C.primaryMuted },
  relatedRowInfo: { flex: 1 },
  relatedRowName: { fontSize: 14, color: C.text, fontFamily: FONT.semiBold },
  relatedRowCat: { fontSize: 11, color: C.textMuted, fontFamily: FONT.regular, marginTop: 2 },
  relatedRowCheck: { fontSize: 16, color: C.primary, fontFamily: FONT.bold, paddingHorizontal: 8 },
  relatedFooter: { padding: 16, borderTopWidth: 1, borderTopColor: C.border },

  actionRow: { flexDirection: 'row', gap: 10, marginTop: 8 },
  saveBtn: {
    flex: 1,
    paddingVertical: 13,
    borderRadius: 12,
    backgroundColor: C.primary,
    alignItems: 'center',
  },
  saveBtnText: { color: '#fff', fontSize: 15, fontFamily: FONT.semiBold },
  cancelBtn: {
    paddingHorizontal: 20,
    paddingVertical: 13,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
  },
  cancelBtnText: { color: C.textSub, fontSize: 15, fontFamily: FONT.medium },
  btnDisabled: { opacity: 0.45 },
});

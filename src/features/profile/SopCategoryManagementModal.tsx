import React, { useState, useEffect, useCallback } from 'react';
import {
  View, Text, TextInput,
  Modal, StyleSheet, ActivityIndicator, FlatList,
} from 'react-native';
import { Touchable } from '../../components/ui/Touchable';
import { GestureDetector, Gesture } from 'react-native-gesture-handler';
import Animated, {
  useSharedValue, useAnimatedStyle, withSpring, withTiming, withDelay,
  withSequence, runOnJS, type SharedValue,
} from 'react-native-reanimated';
import { useQueryClient } from '@tanstack/react-query';
import type { SopCategory } from '../../types/sop';
import {
  useSopCategories, createSopCategory, renameSopCategory, deleteSopCategoryRow, reorderSopCategories,
  useAllSopsForManagement, reorderSops, moveSopToCategory, deleteSopRow,
  type SopManagementItem,
} from '../../services/sopService';
import { QUERY_KEYS } from '../../constants/queryKeys';
import { showAppAlert } from '../../components/ui/AppAlert';
import { C, FONT } from '../../constants/theme';

interface SopCategoryManagementModalProps {
  visible: boolean;
  onClose: () => void;
}

const ROW_H = 60;
type ModalView = 'categories' | 'sops';

function calcTarget(idx: number, dy: number, total: number, rowH: number) {
  const raw = Math.round(idx + dy / rowH);
  const movingDown = dy > 0 && raw > idx;
  return Math.max(0, Math.min(total - 1, movingDown ? raw + 1 : raw));
}

// ── Drill-down header ─────────────────────────────────────────────────────────

function DrillHeader({ title, onBack, onClose }: { title: string; onBack: () => void; onClose: () => void }) {
  return (
    <View style={styles.subHeader}>
      <Touchable feedback="tint" onPress={onBack} style={styles.backBtn}>
        <Text style={styles.backBtnText}>‹ Back</Text>
      </Touchable>
      <Text style={styles.subHeaderTitle} numberOfLines={1}>{title}</Text>
      <Touchable feedback="tint" onPress={onClose} style={styles.closeBtn}>
        <Text style={styles.closeBtnText}>✕</Text>
      </Touchable>
    </View>
  );
}

// ── Category row (hold to drag-reorder, Rename / Delete) ──────────────────────

interface CatRowProps {
  cat: SopCategory;
  catIndex: number;
  totalCount: number;
  draggingIndexSV: SharedValue<number>;
  isEditing: boolean;
  editDraft: string;
  sopCount: number;
  saving: boolean;
  onDragStart: (i: number) => void;
  onDragMove: (t: number) => void;
  onDragEnd: (from: number, to: number) => void;
  onOpenSops: () => void;
  onStartEdit: () => void;
  onEditChange: (v: string) => void;
  onEditSubmit: () => void;
  onEditCancel: () => void;
  onDelete: () => void;
}

function CatRow({
  cat, catIndex, totalCount, draggingIndexSV,
  isEditing, editDraft, sopCount, saving,
  onDragStart, onDragMove, onDragEnd,
  onOpenSops, onStartEdit, onEditChange, onEditSubmit, onEditCancel, onDelete,
}: CatRowProps) {
  const translateY = useSharedValue(0);

  const pan = Gesture.Pan()
    .activateAfterLongPress(150)
    .onBegin(() => { draggingIndexSV.value = catIndex; runOnJS(onDragStart)(catIndex); })
    .onUpdate((e) => {
      translateY.value = e.translationY;
      runOnJS(onDragMove)(calcTarget(catIndex, e.translationY, totalCount, ROW_H));
    })
    .onEnd((e) => {
      const t = calcTarget(catIndex, e.translationY, totalCount, ROW_H);
      translateY.value = withSpring(0, { duration: 250 });
      draggingIndexSV.value = -1;
      runOnJS(onDragEnd)(catIndex, t);
    })
    .onFinalize(() => { translateY.value = withSpring(0, { duration: 250 }); draggingIndexSV.value = -1; });

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: draggingIndexSV.value === catIndex ? translateY.value : 0 }],
    zIndex: draggingIndexSV.value === catIndex ? 100 : 1,
    shadowOpacity: draggingIndexSV.value === catIndex ? 0.35 : 0,
    elevation: draggingIndexSV.value === catIndex ? 10 : 0,
    backgroundColor: draggingIndexSV.value === catIndex ? C.surfaceHigh : 'transparent',
    borderRadius: draggingIndexSV.value === catIndex ? 10 : 0,
  }));

  return (
    <Animated.View style={animStyle}>
      <View style={[styles.row, { userSelect: 'none' } as object]}>
        <GestureDetector gesture={pan}>
          <View style={styles.dragHandle}>
            <Text style={styles.dragHandleIcon}>≡</Text>
          </View>
        </GestureDetector>

        <Touchable feedback="tint" style={styles.nameWrap} onPress={onOpenSops}>
          {isEditing ? (
            <TextInput
              style={styles.nameInput}
              value={editDraft}
              onChangeText={onEditChange}
              onSubmitEditing={onEditSubmit}
              autoFocus returnKeyType="done"
            />
          ) : (
            <>
              <Text style={styles.catName}>{cat.name}</Text>
              <Text style={styles.catMeta}>{sopCount} SOP{sopCount !== 1 ? 's' : ''}</Text>
            </>
          )}
        </Touchable>

        <View style={styles.actions}>
          {isEditing ? (
            <>
              <Touchable feedback="tint" style={styles.actionBtn} onPress={onEditSubmit} disabled={saving}>
                <Text style={styles.actionSave}>Save</Text>
              </Touchable>
              <Touchable feedback="tint" style={styles.actionBtn} onPress={onEditCancel}>
                <Text style={styles.actionCancel}>✕</Text>
              </Touchable>
            </>
          ) : (
            <>
              <Touchable feedback="tint" style={styles.actionBtn} onPress={onStartEdit}>
                <Text style={styles.actionEdit}>Rename</Text>
              </Touchable>
              <Touchable feedback="tint" style={styles.actionBtn} onPress={onDelete}>
                <Text style={styles.actionDelete}>Delete</Text>
              </Touchable>
            </>
          )}
        </View>
      </View>
    </Animated.View>
  );
}

// ── SOP row (hold to drag-reorder, Move / Delete) ─────────────────────────────

interface SopRowProps {
  sop: SopManagementItem;
  rowIndex: number;
  totalCount: number;
  draggingIndexSV: SharedValue<number>;
  isMoving: boolean;
  otherCategories: SopCategory[];
  onDragStart: (i: number) => void;
  onDragMove: (t: number) => void;
  onDragEnd: (from: number, to: number) => void;
  onToggleMove: () => void;
  onMove: (categoryId: string) => void;
  onDelete: () => void;
}

function SopRow({
  sop, rowIndex, totalCount, draggingIndexSV, isMoving, otherCategories,
  onDragStart, onDragMove, onDragEnd, onToggleMove, onMove, onDelete,
}: SopRowProps) {
  const translateY = useSharedValue(0);

  const pan = Gesture.Pan()
    .activateAfterLongPress(150)
    .onBegin(() => { draggingIndexSV.value = rowIndex; runOnJS(onDragStart)(rowIndex); })
    .onUpdate((e) => {
      translateY.value = e.translationY;
      runOnJS(onDragMove)(calcTarget(rowIndex, e.translationY, totalCount, ROW_H));
    })
    .onEnd((e) => {
      const t = calcTarget(rowIndex, e.translationY, totalCount, ROW_H);
      translateY.value = withSpring(0, { duration: 250 });
      draggingIndexSV.value = -1;
      runOnJS(onDragEnd)(rowIndex, t);
    })
    .onFinalize(() => { translateY.value = withSpring(0, { duration: 250 }); draggingIndexSV.value = -1; });

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: draggingIndexSV.value === rowIndex ? translateY.value : 0 }],
    zIndex: draggingIndexSV.value === rowIndex ? 100 : 1,
    shadowOpacity: draggingIndexSV.value === rowIndex ? 0.3 : 0,
    elevation: draggingIndexSV.value === rowIndex ? 10 : 0,
    backgroundColor: draggingIndexSV.value === rowIndex ? C.surfaceHigh : 'transparent',
    borderRadius: draggingIndexSV.value === rowIndex ? 10 : 0,
  }));

  return (
    <Animated.View style={{ userSelect: 'none' } as object}>
      <Animated.View style={[animStyle, { flexDirection: 'row', alignItems: 'center' }]}>
        <GestureDetector gesture={pan}>
          <View style={styles.dragHandle}>
            <Text style={styles.dragHandleIcon}>≡</Text>
          </View>
        </GestureDetector>
        <View style={styles.itemInfo}>
          <Text style={styles.itemName} numberOfLines={1}>{sop.title}</Text>
        </View>
        <View style={styles.actions}>
          <Touchable feedback="tint" style={styles.actionBtn} onPress={onToggleMove}>
            <Text style={styles.actionMove}>Move</Text>
          </Touchable>
          <Touchable feedback="tint" style={styles.actionBtn} onPress={onDelete}>
            <Text style={styles.actionDelete}>Delete</Text>
          </Touchable>
        </View>
      </Animated.View>

      {isMoving && (
        <View style={styles.movePicker}>
          <Text style={styles.movePickerLabel}>Move to category</Text>
          {otherCategories.map((cat) => (
            <Touchable feedback="tint" key={cat.id} style={styles.movePickerOption} onPress={() => onMove(cat.id)}>
              <Text style={styles.movePickerOptionText}>{cat.name}</Text>
            </Touchable>
          ))}
          <Touchable feedback="tint" style={styles.movePickerOption} onPress={onToggleMove}>
            <Text style={[styles.movePickerOptionText, { color: C.textMuted }]}>Cancel</Text>
          </Touchable>
        </View>
      )}
    </Animated.View>
  );
}

// ── SOPs-in-category view ─────────────────────────────────────────────────────

interface SopsViewProps {
  category: SopCategory;
  allCategories: SopCategory[];
  allSops: SopManagementItem[];
  onBack: () => void;
  onClose: () => void;
  onSaved: () => void;
}

function SopsView({ category, allCategories, allSops, onBack, onClose, onSaved }: SopsViewProps) {
  const queryClient = useQueryClient();
  const catSops = allSops.filter((s) => s.categoryId === category.id);

  const [localOrder, setLocalOrder]   = useState<SopManagementItem[]>([]);
  const [draggingIndex, setDragging]  = useState<number | null>(null);
  const [targetIndex, setTarget]      = useState<number | null>(null);
  const draggingIndexSV               = useSharedValue(-1);
  const [saving, setSaving]           = useState(false);
  const [movingId, setMovingId]       = useState<string | null>(null);

  useEffect(() => {
    setLocalOrder(catSops);
    setDragging(null); setTarget(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category.id, allSops]);

  const onDragStart = useCallback((i: number) => { setDragging(i); setTarget(i); }, []);
  const onDragMove  = useCallback((t: number) => setTarget(t), []);
  const commitDrag  = useCallback((from: number, to: number) => {
    if (from !== to) {
      setLocalOrder((prev) => {
        const next = [...prev];
        const [moved] = next.splice(from, 1);
        if (moved) next.splice(to, 0, moved);
        return next;
      });
    }
    setDragging(null); setTarget(null);
  }, []);

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['sop'] });

  const handleMove = async (sop: SopManagementItem, toCategoryId: string) => {
    setMovingId(null);
    try {
      await moveSopToCategory(sop.id, toCategoryId);
      invalidate();
    } catch (e) { showAppAlert('Error', (e as Error).message); }
  };

  const handleDelete = (sop: SopManagementItem) => {
    const doDelete = async () => {
      try { await deleteSopRow(sop.id); invalidate(); }
      catch (e) { showAppAlert('Error', (e as Error).message); }
    };
    const msg = `Delete "${sop.title}"? All of its versions and quiz questions will be permanently deleted.`;
    showAppAlert('Delete SOP?', msg, [
      { text: 'Delete', style: 'destructive', onPress: () => void doDelete() },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const handleSaveOrder = async () => {
    setSaving(true);
    try {
      await reorderSops(localOrder.map((s) => s.id));
      invalidate();
      onSaved();
    } catch (e) { showAppAlert('Error', (e as Error).message); }
    finally { setSaving(false); }
  };

  const otherCategories = allCategories.filter((c) => c.id !== category.id);

  return (
    <View style={{ flex: 1 }}>
      <DrillHeader title={category.name} onBack={onBack} onClose={onClose} />

      <View style={styles.countRow}>
        <Text style={styles.countText}>{localOrder.length} SOP{localOrder.length !== 1 ? 's' : ''}</Text>
      </View>

      {localOrder.length === 0 && (
        <View style={styles.centeredMsg}>
          <Text style={styles.centeredText}>No SOPs in this category yet.</Text>
        </View>
      )}

      <FlatList
        data={localOrder}
        keyExtractor={(s) => s.id}
        scrollEnabled={draggingIndex === null}
        contentContainerStyle={styles.listContent}
        renderItem={({ item: sop, index }) => {
          const isTargeted = draggingIndex !== null && targetIndex === index && targetIndex !== draggingIndex;
          const isDragDown = draggingIndex !== null && draggingIndex < index;
          return (
            <>
              {isTargeted && !isDragDown && <View style={styles.dropLine} />}
              <SopRow
                sop={sop}
                rowIndex={index}
                totalCount={localOrder.length}
                draggingIndexSV={draggingIndexSV}
                isMoving={movingId === sop.id}
                otherCategories={otherCategories}
                onDragStart={onDragStart}
                onDragMove={onDragMove}
                onDragEnd={commitDrag}
                onToggleMove={() => setMovingId((id) => (id === sop.id ? null : sop.id))}
                onMove={(categoryId) => void handleMove(sop, categoryId)}
                onDelete={() => handleDelete(sop)}
              />
              {isTargeted && isDragDown && <View style={styles.dropLine} />}
            </>
          );
        }}
      />

      <View style={styles.footer}>
        <Touchable feedback="tint"
          style={[styles.saveBtn, saving && styles.btnDisabled]}
          onPress={() => void handleSaveOrder()}
          disabled={saving}
        >
          {saving ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.saveBtnText}>Save</Text>}
        </Touchable>
      </View>
    </View>
  );
}

// ── Main modal ────────────────────────────────────────────────────────────────

interface EditingState { id: string; draft: string; }

export function SopCategoryManagementModal({ visible, onClose }: SopCategoryManagementModalProps) {
  const queryClient = useQueryClient();
  const { data: categories = [], isLoading: catsLoading } = useSopCategories();
  const { data: allSops = [] } = useAllSopsForManagement();

  const [view, setView]               = useState<ModalView>('categories');
  const [selectedCat, setSelectedCat] = useState<SopCategory | null>(null);

  const [localOrder, setLocalOrder]   = useState<SopCategory[]>([]);
  const [editing, setEditing]         = useState<EditingState | null>(null);
  const [saving, setSaving]           = useState(false);
  const draggingIndexSV               = useSharedValue(-1);
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);
  const [targetIndex, setTargetIndex]     = useState<number | null>(null);

  const [showAddForm, setShowAddForm] = useState(false);
  const [newCatName, setNewCatName]   = useState('');
  const [addingCat, setAddingCat]     = useState(false);

  const toastOpacity = useSharedValue(0);
  const toastAnimStyle = useAnimatedStyle(() => ({ opacity: toastOpacity.value }));
  const showSavedToast = useCallback(() => {
    toastOpacity.value = withSequence(
      withTiming(1, { duration: 200 }),
      withDelay(1800, withTiming(0, { duration: 300 })),
    );
  }, [toastOpacity]);

  useEffect(() => {
    if (visible) {
      setLocalOrder([...categories]);
      setEditing(null);
      setView('categories');
      setSelectedCat(null);
      setShowAddForm(false);
      setNewCatName('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, categories]);

  const onDragStart = useCallback((i: number) => { setDraggingIndex(i); setTargetIndex(i); }, []);
  const onDragMove  = useCallback((t: number) => setTargetIndex(t), []);
  const commitDrag  = useCallback((from: number, to: number) => {
    if (from !== to) {
      setLocalOrder((prev) => {
        const next = [...prev];
        const [moved] = next.splice(from, 1);
        if (moved) next.splice(to, 0, moved);
        return next;
      });
    }
    setDraggingIndex(null); setTargetIndex(null);
  }, []);

  const invalidateCategories = () => void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.sopCategories });

  const handleRename = async () => {
    if (!editing) return;
    const cat = localOrder.find((c) => c.id === editing.id);
    if (!cat) return;
    const newName = editing.draft.trim();
    if (!newName || newName === cat.name) { setEditing(null); return; }
    setSaving(true);
    try {
      await renameSopCategory(cat.id, newName);
      invalidateCategories();
      void queryClient.invalidateQueries({ queryKey: ['sop'] });
      setEditing(null);
    } catch (e) { showAppAlert('Error', (e as Error).message); }
    finally { setSaving(false); }
  };

  const handleDelete = (cat: SopCategory) => {
    if (allSops.some((s) => s.categoryId === cat.id)) {
      showAppAlert('Cannot delete', `"${cat.name}" still has SOPs. Move them first.`); return;
    }
    const doDelete = async () => {
      setSaving(true);
      try {
        await deleteSopCategoryRow(cat.id);
        setLocalOrder((prev) => prev.filter((c) => c.id !== cat.id));
        invalidateCategories();
      } catch (e) { showAppAlert('Error', (e as Error).message); }
      finally { setSaving(false); }
    };
    showAppAlert('Delete category?', `"${cat.name}" will be removed.`, [
      { text: 'Delete', style: 'destructive', onPress: () => void doDelete() },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const handleAddCategory = async () => {
    const name = newCatName.trim();
    if (!name) return;
    if (localOrder.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
      showAppAlert('Already exists', `Category "${name}" already exists.`); return;
    }
    setAddingCat(true);
    try {
      await createSopCategory(name, localOrder.length);
      setNewCatName(''); setShowAddForm(false);
      invalidateCategories();
    } catch (e) { showAppAlert('Error', (e as Error).message); }
    finally { setAddingCat(false); }
  };

  const handleSaveOrder = async () => {
    setSaving(true);
    try {
      await reorderSopCategories(localOrder.map((c) => c.id));
      invalidateCategories();
      showSavedToast();
    } catch (e) { showAppAlert('Error', (e as Error).message); }
    finally { setSaving(false); }
  };

  const openSops = (cat: SopCategory) => { setSelectedCat(cat); setView('sops'); };
  const backToCategories = () => { setView('categories'); setSelectedCat(null); };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={styles.root}>

        {view === 'sops' && selectedCat ? (
          <SopsView
            category={selectedCat}
            allCategories={categories}
            allSops={allSops}
            onBack={backToCategories}
            onClose={onClose}
            onSaved={showSavedToast}
          />
        ) : (
          <>
            <View style={styles.header}>
              <Text style={styles.title}>SOP Categories</Text>
              <Touchable feedback="tint" onPress={onClose} style={styles.closeBtn}>
                <Text style={styles.closeBtnText}>✕</Text>
              </Touchable>
            </View>

            <View style={styles.countRow}>
              <Text style={styles.countText}>{localOrder.length} categor{localOrder.length !== 1 ? 'ies' : 'y'}</Text>
              {!showAddForm && (
                <Touchable feedback="tint" style={styles.addBtn} onPress={() => setShowAddForm(true)}>
                  <Text style={styles.addBtnText}>+ Add Category</Text>
                </Touchable>
              )}
            </View>

            {showAddForm && (
              <View style={styles.addRow}>
                <TextInput
                  style={styles.addInput}
                  value={newCatName}
                  onChangeText={setNewCatName}
                  placeholder="Category name…"
                  placeholderTextColor={C.textMuted}
                  returnKeyType="done"
                  onSubmitEditing={() => void handleAddCategory()}
                  autoFocus
                />
                <Touchable feedback="tint"
                  style={[styles.addBtn, (!newCatName.trim() || addingCat) && styles.btnDisabled]}
                  onPress={() => void handleAddCategory()}
                  disabled={!newCatName.trim() || addingCat}
                >
                  {addingCat ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.addBtnText}>Save</Text>}
                </Touchable>
                <Touchable feedback="tint" style={styles.cancelAddBtn} onPress={() => { setShowAddForm(false); setNewCatName(''); }}>
                  <Text style={styles.cancelAddBtnText}>Cancel</Text>
                </Touchable>
              </View>
            )}

            {catsLoading && (
              <View style={styles.centeredMsg}>
                <ActivityIndicator color={C.primary} size="large" />
                <Text style={styles.centeredText}>Loading categories…</Text>
              </View>
            )}
            {!catsLoading && localOrder.length === 0 && (
              <View style={styles.centeredMsg}>
                <Text style={styles.centeredText}>No categories yet. Add one above.</Text>
              </View>
            )}

            <FlatList
              data={localOrder}
              keyExtractor={(c) => c.id}
              scrollEnabled={draggingIndex === null}
              contentContainerStyle={styles.listContent}
              renderItem={({ item: cat, index }) => {
                const isEditing  = editing?.id === cat.id;
                const sopCount   = allSops.filter((s) => s.categoryId === cat.id).length;
                const isTargeted = draggingIndex !== null && targetIndex === index && targetIndex !== draggingIndex;
                const isDragDown = draggingIndex !== null && draggingIndex < index;
                return (
                  <>
                    {isTargeted && !isDragDown && <View style={styles.dropLine} />}
                    <CatRow
                      cat={cat}
                      catIndex={index}
                      totalCount={localOrder.length}
                      draggingIndexSV={draggingIndexSV}
                      isEditing={isEditing}
                      editDraft={isEditing ? (editing?.draft ?? '') : ''}
                      sopCount={sopCount}
                      saving={saving}
                      onDragStart={onDragStart}
                      onDragMove={onDragMove}
                      onDragEnd={commitDrag}
                      onOpenSops={() => openSops(cat)}
                      onStartEdit={() => setEditing({ id: cat.id, draft: cat.name })}
                      onEditChange={(v) => setEditing((e) => (e ? { ...e, draft: v } : e))}
                      onEditSubmit={() => void handleRename()}
                      onEditCancel={() => setEditing(null)}
                      onDelete={() => handleDelete(cat)}
                    />
                    {isTargeted && isDragDown && <View style={styles.dropLine} />}
                  </>
                );
              }}
            />

            <View style={styles.footer}>
              <Touchable feedback="tint"
                style={[styles.saveBtn, saving && styles.btnDisabled]}
                onPress={() => void handleSaveOrder()}
                disabled={saving}
              >
                {saving ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.saveBtnText}>Save</Text>}
              </Touchable>
            </View>
          </>
        )}

        <Animated.View style={[styles.toast, toastAnimStyle]} pointerEvents="none">
          <Text style={styles.toastText}>✓  Saved successfully</Text>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },

  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    padding: 16, borderBottomWidth: 1, borderBottomColor: C.border,
  },
  title:        { fontSize: 18, fontFamily: FONT.semiBold, color: C.text },
  closeBtn:     { width: 32, height: 32, borderRadius: 16, backgroundColor: C.surfaceHigh, alignItems: 'center', justifyContent: 'center' },
  closeBtnText: { fontSize: 14, color: C.textSub, fontFamily: FONT.semiBold },

  subHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    padding: 16, borderBottomWidth: 1, borderBottomColor: C.border,
  },
  subHeaderTitle: { flex: 1, fontSize: 16, fontFamily: FONT.semiBold, color: C.text, textAlign: 'center', marginHorizontal: 8 },
  backBtn:     { paddingHorizontal: 4, paddingVertical: 4 },
  backBtnText: { fontSize: 16, color: C.primary, fontFamily: FONT.semiBold },

  countRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 12, paddingVertical: 10,
    borderBottomWidth: 1, borderBottomColor: C.border,
  },
  countText: { fontSize: 12, color: C.textMuted, fontFamily: FONT.regular },

  addRow: {
    flexDirection: 'row', gap: 8, alignItems: 'center',
    paddingHorizontal: 12, paddingVertical: 10,
    borderBottomWidth: 1, borderBottomColor: C.border,
  },
  addInput: {
    flex: 1, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border,
    borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9,
    color: C.text, fontFamily: FONT.regular, fontSize: 14,
  },
  addBtn: {
    paddingHorizontal: 14, paddingVertical: 7, borderRadius: 10,
    backgroundColor: C.primary, alignItems: 'center', justifyContent: 'center',
  },
  addBtnText:       { color: C.bg, fontSize: 13, fontFamily: FONT.bold },
  cancelAddBtn:     { paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10, backgroundColor: C.surfaceHigh },
  cancelAddBtnText: { fontSize: 13, color: C.textSub, fontFamily: FONT.medium },

  listContent: { padding: 8 },
  dropLine: { height: 2, backgroundColor: C.primary, marginHorizontal: 8, borderRadius: 1 },

  row: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingVertical: 8, paddingRight: 8,
    borderBottomWidth: 1, borderBottomColor: C.border, minHeight: ROW_H,
  },
  dragHandle:     { width: 44, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  dragHandleIcon: { fontSize: 24, color: C.textMuted, fontFamily: FONT.bold, letterSpacing: 1 },

  nameWrap:  { flex: 1, justifyContent: 'center' },
  catName:   { fontSize: 15, color: C.text, fontFamily: FONT.semiBold },
  catMeta:   { fontSize: 11, color: C.textMuted, fontFamily: FONT.regular, marginTop: 2 },
  nameInput: {
    backgroundColor: C.surface, borderWidth: 1, borderColor: C.primary,
    borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6,
    color: C.text, fontFamily: FONT.semiBold, fontSize: 15,
  },

  actions:      { flexDirection: 'row', gap: 4, alignItems: 'center' },
  actionBtn:    { paddingHorizontal: 8, paddingVertical: 5, borderRadius: 7, backgroundColor: C.surfaceHigh },
  actionEdit:   { fontSize: 12, color: C.primary, fontFamily: FONT.medium },
  actionSave:   { fontSize: 12, color: C.accent,  fontFamily: FONT.medium },
  actionCancel: { fontSize: 12, color: C.textSub, fontFamily: FONT.medium },
  actionDelete: { fontSize: 12, color: C.error,   fontFamily: FONT.medium },
  actionMove:   { fontSize: 12, color: C.textSub, fontFamily: FONT.medium },

  movePicker: {
    marginHorizontal: 8, marginBottom: 4, marginTop: 2,
    backgroundColor: C.surface, borderRadius: 10,
    borderWidth: 1, borderColor: C.border, overflow: 'hidden',
  },
  movePickerLabel:      { fontSize: 10, color: C.textMuted, fontFamily: FONT.semiBold, padding: 10, textTransform: 'uppercase', letterSpacing: 1 },
  movePickerOption:     { paddingHorizontal: 14, paddingVertical: 11, borderTopWidth: 1, borderTopColor: C.border },
  movePickerOptionText: { fontSize: 14, color: C.text, fontFamily: FONT.medium },

  itemInfo: {
    flex: 1, paddingVertical: 8, paddingRight: 4,
    minHeight: ROW_H, justifyContent: 'center',
    borderBottomWidth: 1, borderBottomColor: C.border,
  },
  itemName: { fontSize: 14, color: C.text, fontFamily: FONT.semiBold },

  centeredMsg:  { alignItems: 'center', padding: 32, gap: 10 },
  centeredText: { fontSize: 14, color: C.textMuted, fontFamily: FONT.regular, textAlign: 'center' },

  footer:      { padding: 16, borderTopWidth: 1, borderTopColor: C.border },
  saveBtn:     { paddingVertical: 13, borderRadius: 12, backgroundColor: C.primary, alignItems: 'center' },
  saveBtnText: { color: C.bg, fontSize: 15, fontFamily: FONT.bold },
  btnDisabled: { opacity: 0.5 },

  toast: {
    position: 'absolute', bottom: 90, alignSelf: 'center',
    backgroundColor: C.primary, borderRadius: 24,
    paddingHorizontal: 22, paddingVertical: 11,
    shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 }, elevation: 10,
  },
  toastText: { color: C.bg, fontSize: 14, fontFamily: FONT.bold },
});

import React, { useState, useRef } from 'react';
import {
  View, Text, ScrollView, StyleSheet,
  TextInput, Modal, ActivityIndicator, Pressable, useWindowDimensions,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Touchable } from '../../components/ui/Touchable';
import {
  useSopVersionsWithAssignments,
  useCreateSopVersion,
  useRenameSopVersion,
  useDeleteSopVersion,
  useDuplicateSopVersion,
  useSetSopVersionAssignments,
  useSopCategories,
  useUpdateSopTitleCategory,
  useDeleteSop,
  type SopVersionWithAssignments,
} from '../../services/sopService';
import { usePositions } from '../../services/positionService';
import { useCompanyLocations } from '../company/useCompanyLocations';
import type { LocationCode } from '../../types/menu';
import { Button } from '../../components/ui/Button';
import { showAppAlert } from '../../components/ui/AppAlert';
import { C, FONT } from '../../constants/theme';

interface SopVersionsScreenProps {
  sopId: string;
  sopTitle: string;
  sopCategoryId: string;
}

interface MenuAnchor { x: number; y: number; width: number; height: number }

export function SopVersionsScreen({ sopId, sopTitle, sopCategoryId }: SopVersionsScreenProps) {
  const router = useRouter();
  const { data: versions = [], isLoading } = useSopVersionsWithAssignments(sopId);
  const { data: allPositions = [] } = usePositions();
  const { nameOf } = useCompanyLocations();
  const { data: categories = [] } = useSopCategories();

  const createVersion    = useCreateSopVersion();
  const renameVersion    = useRenameSopVersion();
  const deleteVersion    = useDeleteSopVersion();
  const deleteSop        = useDeleteSop();
  const duplicateVersion = useDuplicateSopVersion();
  const setAssignments   = useSetSopVersionAssignments();
  const updateTitleCat   = useUpdateSopTitleCategory();

  const [showNewModal, setShowNewModal]       = useState(false);
  const [newVersionName, setNewVersionName]   = useState('');
  const [renamingId, setRenamingId]           = useState<string | null>(null);
  const [renameDraft, setRenameDraft]         = useState('');
  const [assigning, setAssigning] = useState<{ version: SopVersionWithAssignments; anchor: MenuAnchor } | null>(null);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft]     = useState(sopTitle);
  const [catAnchor, setCatAnchor]       = useState<MenuAnchor | null>(null);
  const catBtnRef = useRef<React.ElementRef<typeof Touchable>>(null);

  const currentCategory = categories.find((c) => c.id === sopCategoryId);

  const handleSaveTitle = async () => {
    const title = titleDraft.trim();
    if (!title || title === sopTitle) { setEditingTitle(false); setTitleDraft(sopTitle); return; }
    try {
      await updateTitleCat.mutateAsync({ sopId, title, categoryId: sopCategoryId });
      setEditingTitle(false);
    } catch (e) {
      showAppAlert('Error', (e as Error).message);
    }
  };

  const handleChangeCategory = async (categoryId: string) => {
    setCatAnchor(null);
    if (categoryId === sopCategoryId) return;
    try {
      await updateTitleCat.mutateAsync({ sopId, title: sopTitle, categoryId });
    } catch (e) {
      showAppAlert('Error', (e as Error).message);
    }
  };

  const handleAddVersion = async () => {
    const name = newVersionName.trim();
    if (!name) return;
    try {
      await createVersion.mutateAsync({ sopId, name });
      setNewVersionName('');
      setShowNewModal(false);
    } catch (e) {
      showAppAlert('Error', (e as Error).message);
    }
  };

  const handleRename = async (versionId: string) => {
    const name = renameDraft.trim();
    if (!name) return;
    try {
      await renameVersion.mutateAsync({ versionId, name, sopId });
      setRenamingId(null);
    } catch (e) {
      showAppAlert('Error', (e as Error).message);
    }
  };

  const handleDelete = (v: SopVersionWithAssignments) => {
    // Deleting the only remaining version would leave the SOP with nothing to
    // show, so offer to delete the whole SOP instead.
    const isLastVersion = versions.length === 1;

    const doDelete = async () => {
      try {
        if (isLastVersion) {
          await deleteSop.mutateAsync({ sopId });
          router.back();
        } else {
          await deleteVersion.mutateAsync({ versionId: v.versionId, sopId });
        }
      } catch (e) {
        showAppAlert('Error', (e as Error).message);
      }
    };

    const message = isLastVersion
      ? `"${v.versionName}" is the only version of "${sopTitle}" — there'd be nothing left to show. Delete the whole SOP instead?`
      : `Delete "${v.versionName}"? This cannot be undone.`;
    const confirmLabel = isLastVersion ? 'Delete SOP' : 'Delete';

    showAppAlert(isLastVersion ? 'Delete whole SOP?' : 'Delete version', message, [
      { text: confirmLabel, style: 'destructive', onPress: () => void doDelete() },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const handleDuplicate = async (v: SopVersionWithAssignments) => {
    try {
      await duplicateVersion.mutateAsync({ versionId: v.versionId, sopId });
    } catch (e) {
      showAppAlert('Error', (e as Error).message);
    }
  };

  const getPositionName = (code: string, loc?: string) => {
    if (code === 'all') return 'All Positions';
    const atLoc = loc ? allPositions.find((p) => p.location === loc && p.code === code) : undefined;
    return (atLoc ?? allPositions.find((p) => p.code === code))?.name ?? code;
  };

  // Group by location (the dimension that actually varies day to day) and
  // only call out positions when a location is restricted to fewer than all
  // of them — the common "every location, all positions" case reads as a
  // bare location list with zero boilerplate.
  const accessSummary = (assignments: Array<{ location: string; position: string }>): string => {
    const byLocation = new Map<string, string[]>();
    for (const a of assignments) {
      const locLabel = nameOf(a.location);
      const posLabel = getPositionName(a.position, a.location);
      const positions = byLocation.get(locLabel) ?? [];
      positions.push(posLabel);
      byLocation.set(locLabel, positions);
    }
    return [...byLocation.entries()]
      .map(([locLabel, positions]) => {
        const isAllOnly = positions.length === 1 && positions[0] === 'All Positions';
        return isAllOnly ? locLabel : `${locLabel} (${positions.join(', ')})`;
      })
      .join(', ');
  };

  const { width: screenW } = useWindowDimensions();
  const CATEGORY_MENU_WIDTH = 200;
  const categoryMenuPosition = catAnchor
    ? {
        top: catAnchor.y + catAnchor.height + 4,
        left: Math.max(8, Math.min(catAnchor.x, screenW - CATEGORY_MENU_WIDTH - 8)),
      }
    : null;

  if (isLoading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={C.primary} />
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <ScrollView contentContainerStyle={styles.content}>
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.headerText}>
            {editingTitle ? (
              <View style={styles.titleEditRow}>
                <TextInput
                  style={styles.titleInput}
                  value={titleDraft}
                  onChangeText={setTitleDraft}
                  autoFocus
                  returnKeyType="done"
                  onSubmitEditing={() => void handleSaveTitle()}
                  placeholderTextColor={C.textMuted}
                />
                <Touchable style={styles.smallBtnPrimary} onPress={() => void handleSaveTitle()}>
                  <Text style={styles.smallBtnPrimaryText}>Save</Text>
                </Touchable>
                <Touchable style={styles.smallBtnGhost} onPress={() => { setEditingTitle(false); setTitleDraft(sopTitle); }}>
                  <Text style={styles.smallBtnGhostText}>Cancel</Text>
                </Touchable>
              </View>
            ) : (
              <Touchable
                style={styles.titleRow}
                feedback="tint"
                onPress={() => { setTitleDraft(sopTitle); setEditingTitle(true); }}
              >
                <Text style={styles.sopTitle} numberOfLines={2}>{sopTitle}</Text>
                <Text style={styles.titleEditIcon}>✎</Text>
              </Touchable>
            )}
            <Touchable
              ref={catBtnRef}
              style={styles.categoryChip}
              onPress={() => {
                catBtnRef.current?.measureInWindow((x, y, width, height) => setCatAnchor({ x, y, width, height }));
              }}
            >
              <Text style={styles.categoryChipText}>{currentCategory?.name ?? 'No category'}</Text>
              <Text style={styles.categoryChipChevron}>▾</Text>
            </Touchable>
          </View>
          <Button
            label="+ Add Version"
            onPress={() => { setNewVersionName(''); setShowNewModal(true); }}
            style={styles.addVersionBtn}
          />
        </View>

        {versions.length === 0 && (
          <Text style={styles.emptyNote}>No versions yet. Add one to start editing.</Text>
        )}

        {versions.map((v) => (
          <View key={v.versionId} style={styles.card}>
            {/* Version name + rename */}
            {renamingId === v.versionId ? (
              <View style={styles.renameRow}>
                <TextInput
                  style={styles.renameInput}
                  value={renameDraft}
                  onChangeText={setRenameDraft}
                  autoFocus
                  returnKeyType="done"
                  onSubmitEditing={() => void handleRename(v.versionId)}
                  placeholderTextColor={C.textMuted}
                />
                <Touchable style={styles.smallBtnPrimary} onPress={() => void handleRename(v.versionId)}>
                  <Text style={styles.smallBtnPrimaryText}>Save</Text>
                </Touchable>
                <Touchable style={styles.smallBtnGhost} onPress={() => setRenamingId(null)}>
                  <Text style={styles.smallBtnGhostText}>Cancel</Text>
                </Touchable>
              </View>
            ) : (
              <View style={styles.nameRow}>
                <Text style={styles.versionName}>{v.versionName}</Text>
                <Touchable
                  style={styles.iconBtn}
                  onPress={() => { setRenameDraft(v.versionName); setRenamingId(v.versionId); }}
                >
                  <Text style={styles.iconBtnText}>✎</Text>
                </Touchable>
                <Text style={styles.updatedAt}>
                  Updated {new Date(v.updatedAt).toLocaleDateString()}
                </Text>
              </View>
            )}

            {/* Access — single trigger opens the checkbox popover */}
            <AccessRowTrigger onOpen={(anchor) => setAssigning({ version: v, anchor })}>
              <Text style={v.assignments.length === 0 ? styles.accessEmpty : styles.accessLine} numberOfLines={2}>
                {v.assignments.length === 0 ? 'No locations assigned' : accessSummary(v.assignments)}
              </Text>
              <Text style={styles.manageAccessText}>Manage access ›</Text>
            </AccessRowTrigger>

            {/* Action buttons */}
            <View style={styles.actionRow}>
              <Button
                label="Edit Content"
                variant="primary"
                onPress={() => router.push(`/sop/edit/${v.versionId}` as never)}
                style={styles.actionBtn}
              />
              <Button
                label="Copy"
                variant="secondary"
                onPress={() => void handleDuplicate(v)}
                style={styles.actionBtn}
              />
              <Button
                label="Delete"
                variant="danger"
                onPress={() => handleDelete(v)}
                style={styles.actionBtn}
              />
            </View>
          </View>
        ))}

        <View style={{ height: 40 }} />
      </ScrollView>

      {/* New Version Modal */}
      <Modal visible={showNewModal} transparent animationType="fade" onRequestClose={() => setShowNewModal(false)}>
        <Touchable feedback={false} style={styles.modalBackdrop} onPress={() => setShowNewModal(false)}>
          <Touchable feedback={false} style={styles.modalCard}>
            <Text style={styles.modalTitle}>New Version</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="Version name (e.g. FOH Version)"
              placeholderTextColor={C.textMuted}
              value={newVersionName}
              onChangeText={setNewVersionName}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={() => void handleAddVersion()}
            />
            <View style={styles.modalBtns}>
              <Button
                label="Create"
                variant="primary"
                feedback="tint"
                onPress={() => void handleAddVersion()}
                disabled={!newVersionName.trim() || createVersion.isPending}
                loading={createVersion.isPending}
                style={styles.modalBtnFlex}
              />
              <Button
                label="Cancel"
                variant="ghost"
                feedback="tint"
                onPress={() => setShowNewModal(false)}
                style={styles.modalBtnFlex}
              />
            </View>
          </Touchable>
        </Touchable>
      </Modal>

      {/* Category popover */}
      {catAnchor && categoryMenuPosition && (
        <Modal visible transparent animationType="fade" onRequestClose={() => setCatAnchor(null)}>
          <View style={styles.popoverRoot}>
            <Pressable style={StyleSheet.absoluteFill} onPress={() => setCatAnchor(null)} />
            <View style={[styles.categoryMenu, categoryMenuPosition, { width: CATEGORY_MENU_WIDTH }]}>
              <ScrollView style={styles.categoryMenuScroll} keyboardShouldPersistTaps="handled">
                {categories.map((cat) => (
                  <Touchable
                    key={cat.id}
                    style={styles.categoryMenuItem}
                    feedback="tint"
                    onPress={() => void handleChangeCategory(cat.id)}
                  >
                    <Text style={[styles.categoryMenuItemText, cat.id === sopCategoryId && styles.categoryMenuItemTextActive]}>
                      {cat.name}
                    </Text>
                    {cat.id === sopCategoryId && <Text style={styles.categoryMenuCheck}>✓</Text>}
                  </Touchable>
                ))}
              </ScrollView>
            </View>
          </View>
        </Modal>
      )}

      {/* Access popover */}
      {assigning && (
        <AssignAccessPopover
          version={assigning.version}
          anchor={assigning.anchor}
          allVersions={versions}
          allPositions={allPositions}
          onClose={() => setAssigning(null)}
          onSave={async (assignmentsToSave) => {
            try {
              await setAssignments.mutateAsync({ versionId: assigning.version.versionId, sopId, assignments: assignmentsToSave });
              setAssigning(null);
            } catch (e) {
              showAppAlert('Error', (e as Error).message);
            }
          }}
        />
      )}
    </View>
  );
}

// ── Access row trigger (measures its own position to anchor the popover) ─────

function AccessRowTrigger({ children, onOpen }: { children: React.ReactNode; onOpen: (anchor: MenuAnchor) => void }) {
  const ref = useRef<React.ElementRef<typeof Touchable>>(null);
  return (
    <Touchable
      ref={ref}
      style={styles.accessRow}
      feedback="tint"
      onPress={() => ref.current?.measureInWindow((x, y, width, height) => onOpen({ x, y, width, height }))}
    >
      {children}
    </Touchable>
  );
}

// ── Access popover (Notion-style checkboxes, replaces the full-screen modal) ─

interface AssignAccessPopoverProps {
  version: SopVersionWithAssignments;
  anchor: MenuAnchor;
  allVersions: SopVersionWithAssignments[];
  allPositions: Array<{ location: string; code: string; name: string }>;
  onClose: () => void;
  onSave: (assignments: Array<{ location: string; position: string }>) => Promise<void>;
}

function AssignAccessPopover({
  version, anchor, allVersions, allPositions, onClose, onSave,
}: AssignAccessPopoverProps) {
  const { width: screenW, height: screenH } = useWindowDimensions();
  const { codes: allLocations, nameOf } = useCompanyLocations();

  // Build initial set from current assignments
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(version.assignments.map((a) => `${a.location}:${a.position}`)),
  );
  const [saving, setSaving] = useState(false);

  // Build blocked keys from OTHER versions of this SOP.
  // 'all' is a wildcard: another version holding (loc, 'all') blocks the whole
  // location; any specific position held elsewhere blocks 'all' at that location.
  const blockedKeys = new Set<string>();
  const blockedLocs = new Set<string>();
  const partialLocs = new Set<string>();
  for (const v of allVersions) {
    if (v.versionId === version.versionId) continue;
    for (const a of v.assignments) {
      blockedKeys.add(`${a.location}:${a.position}`);
      if (a.position === 'all') blockedLocs.add(a.location);
      else partialLocs.add(a.location);
    }
  }

  const isKeyBlocked = (loc: string, pos: string) => {
    if (blockedLocs.has(loc)) return true;
    if (pos === 'all') return partialLocs.has(loc);
    return blockedKeys.has(`${loc}:${pos}`);
  };

  const toggle = (loc: string, pos: string) => {
    if (isKeyBlocked(loc, pos)) return;
    const key = `${loc}:${pos}`;
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) { next.delete(key); return next; }
      if (pos === 'all') {
        // Wildcard replaces any specific positions at this location
        for (const k of [...next]) if (k.startsWith(`${loc}:`)) next.delete(k);
      } else {
        next.delete(`${loc}:all`);
      }
      next.add(key);
      return next;
    });
  };

  const handleSave = async () => {
    setSaving(true);
    const assignmentsToSave = [...selected].map((key) => {
      const [location, position] = key.split(':') as [string, string];
      return { location, position };
    });
    await onSave(assignmentsToSave);
    setSaving(false);
  };

  const POPOVER_WIDTH = 300;
  const MARGIN = 8;
  let left = anchor.x;
  if (left + POPOVER_WIDTH > screenW - MARGIN) left = screenW - POPOVER_WIDTH - MARGIN;
  left = Math.max(MARGIN, left);

  const spaceBelow = screenH - anchor.y - anchor.height - MARGIN;
  const spaceAbove = anchor.y - MARGIN;
  const openBelow = spaceBelow >= spaceAbove;
  const maxHeight = Math.max(260, (openBelow ? spaceBelow : spaceAbove) - MARGIN);
  const positionStyle = openBelow
    ? { top: anchor.y + anchor.height + 4, left }
    : { bottom: screenH - anchor.y + 4, left };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.popoverRoot}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[styles.accessPopover, positionStyle, { width: POPOVER_WIDTH, maxHeight }]}>
          <Text style={styles.accessPopoverTitle} numberOfLines={1}>Manage access</Text>
          <ScrollView keyboardShouldPersistTaps="handled">
            {allLocations.map((loc) => {
              const allKey = `${loc}:all`;
              const allSelected = selected.has(allKey);
              const allBlocked = isKeyBlocked(loc, 'all');
              return (
                <View key={loc} style={styles.accessLocBlock}>
                  <Touchable
                    style={styles.checkboxRow}
                    feedback="outline"
                    onPress={() => toggle(loc, 'all')}
                    disabled={allBlocked}
                  >
                    <View style={[styles.checkboxSmall, allSelected && styles.checkboxSmallChecked, allBlocked && styles.checkboxSmallBlocked]}>
                      {allSelected && <Text style={styles.checkboxSmallMark}>✓</Text>}
                    </View>
                    <Text style={[styles.accessLocLabel, allBlocked && styles.accessTextBlocked]}>
                      {nameOf(loc)} — All positions
                    </Text>
                  </Touchable>
                  {allPositions.filter((p) => p.location === loc).map((pos) => {
                    const key = `${loc}:${pos.code}`;
                    const isSelected = selected.has(key);
                    const isBlocked = isKeyBlocked(loc, pos.code) || allSelected;
                    return (
                      <Touchable
                        key={key}
                        style={[styles.checkboxRow, styles.checkboxRowIndented]}
                        feedback="outline"
                        onPress={() => toggle(loc, pos.code)}
                        disabled={isBlocked}
                      >
                        <View style={[styles.checkboxSmall, isSelected && styles.checkboxSmallChecked, isBlocked && styles.checkboxSmallBlocked]}>
                          {isSelected && <Text style={styles.checkboxSmallMark}>✓</Text>}
                        </View>
                        <Text style={[styles.accessPosLabel, isBlocked && styles.accessTextBlocked]}>
                          {pos.name}
                        </Text>
                      </Touchable>
                    );
                  })}
                </View>
              );
            })}
            <View style={{ height: 4 }} />
          </ScrollView>
          <View style={styles.accessPopoverFooter}>
            <Button
              label="Save"
              feedback="tint"
              onPress={() => void handleSave()}
              disabled={saving}
              loading={saving}
              style={styles.accessSaveBtn}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  root:    { flex: 1, backgroundColor: C.bg },
  center:  { flex: 1, alignItems: 'center', justifyContent: 'center' },
  content: { padding: 16, paddingBottom: 40, maxWidth: 800, width: '100%', alignSelf: 'center' },

  header: {
    flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between',
    marginBottom: 20, gap: 12,
  },
  headerText: { flex: 1, gap: 8 },
  addVersionBtn: { alignSelf: 'flex-start', minHeight: 40, paddingVertical: 10, paddingHorizontal: 16 },

  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sopTitle: { fontSize: 20, fontFamily: FONT.extraBold, color: C.text, lineHeight: 26, letterSpacing: -0.3 },
  titleEditIcon: { fontSize: 13, color: C.textMuted },

  titleEditRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  titleInput: {
    flex: 1, backgroundColor: C.surface, borderWidth: 1, borderColor: C.primary,
    borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7,
    color: C.text, fontFamily: FONT.bold, fontSize: 17,
  },

  categoryChip: {
    flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start',
    backgroundColor: C.surface, borderWidth: 1, borderColor: C.border,
    borderRadius: 7, paddingHorizontal: 10, paddingVertical: 5,
  },
  categoryChipText:    { fontSize: 12, color: C.textSub, fontFamily: FONT.semiBold },
  categoryChipChevron: { fontSize: 9, color: C.textMuted },

  categoryMenu: {
    position: 'absolute',
    backgroundColor: C.surface, borderRadius: 10, borderWidth: 1, borderColor: C.border,
    paddingVertical: 4,
    shadowColor: '#000', shadowOpacity: 0.16, shadowRadius: 14, shadowOffset: { width: 0, height: 6 }, elevation: 10,
  },
  categoryMenuScroll: { maxHeight: 280 },
  categoryMenuItem: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 14, paddingVertical: 9,
  },
  categoryMenuItemText:       { fontSize: 13.5, color: C.text, fontFamily: FONT.medium },
  categoryMenuItemTextActive: { color: C.primary, fontFamily: FONT.bold },
  categoryMenuCheck:          { fontSize: 12, color: C.primary, fontFamily: FONT.bold },

  emptyNote: {
    color: C.textMuted, fontFamily: FONT.regular, fontSize: 14,
    textAlign: 'center', marginTop: 40, lineHeight: 20,
  },

  card: {
    backgroundColor: C.surface, borderRadius: 12,
    borderWidth: 1, borderColor: C.border,
    padding: 14, marginBottom: 10,
  },

  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 10 },
  versionName: { fontSize: 15, fontFamily: FONT.bold, color: C.text },
  iconBtn:     { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  iconBtnText: { fontSize: 12, color: C.textMuted },
  updatedAt:   { flex: 1, fontSize: 11, color: C.textMuted, fontFamily: FONT.regular, textAlign: 'right' },

  renameRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  renameInput: {
    flex: 1, backgroundColor: C.bg, borderWidth: 1, borderColor: C.primary,
    borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6,
    color: C.text, fontFamily: FONT.regular, fontSize: 14,
  },
  smallBtnPrimary:     { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: C.primary },
  smallBtnPrimaryText: { color: C.bg, fontSize: 13, fontFamily: FONT.bold },
  smallBtnGhost:       { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: C.surfaceHigh },
  smallBtnGhostText:   { fontSize: 13, color: C.textSub, fontFamily: FONT.medium },

  accessRow: {
    borderTopWidth: 1, borderTopColor: C.border,
    paddingTop: 10, marginBottom: 10, gap: 4,
  },
  accessLine:  { fontSize: 12.5, fontFamily: FONT.regular, color: C.textSub, lineHeight: 18 },
  accessEmpty: { fontSize: 12, color: C.textMuted, fontFamily: FONT.regular },
  manageAccessText: { fontSize: 12, color: C.primary, fontFamily: FONT.semiBold },

  actionRow: { flexDirection: 'row', gap: 8 },
  actionBtn: { flex: 1, minHeight: 38, paddingVertical: 9, paddingHorizontal: 10 },

  // New version modal
  modalBackdrop: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center', alignItems: 'center', padding: 24,
  },
  modalCard: {
    backgroundColor: C.surface, borderRadius: 16,
    borderWidth: 1, borderColor: C.border,
    padding: 22, width: '100%', maxWidth: 400,
  },
  modalTitle: { fontSize: 16, fontFamily: FONT.bold, color: C.text, marginBottom: 14, textAlign: 'center' },
  modalInput: {
    backgroundColor: C.bg, borderWidth: 1, borderColor: C.border,
    borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12,
    color: C.text, fontFamily: FONT.regular, fontSize: 15, marginBottom: 14,
  },
  modalBtns:     { flexDirection: 'row', gap: 10 },
  modalBtnFlex:  { flex: 1, minHeight: 44, paddingVertical: 11 },

  // Access popover
  popoverRoot: { flex: 1 },
  accessPopover: {
    position: 'absolute',
    backgroundColor: C.surface, borderRadius: 12, borderWidth: 1, borderColor: C.border,
    padding: 12,
    shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 16, shadowOffset: { width: 0, height: 6 }, elevation: 12,
  },
  accessPopoverTitle: { fontSize: 12.5, fontFamily: FONT.bold, color: C.text, marginBottom: 8 },
  accessLocBlock: { marginBottom: 6 },
  checkboxRow: {
    flexDirection: 'row', alignItems: 'center', gap: 9,
    paddingVertical: 6, paddingHorizontal: 6, marginHorizontal: -6, borderRadius: 7,
  },
  checkboxRowIndented: { paddingLeft: 26 },
  checkboxSmall: {
    width: 17, height: 17, borderRadius: 4, borderWidth: 1.5, borderColor: C.borderBright,
    alignItems: 'center', justifyContent: 'center',
  },
  checkboxSmallChecked: { backgroundColor: C.primary, borderColor: C.primary },
  checkboxSmallBlocked: { opacity: 0.4 },
  checkboxSmallMark: { fontSize: 11, color: C.bg, fontFamily: FONT.bold },
  accessLocLabel:  { fontSize: 13, color: C.text, fontFamily: FONT.semiBold },
  accessPosLabel:  { fontSize: 12.5, color: C.textSub, fontFamily: FONT.regular },
  accessTextBlocked: { color: C.textMuted },
  accessPopoverFooter: { marginTop: 6, paddingTop: 10, borderTopWidth: 1, borderTopColor: C.border },
  accessSaveBtn: { minHeight: 40, paddingVertical: 10 },
});

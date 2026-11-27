import React, { useState } from 'react';
import {
  View, Text, TextInput, ScrollView,
  Modal, StyleSheet, ActivityIndicator,
} from 'react-native';
import { Touchable } from '../../components/ui/Touchable';
import {
  usePositions, useCreatePosition, useRenamePosition, useDeletePosition,
} from '../../services/positionService';
import { useCompanyLocations } from '../company/useCompanyLocations';
import type { LocationCode } from '../../types/menu';
import { showAppAlert } from '../../components/ui/AppAlert';
import { C, FONT } from '../../constants/theme';

interface PositionManagementModalProps {
  visible: boolean;
  onClose: () => void;
}

export function PositionManagementModal({ visible, onClose }: PositionManagementModalProps) {
  const { data: positions = [], isLoading } = usePositions();
  const { codes: allLocations, nameOf } = useCompanyLocations();

  const createPosition = useCreatePosition();
  const renamePosition = useRenamePosition();
  const deletePosition = useDeletePosition();

  const [expandedLoc,  setExpandedLoc]  = useState<LocationCode | null>(null);
  const [renamingKey,  setRenamingKey]  = useState<string | null>(null); // `${loc}:${code}`
  const [renameDraft,  setRenameDraft]  = useState('');
  const [addingLoc,    setAddingLoc]    = useState<LocationCode | null>(null);
  const [newName,      setNewName]      = useState('');

  const positionsAt = (loc: LocationCode) => positions.filter((p) => p.location === loc);

  const toggleLocation = (loc: LocationCode) => {
    setExpandedLoc((prev) => (prev === loc ? null : loc));
    setRenamingKey(null);
    setAddingLoc(null);
    setNewName('');
  };

  const handleRename = async (loc: LocationCode, code: string) => {
    const name = renameDraft.trim();
    if (!name) return;
    try {
      await renamePosition.mutateAsync({ location: loc, code, name });
      setRenamingKey(null);
    } catch (e) {
      showAppAlert('Error', (e as Error).message);
    }
  };

  const handleDelete = (loc: LocationCode, code: string, name: string) => {
    const doDelete = async () => {
      try {
        await deletePosition.mutateAsync({ location: loc, code });
      } catch (e) {
        showAppAlert('Error', (e as Error).message);
      }
    };
    showAppAlert('Remove Position', `Remove "${name}" from ${nameOf(loc)}?`, [
      { text: 'Remove', style: 'destructive', onPress: () => void doDelete() },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const handleCreate = async (loc: LocationCode) => {
    const name = newName.trim();
    if (!name) return;
    const code = name.toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, '');
    if (!code) { showAppAlert('Invalid name', 'Name must contain letters or numbers.'); return; }
    const exists = positionsAt(loc).some((p) => p.code === code);
    if (exists) { showAppAlert('Duplicate', `"${name}" already exists at ${nameOf(loc)}.`); return; }
    try {
      await createPosition.mutateAsync({ location: loc, code, name });
      setNewName('');
      setAddingLoc(null);
    } catch (e) {
      showAppAlert('Error', (e as Error).message);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={styles.root}>

        {/* Header */}
        <View style={styles.header}>
          <Text style={styles.headerTitle}>Position Management</Text>
          <Touchable feedback="tint" onPress={onClose} style={styles.closeBtn}>
            <Text style={styles.closeBtnText}>✕</Text>
          </Touchable>
        </View>

        {isLoading ? (
          <View style={styles.loading}>
            <ActivityIndicator color={C.primary} />
          </View>
        ) : (
          <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
            <Text style={styles.hint}>
              Each location has its own positions. Tap a location to manage them.
            </Text>

            {allLocations.map((loc) => {
              const isExpanded = expandedLoc === loc;
              const locPositions = positionsAt(loc);
              return (
                <View key={loc} style={styles.locCard}>
                  <Touchable feedback="tint" style={styles.locHeader} onPress={() => toggleLocation(loc)}>
                    <Text style={styles.locTitle}>{nameOf(loc)}</Text>
                    <View style={styles.locHeaderRight}>
                      <Text style={styles.locCount}>{locPositions.length}</Text>
                      <Text style={styles.locChevron}>{isExpanded ? '▾' : '›'}</Text>
                    </View>
                  </Touchable>

                  {isExpanded && (
                    <View style={styles.locBody}>
                      {locPositions.length === 0 && addingLoc !== loc && (
                        <Text style={styles.emptyText}>No positions yet.</Text>
                      )}

                      {locPositions.map((pos) => {
                        const key = `${loc}:${pos.code}`;
                        return (
                          <View key={pos.code} style={styles.posRow}>
                            {renamingKey === key ? (
                              <View style={styles.renameRow}>
                                <TextInput
                                  style={styles.renameInput}
                                  value={renameDraft}
                                  onChangeText={setRenameDraft}
                                  autoFocus
                                  returnKeyType="done"
                                  onSubmitEditing={() => void handleRename(loc, pos.code)}
                                  placeholderTextColor={C.textMuted}
                                />
                                <Touchable
                                  feedback="tint"
                                  style={[styles.saveBtn, (!renameDraft.trim() || renamePosition.isPending) && styles.btnDisabled]}
                                  onPress={() => void handleRename(loc, pos.code)}
                                  disabled={!renameDraft.trim() || renamePosition.isPending}
                                >
                                  {renamePosition.isPending
                                    ? <ActivityIndicator color="#fff" size="small" />
                                    : <Text style={styles.saveBtnText}>Save</Text>}
                                </Touchable>
                                <Touchable feedback="tint" style={styles.cancelBtn} onPress={() => setRenamingKey(null)}>
                                  <Text style={styles.cancelBtnText}>Cancel</Text>
                                </Touchable>
                              </View>
                            ) : (
                              <>
                                <Text style={styles.posName}>{pos.name}</Text>
                                <View style={styles.posActions}>
                                  <Touchable
                                    feedback="tint"
                                    style={styles.editBtn}
                                    onPress={() => { setRenameDraft(pos.name); setRenamingKey(key); }}
                                  >
                                    <Text style={styles.editBtnText}>Rename</Text>
                                  </Touchable>
                                  <Touchable
                                    feedback="tint"
                                    style={styles.removeBtn}
                                    onPress={() => handleDelete(loc, pos.code, pos.name)}
                                  >
                                    <Text style={styles.removeBtnText}>Remove</Text>
                                  </Touchable>
                                </View>
                              </>
                            )}
                          </View>
                        );
                      })}

                      {addingLoc === loc ? (
                        <View style={styles.addRow}>
                          <TextInput
                            style={styles.renameInput}
                            value={newName}
                            onChangeText={setNewName}
                            placeholder="Position name"
                            placeholderTextColor={C.textMuted}
                            autoFocus
                            returnKeyType="done"
                            onSubmitEditing={() => void handleCreate(loc)}
                          />
                          <Touchable
                            feedback="tint"
                            style={[styles.saveBtn, (!newName.trim() || createPosition.isPending) && styles.btnDisabled]}
                            onPress={() => void handleCreate(loc)}
                            disabled={!newName.trim() || createPosition.isPending}
                          >
                            {createPosition.isPending
                              ? <ActivityIndicator color="#fff" size="small" />
                              : <Text style={styles.saveBtnText}>Add</Text>}
                          </Touchable>
                          <Touchable feedback="tint" style={styles.cancelBtn} onPress={() => { setAddingLoc(null); setNewName(''); }}>
                            <Text style={styles.cancelBtnText}>Cancel</Text>
                          </Touchable>
                        </View>
                      ) : (
                        <Touchable
                          feedback="tint"
                          style={styles.addPositionBtn}
                          onPress={() => { setAddingLoc(loc); setNewName(''); setRenamingKey(null); }}
                        >
                          <Text style={styles.addPositionBtnText}>+ Add Position</Text>
                        </Touchable>
                      )}
                    </View>
                  )}
                </View>
              );
            })}
          </ScrollView>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root:   { flex: 1, backgroundColor: C.bg },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    padding: 16, borderBottomWidth: 1, borderBottomColor: C.border,
  },
  headerTitle:  { fontSize: 17, fontFamily: FONT.semiBold, color: C.text },
  closeBtn:     { width: 32, height: 32, borderRadius: 16, backgroundColor: C.surfaceHigh, alignItems: 'center', justifyContent: 'center' },
  closeBtnText: { fontSize: 14, color: C.textSub, fontFamily: FONT.semiBold },

  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },

  scroll:  { flex: 1 },
  content: { padding: 16, paddingBottom: 40 },

  hint: {
    fontSize: 13, color: C.textMuted, fontFamily: FONT.regular,
    lineHeight: 19, marginBottom: 16,
  },

  locCard: {
    backgroundColor: C.surface, borderRadius: 14,
    borderWidth: 1, borderColor: C.border,
    marginBottom: 10, overflow: 'hidden',
  },
  locHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 14,
  },
  locTitle:       { fontSize: 15, fontFamily: FONT.semiBold, color: C.text },
  locHeaderRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  locCount:       { fontSize: 13, fontFamily: FONT.medium, color: C.textMuted },
  locChevron:     { fontSize: 16, color: C.textMuted, width: 16, textAlign: 'center' },

  locBody: {
    borderTopWidth: 1, borderTopColor: C.border,
    paddingHorizontal: 16, paddingVertical: 8,
  },
  emptyText: { fontSize: 13, color: C.textMuted, fontFamily: FONT.regular, paddingVertical: 10 },

  posRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingVertical: 10,
  },
  posName:    { fontSize: 15, fontFamily: FONT.regular, color: C.text },
  posActions: { flexDirection: 'row', gap: 8 },
  editBtn:     { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, backgroundColor: C.surfaceHigh },
  editBtnText: { fontSize: 13, color: C.primary, fontFamily: FONT.medium },
  removeBtn:     { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, backgroundColor: C.surfaceHigh },
  removeBtnText: { fontSize: 13, color: C.error, fontFamily: FONT.medium },

  renameRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  addRow:    { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8 },
  renameInput: {
    flex: 1, backgroundColor: C.bg, borderWidth: 1, borderColor: C.primary,
    borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6,
    color: C.text, fontFamily: FONT.regular, fontSize: 14,
  },
  saveBtn:     { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: C.primary },
  saveBtnText: { color: '#fff', fontSize: 13, fontFamily: FONT.semiBold },
  cancelBtn:     { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: C.surfaceHigh },
  cancelBtnText: { fontSize: 13, color: C.textSub, fontFamily: FONT.medium },
  btnDisabled: { opacity: 0.5 },

  addPositionBtn: {
    borderWidth: 1, borderColor: C.border, borderStyle: 'dashed',
    borderRadius: 10, paddingVertical: 10, alignItems: 'center',
    marginVertical: 8,
  },
  addPositionBtnText: { fontSize: 13, color: C.primary, fontFamily: FONT.semiBold },
});

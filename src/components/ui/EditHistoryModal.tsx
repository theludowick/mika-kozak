import React from 'react';
import { View, Text, Modal, ScrollView, ActivityIndicator, StyleSheet } from 'react-native';
import { Touchable } from './Touchable';
import { useEditHistory, type EditHistoryEntityType } from '../../services/editHistoryService';
import { C, FONT } from '../../constants/theme';

interface EditHistoryModalProps {
  visible: boolean;
  entityType: EditHistoryEntityType;
  entityId: string | null;
  onClose: () => void;
}

const FIELD_LABELS: Record<string, string> = {
  name: 'Name',
  category: 'Category',
  sub_category: 'Sub-category',
  ingredients: 'Ingredients',
  description: 'Description',
  presentation: 'Presentation',
  takeout: 'Takeout notes',
  facts: 'Fun fact',
  upsell: 'Upsell',
  content: 'Content',
};

function truncate(value: string | null, max = 140): string {
  if (!value) return '(empty)';
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

function formatWhen(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** Admin-only view of the last 20 field-level edits for a menu item or SOP version — who changed what, and when. */
export function EditHistoryModal({
  visible,
  entityType,
  entityId,
  onClose,
}: EditHistoryModalProps) {
  const { data: entries, isLoading, isError, error } = useEditHistory(entityType, entityId);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <Text style={styles.title}>Edit History</Text>
          <Text style={styles.body}>Last {entries?.length ?? 0} of up to 20 changes kept.</Text>

          {isLoading ? (
            <View style={styles.loadingRow}>
              <ActivityIndicator color={C.primary} />
            </View>
          ) : isError ? (
            <Text style={styles.error}>{(error as Error).message}</Text>
          ) : !entries || entries.length === 0 ? (
            <Text style={styles.empty}>No edits logged yet.</Text>
          ) : (
            <ScrollView style={styles.list}>
              {entries.map((entry) => (
                <View key={entry.id} style={styles.entry}>
                  <Text style={styles.entryHeader}>
                    <Text style={styles.entryField}>
                      {FIELD_LABELS[entry.field] ?? entry.field}
                    </Text>
                    {' — '}
                    {entry.editedByName}
                    {' · '}
                    {formatWhen(entry.editedAt)}
                  </Text>
                  <Text style={styles.entryDiff} numberOfLines={3}>
                    {truncate(entry.oldValue)} {'→'} {truncate(entry.newValue)}
                  </Text>
                </View>
              ))}
            </ScrollView>
          )}

          <Touchable feedback="tint" style={styles.closeBtn} onPress={onClose}>
            <Text style={styles.closeBtnText}>Close</Text>
          </Touchable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    backgroundColor: C.surface,
    borderRadius: 20,
    padding: 24,
    width: '100%',
    maxWidth: 460,
    maxHeight: '80%',
    borderWidth: 1,
    borderColor: C.border,
  },
  title: { fontSize: 18, fontFamily: FONT.semiBold, color: C.text, marginBottom: 4 },
  body: { fontSize: 13, color: C.textSub, fontFamily: FONT.regular, marginBottom: 14 },

  loadingRow: { paddingVertical: 24, alignItems: 'center' },
  error: { fontSize: 13, color: C.error, fontFamily: FONT.regular, marginBottom: 14 },
  empty: { fontSize: 13, color: C.textSub, fontFamily: FONT.regular, marginBottom: 14 },

  list: { maxHeight: 380, marginBottom: 14 },
  entry: {
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  entryHeader: { fontSize: 12.5, color: C.textSub, fontFamily: FONT.regular, marginBottom: 4 },
  entryField: { fontFamily: FONT.semiBold, color: C.text },
  entryDiff: { fontSize: 13, color: C.text, fontFamily: FONT.regular, lineHeight: 19 },

  closeBtn: {
    paddingVertical: 13,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
  },
  closeBtnText: { color: C.textSub, fontSize: 15, fontFamily: FONT.medium },
});

import React from 'react';
import { View, Text, ScrollView, Modal, StyleSheet, ActivityIndicator } from 'react-native';
import { Touchable } from '../../components/ui/Touchable';
import { showAppAlert } from '../../components/ui/AppAlert';
import { C, FONT } from '../../constants/theme';
import {
  TRASH_DAYS,
  useDeleteForever,
  useDeleteLegacy,
  useRestoreItems,
  useRestoreLegacy,
  useTrash,
} from '../../services/trashService';

// Admin trash for menu items: restore a trashed dish exactly as it was, or
// delete it for good. Dishes left here for TRASH_DAYS are removed
// automatically. Older entries (trashed before restore was possible) only
// kept their text, so they come back as plain-text dishes.

const DAY_MS = 24 * 3600 * 1000;

function daysLeft(deletedAt: string): number {
  return Math.max(0, Math.ceil(TRASH_DAYS - (Date.now() - Date.parse(deletedAt)) / DAY_MS));
}

function when(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function TrashModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { data, isLoading, error } = useTrash();
  const restore = useRestoreItems();
  const purge = useDeleteForever();
  const restoreLegacy = useRestoreLegacy();
  const deleteLegacy = useDeleteLegacy();

  const fail = (e: unknown) => showAppAlert('Something went wrong', (e as Error).message);

  const confirmDelete = (name: string, run: () => void) =>
    showAppAlert(
      'Delete forever?',
      `“${name}” and its photos will be removed for good. This can’t be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete forever', style: 'destructive', onPress: run },
      ],
    );

  const items = data?.items ?? [];
  const legacy = data?.legacy ?? [];
  const busy =
    restore.isPending || purge.isPending || restoreLegacy.isPending || deleteLegacy.isPending;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View style={styles.root}>
        <View style={styles.header}>
          <Text style={styles.headerTitle}>Trash</Text>
          <Touchable feedback="tint" onPress={onClose} style={styles.closeBtn}>
            <Text style={styles.closeBtnText}>✕</Text>
          </Touchable>
        </View>

        {isLoading ? (
          <View style={styles.centered}>
            <ActivityIndicator color={C.primary} />
          </View>
        ) : error ? (
          <View style={styles.centered}>
            <Text style={styles.emptyText}>{(error as Error).message}</Text>
          </View>
        ) : items.length === 0 && legacy.length === 0 ? (
          <View style={styles.centered}>
            <Text style={styles.emptyText}>The trash is empty.</Text>
          </View>
        ) : (
          <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
            <Text style={styles.note}>
              Restoring brings a dish back exactly as it was — text, photos and training. Items are
              deleted for good after {TRASH_DAYS} days.
            </Text>

            {items.length > 0 && (
              <>
                <Text style={styles.groupLabel}>Menu items — {items.length}</Text>
                {items.map((item) => (
                  <View key={item.id} style={styles.card}>
                    <Text style={styles.name}>{item.name}</Text>
                    <Text style={styles.meta}>
                      {[
                        item.category,
                        item.photos ? `${item.photos} photo${item.photos === 1 ? '' : 's'}` : null,
                        `trashed ${when(item.deletedAt)}${item.deletedByName ? ` by ${item.deletedByName}` : ''}`,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                    <Text style={styles.meta}>
                      Deleted for good in {daysLeft(item.deletedAt)} day
                      {daysLeft(item.deletedAt) === 1 ? '' : 's'}
                    </Text>
                    <View style={styles.actions}>
                      <Touchable
                        feedback="tint"
                        disabled={busy}
                        onPress={() => restore.mutate([item.id], { onError: fail })}
                        style={styles.action}
                      >
                        <Text style={styles.actionText}>Restore</Text>
                      </Touchable>
                      <Touchable
                        feedback="tint"
                        disabled={busy}
                        onPress={() =>
                          confirmDelete(item.name, () => purge.mutate([item.id], { onError: fail }))
                        }
                        style={styles.action}
                      >
                        <Text style={styles.dangerText}>Delete forever</Text>
                      </Touchable>
                    </View>
                  </View>
                ))}
              </>
            )}

            {legacy.length > 0 && (
              <>
                <Text style={styles.groupLabel}>Older deleted items — {legacy.length}</Text>
                <Text style={styles.note}>
                  Trashed before full restore existed: only their text was kept, so they come back
                  without photos or formatting.
                </Text>
                {legacy.map((item) => (
                  <View key={item.id} style={styles.card}>
                    <Text style={styles.name}>{item.name}</Text>
                    <Text style={styles.meta}>
                      {[item.category, `trashed ${when(item.deletedAt)}`]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                    <View style={styles.actions}>
                      <Touchable
                        feedback="tint"
                        disabled={busy}
                        onPress={() => restoreLegacy.mutate(item.id, { onError: fail })}
                        style={styles.action}
                      >
                        <Text style={styles.actionText}>Restore as text</Text>
                      </Touchable>
                      <Touchable
                        feedback="tint"
                        disabled={busy}
                        onPress={() =>
                          confirmDelete(item.name, () =>
                            deleteLegacy.mutate(item.id, { onError: fail }),
                          )
                        }
                        style={styles.action}
                      >
                        <Text style={styles.dangerText}>Delete forever</Text>
                      </Touchable>
                    </View>
                  </View>
                ))}
              </>
            )}
          </ScrollView>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  headerTitle: { fontSize: 18, fontFamily: FONT.semiBold, color: C.text },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: C.surfaceHigh,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: { fontSize: 14, color: C.textSub, fontFamily: FONT.semiBold },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  emptyText: { fontSize: 14, color: C.textMuted, fontFamily: FONT.regular, textAlign: 'center' },
  scroll: { flex: 1 },
  content: { padding: 16, paddingBottom: 40, gap: 10 },
  note: { fontSize: 13, lineHeight: 18, color: C.textSub, fontFamily: FONT.medium },
  groupLabel: {
    fontSize: 10,
    letterSpacing: 2,
    textTransform: 'uppercase',
    color: C.textMuted,
    fontFamily: FONT.semiBold,
    marginTop: 8,
  },
  card: {
    backgroundColor: C.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.border,
    padding: 14,
    gap: 4,
  },
  name: { fontSize: 15, fontFamily: FONT.bold, color: C.text },
  meta: { fontSize: 12.5, fontFamily: FONT.regular, color: C.textSub },
  actions: { flexDirection: 'row', gap: 18, marginTop: 6 },
  action: { paddingVertical: 4, borderRadius: 6 },
  actionText: { fontSize: 14, fontFamily: FONT.semiBold, color: C.primary },
  dangerText: { fontSize: 14, fontFamily: FONT.semiBold, color: C.error },
});

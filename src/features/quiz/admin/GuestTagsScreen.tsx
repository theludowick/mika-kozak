import React, { useMemo, useState } from 'react';
import { View, Text, Modal, FlatList, StyleSheet, ActivityIndicator } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { Touchable } from '../../../components/ui/Touchable';
import { useAuth } from '../../auth/AuthContext';
import {
  useGuestTagAdminRows,
  saveGuestTags,
  suggestGuestTags,
  type GuestTagAdminRow,
} from '../../../services/guestTagsService';
import {
  ALLERGEN_TAGS,
  DIET_TAGS,
  EXCLUDED_CATEGORY,
  GUEST_TAG_LABELS,
  STYLE_TAGS,
  type GuestTag,
} from '../guestQuestions';
import { QUERY_KEYS } from '../../../constants/queryKeys';
import { C, FONT, LABEL } from '../../../constants/theme';

// Admin review of guest-needs tags. AI suggestions land as "to review"; an
// admin checks each against the recipe, fixes anything wrong and confirms.
// Only confirmed items feed "recommend for a guest" quiz questions.

type Filter = 'suggested' | 'untagged' | 'confirmed' | 'all';
const FILTER_LABELS: Record<Filter, string> = {
  suggested: 'To review',
  untagged: 'Untagged',
  confirmed: 'Confirmed',
  all: 'All',
};
const SUGGEST_BATCH = 20;

const TAG_GROUPS: { label: string; tags: readonly GuestTag[] }[] = [
  { label: 'Diet', tags: DIET_TAGS },
  { label: 'Contains', tags: ALLERGEN_TAGS },
  { label: 'Style', tags: STYLE_TAGS },
];

function sameTags(a: GuestTag[], b: GuestTag[]): boolean {
  return a.length === b.length && a.every((t) => b.includes(t));
}

function TagRow({ row, onSaved }: { row: GuestTagAdminRow; onSaved: () => void }) {
  const { user } = useAuth();
  const [tags, setTags] = useState<GuestTag[]>(row.tags ?? []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = !sameTags(tags, row.tags ?? []);
  const changedFromAi = row.suggestedTags ? !sameTags(tags, row.suggestedTags) : false;

  const toggle = (t: GuestTag) =>
    setTags((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]));

  const save = async () => {
    if (!user) return;
    setSaving(true);
    setError(null);
    try {
      await saveGuestTags(row, tags, true, user.id);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const canConfirm = row.status !== 'confirmed' || dirty;
  return (
    <View style={styles.row}>
      <View style={styles.rowHead}>
        <View style={{ flex: 1 }}>
          <Text style={styles.rowName}>{row.name}</Text>
          <Text style={styles.rowMeta}>
            {row.category}
            {row.status === 'confirmed' && !dirty ? '  ·  ✓ Confirmed' : ''}
            {changedFromAi ? '  ·  edited from AI suggestion' : ''}
          </Text>
        </View>
        {canConfirm && (
          <Touchable
            feedback="tint"
            style={[styles.confirmBtn, saving && styles.disabled]}
            onPress={() => void save()}
            disabled={saving}
            accessibilityRole="button"
          >
            {saving ? (
              <ActivityIndicator size="small" color={C.bg} />
            ) : (
              <Text style={styles.confirmText}>
                {row.status === 'confirmed' ? 'Save' : 'Confirm'}
              </Text>
            )}
          </Touchable>
        )}
      </View>
      {row.ingredientsText ? (
        <Text style={styles.ingredients} numberOfLines={3}>
          {row.ingredientsText}
        </Text>
      ) : null}
      {TAG_GROUPS.map((g) => (
        <View key={g.label} style={styles.group}>
          <Text style={styles.groupLabel}>{g.label}</Text>
          <View style={styles.chips}>
            {g.tags.map((t) => {
              const on = tags.includes(t);
              return (
                <Touchable
                  key={t}
                  feedback="tint"
                  style={[
                    styles.chip,
                    on && (g.label === 'Contains' ? styles.chipAllergen : styles.chipOn),
                  ]}
                  onPress={() => toggle(t)}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on }}
                  accessibilityLabel={`${g.label}: ${GUEST_TAG_LABELS[t]}`}
                >
                  <Text style={[styles.chipText, on && styles.chipTextOn]}>
                    {GUEST_TAG_LABELS[t]}
                  </Text>
                </Touchable>
              );
            })}
          </View>
        </View>
      ))}
      {error && <Text style={styles.error}>{error}</Text>}
    </View>
  );
}

export function GuestTagsScreen() {
  const { isAdmin } = useAuth();
  const queryClient = useQueryClient();
  const { data: rows, isLoading, error } = useGuestTagAdminRows(isAdmin);
  const [filter, setFilter] = useState<Filter | null>(null);
  const [progress, setProgress] = useState<string | null>(null);

  // Drinks and family packs never become guest questions — no point tagging them.
  const relevant = useMemo(
    () => (rows ?? []).filter((r) => !EXCLUDED_CATEGORY.test(r.category)),
    [rows],
  );
  const counts = useMemo(() => {
    const c: Record<Filter, number> = {
      suggested: 0,
      untagged: 0,
      confirmed: 0,
      all: relevant.length,
    };
    for (const r of relevant) c[r.status]++;
    return c;
  }, [relevant]);
  const activeFilter: Filter =
    filter ?? (counts.suggested > 0 ? 'suggested' : counts.untagged > 0 ? 'untagged' : 'all');
  const visible =
    activeFilter === 'all' ? relevant : relevant.filter((r) => r.status === activeFilter);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.guestTagsAdmin });
    void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.guestTagsConfirmed });
  };

  const suggestAll = async () => {
    const ids = relevant.filter((r) => r.status === 'untagged').map((r) => r.menuItemId);
    let done = 0;
    try {
      for (let i = 0; i < ids.length; i += SUGGEST_BATCH) {
        setProgress(`Suggesting… ${done}/${ids.length}`);
        const res = await suggestGuestTags(ids.slice(i, i + SUGGEST_BATCH));
        done += res.suggested;
      }
      setProgress(null);
      setFilter('suggested');
    } catch (e) {
      setProgress(`Stopped after ${done}: ${(e as Error).message}`);
    }
    refresh();
  };

  if (isLoading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color={C.primary} />
      </View>
    );
  }
  if (error) {
    return (
      <View style={styles.centered}>
        <Text style={styles.emptyText}>
          Couldn’t load guest tags. If this is a new setup, the database migration
          (032_menu_item_guest_tags) may not be applied yet.
        </Text>
      </View>
    );
  }

  const running = progress?.startsWith('Suggesting') ?? false;
  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Text style={styles.notice}>
          These tags become allergy and dietary quiz questions, so check each one against the
          recipe. Only confirmed items are used. Editing a menu item sends it back for review.
        </Text>
        <View style={styles.headerRow}>
          <Text style={styles.summary}>
            {counts.confirmed} confirmed · {counts.suggested} to review · {counts.untagged} untagged
          </Text>
          {counts.untagged > 0 && (
            <Touchable
              feedback="tint"
              style={[styles.suggestBtn, running && styles.disabled]}
              onPress={() => void suggestAll()}
              disabled={running}
              accessibilityRole="button"
            >
              <Text style={styles.suggestText}>Suggest with AI ({counts.untagged})</Text>
            </Touchable>
          )}
        </View>
        {progress && <Text style={styles.progress}>{progress}</Text>}
        <View style={styles.filters}>
          {(Object.keys(FILTER_LABELS) as Filter[]).map((f) => (
            <Touchable
              key={f}
              feedback="tint"
              style={[styles.filter, activeFilter === f && styles.filterOn]}
              onPress={() => setFilter(f)}
              accessibilityRole="tab"
              accessibilityState={{ selected: activeFilter === f }}
            >
              <Text style={[styles.filterText, activeFilter === f && styles.filterTextOn]}>
                {FILTER_LABELS[f]} {counts[f]}
              </Text>
            </Touchable>
          ))}
        </View>
      </View>
      <FlatList
        data={visible}
        keyExtractor={(r) => r.menuItemId}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => (
          // Keyed by saved state so local edits reset once a save lands.
          <TagRow
            key={`${item.menuItemId}:${item.status}:${(item.tags ?? []).join()}`}
            row={item}
            onSaved={refresh}
          />
        )}
        ListEmptyComponent={<Text style={styles.emptyText}>Nothing here.</Text>}
      />
    </View>
  );
}

export function GuestTagsModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View style={styles.root}>
        <View style={styles.modalHeader}>
          <Text style={styles.title}>Guest tags</Text>
          <Touchable
            feedback="tint"
            onPress={onClose}
            style={styles.closeBtn}
            accessibilityLabel="Close"
          >
            <Text style={styles.closeBtnText}>✕</Text>
          </Touchable>
        </View>
        {visible && <GuestTagsScreen />}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  title: { fontSize: 18, fontFamily: FONT.semiBold, color: C.text },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: C.surfaceHigh,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: { fontSize: 14, color: C.textSub, fontFamily: FONT.semiBold },

  header: { padding: 16, gap: 10, borderBottomWidth: 1, borderBottomColor: C.border },
  notice: {
    fontSize: 13,
    lineHeight: 19,
    fontFamily: FONT.regular,
    color: C.goldText,
    backgroundColor: C.goldMuted,
    padding: 12,
    borderRadius: 10,
  },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  summary: { flex: 1, fontSize: 13, fontFamily: FONT.medium, color: C.textSub },
  suggestBtn: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: C.primary,
  },
  suggestText: { color: C.bg, fontSize: 13, fontFamily: FONT.semiBold },
  progress: { fontSize: 12, fontFamily: FONT.regular, color: C.textMuted },
  filters: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  filter: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  filterOn: { backgroundColor: C.primary, borderColor: C.primary },
  filterText: { fontSize: 12.5, fontFamily: FONT.semiBold, color: C.textSub },
  filterTextOn: { color: C.bg },

  list: { padding: 12, gap: 10, maxWidth: 820, width: '100%', alignSelf: 'center' },
  row: {
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    padding: 14,
    gap: 8,
  },
  rowHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  rowName: { fontSize: 15, fontFamily: FONT.bold, color: C.text },
  rowMeta: { fontSize: 12, fontFamily: FONT.regular, color: C.textMuted, marginTop: 2 },
  ingredients: { fontSize: 12.5, lineHeight: 18, fontFamily: FONT.regular, color: C.textBody },
  confirmBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 9,
    backgroundColor: C.primary,
    minWidth: 84,
    alignItems: 'center',
  },
  confirmText: { color: C.bg, fontSize: 13, fontFamily: FONT.semiBold },
  disabled: { opacity: 0.5 },
  group: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  groupLabel: { ...LABEL, color: C.textMuted, width: 70, paddingTop: 7 },
  chips: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.bg,
  },
  chipOn: { backgroundColor: C.primary, borderColor: C.primary },
  chipAllergen: { backgroundColor: C.error, borderColor: C.error },
  chipText: { fontSize: 12.5, fontFamily: FONT.semiBold, color: C.textSub },
  chipTextOn: { color: '#fff' },
  error: { fontSize: 12, fontFamily: FONT.regular, color: C.error },

  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  emptyText: {
    fontSize: 14,
    color: C.textMuted,
    fontFamily: FONT.regular,
    textAlign: 'center',
    padding: 24,
  },
});

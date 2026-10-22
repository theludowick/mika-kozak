import React, { useState } from 'react';
import { View, Text, TextInput, StyleSheet, ActivityIndicator, FlatList } from 'react-native';
import { Touchable } from '../../../components/ui/Touchable';
import { FilterChip } from '../../../components/ui/FilterChip';
import {
  useAdminQueue, useLegacyCleanupRows, useGlossaryTerms, useUpdateQuestion, useBulkUpdateStatus,
  resolveLegacyRow, dismissLegacyRow, updateGlossaryTerm,
  type QuizSourceType, type QuizQuestionStatus, type AdminQueueRow,
} from '../../../services/quizAdminService';
import { useMenuItems } from '../../../services/menuService';
import { QuestionEditModal, type EditableQuestion } from './QuestionEditModal';
import { showAppAlert } from '../../../components/ui/AppAlert';
import { C, FONT } from '../../../constants/theme';

type Tab = 'attention' | 'all' | 'legacy' | 'glossary';

const SOURCE_LABELS: Record<QuizSourceType, string> = { sop: 'SOP', menu_item: 'Menu item', general: 'General' };
const STATUS_LABELS: Record<QuizQuestionStatus, string> = {
  draft: 'Draft', active: 'Active', needs_review: 'Needs review', archived: 'Archived',
};

function rowKey(r: AdminQueueRow) {
  return `${r.source_type}-${r.id}`;
}

export function ReviewQueueScreen() {
  const [tab, setTab] = useState<Tab>('attention');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<{ row: AdminQueueRow } | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Map<string, AdminQueueRow>>(new Map());

  const queueFilters = tab === 'attention'
    ? { search, page: 0, pageSize: 100 }
    : { search, page: 0, pageSize: 100 };
  const { data: attentionData, isLoading: attentionLoading, refetch: refetchAttention } =
    useAdminQueue({ ...queueFilters, status: undefined });
  const { data: allData, isLoading: allLoading, refetch: refetchAll } = useAdminQueue(queueFilters);

  const attentionRows = (attentionData?.rows ?? []).filter((r) => r.status === 'draft' || r.status === 'needs_review');
  const visibleRows = tab === 'attention' ? attentionRows : (allData?.rows ?? []);

  const updateMutation = useUpdateQuestion();
  const setRowStatus = (row: AdminQueueRow, status: QuizQuestionStatus) => {
    updateMutation.mutate(
      { sourceType: row.source_type, id: row.id, patch: { status } },
      { onError: (e) => showAppAlert('Error', (e as Error).message) },
    );
  };

  const toggleSelected = (row: AdminQueueRow) => {
    setSelected((prev) => {
      const next = new Map(prev);
      const key = rowKey(row);
      if (next.has(key)) next.delete(key); else next.set(key, row);
      return next;
    });
  };

  const exitSelectMode = () => { setSelectMode(false); setSelected(new Map()); };

  const bulkMutation = useBulkUpdateStatus();
  const handleBulkStatus = (status: QuizQuestionStatus) => {
    const rows = [...selected.values()];
    const verb = status === 'active' ? 'Activate' : 'Archive';
    showAppAlert(`${verb} ${rows.length} question${rows.length === 1 ? '' : 's'}?`, undefined, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: verb,
        onPress: () => bulkMutation.mutate(
          { rows: rows.map((r) => ({ sourceType: r.source_type, id: r.id })), status },
          { onSuccess: exitSelectMode, onError: (e) => showAppAlert('Error', (e as Error).message) },
        ),
      },
    ]);
  };

  return (
    <View style={styles.root}>
      <View style={styles.tabRow}>
        <FilterChip label="Needs Attention" selected={tab === 'attention'} onPress={() => { setTab('attention'); exitSelectMode(); }} />
        <FilterChip label="All Questions" selected={tab === 'all'} onPress={() => { setTab('all'); exitSelectMode(); }} />
        <FilterChip label="Legacy Cleanup" selected={tab === 'legacy'} onPress={() => { setTab('legacy'); exitSelectMode(); }} />
        <FilterChip label="Glossary" selected={tab === 'glossary'} onPress={() => { setTab('glossary'); exitSelectMode(); }} />
      </View>

      {(tab === 'attention' || tab === 'all') && (
        <View style={styles.searchRow}>
          <TextInput
            style={[styles.search, styles.searchFlex]}
            value={search}
            onChangeText={setSearch}
            placeholder="Search question text…"
            placeholderTextColor={C.textMuted}
          />
          <Touchable feedback="tint" style={styles.selectToggle} onPress={() => (selectMode ? exitSelectMode() : setSelectMode(true))}>
            <Text style={styles.selectToggleText}>{selectMode ? 'Cancel' : 'Select'}</Text>
          </Touchable>
        </View>
      )}

      {tab === 'attention' && (
        <QueueList
          rows={attentionRows}
          loading={attentionLoading}
          onPressRow={(row) => setEditing({ row })}
          onSetStatus={setRowStatus}
          selectMode={selectMode}
          selected={selected}
          onToggleSelected={toggleSelected}
          emptyText="Nothing needs attention right now."
        />
      )}

      {tab === 'all' && (
        <QueueList
          rows={allData?.rows ?? []}
          loading={allLoading}
          onPressRow={(row) => setEditing({ row })}
          onSetStatus={setRowStatus}
          selectMode={selectMode}
          selected={selected}
          onToggleSelected={toggleSelected}
          emptyText="No questions match your search."
        />
      )}

      {tab === 'legacy' && <LegacyCleanupTab />}
      {tab === 'glossary' && <GlossaryTab />}

      {selectMode && selected.size > 0 && (
        <View style={styles.bulkBar}>
          <Text style={styles.bulkBarCount}>{selected.size} selected</Text>
          <View style={styles.bulkBarActions}>
            <Touchable
              feedback="tint"
              style={styles.bulkBarBtn}
              onPress={() => setSelected(new Map(visibleRows.map((r) => [rowKey(r), r])))}
            >
              <Text style={styles.bulkBarBtnText}>Select all</Text>
            </Touchable>
            <Touchable
              feedback="tint"
              style={[styles.bulkBarBtn, styles.bulkBarBtnPrimary]}
              onPress={() => handleBulkStatus('active')}
              disabled={bulkMutation.isPending}
            >
              {bulkMutation.isPending
                ? <ActivityIndicator color="#fff" size="small" />
                : <Text style={styles.bulkBarBtnTextPrimary}>Activate</Text>}
            </Touchable>
            <Touchable feedback="tint" style={styles.bulkBarBtn} onPress={() => handleBulkStatus('archived')} disabled={bulkMutation.isPending}>
              <Text style={[styles.bulkBarBtnText, { color: C.error }]}>Archive</Text>
            </Touchable>
          </View>
        </View>
      )}

      {editing && (
        <QuestionEditModal
          visible
          sourceType={editing.row.source_type}
          sourceId={editing.row.source_id ?? undefined}
          sourceLabel={editing.row.source_label ?? undefined}
          question={{
            id: editing.row.id,
            question: editing.row.question,
            correct_answer: editing.row.correct_answer,
            wrong_options: editing.row.wrong_options ?? [],
            format: editing.row.format ?? undefined,
            locations: editing.row.locations ?? undefined,
            status: editing.row.status,
          } as EditableQuestion}
          onClose={() => setEditing(null)}
          onSaved={() => { void refetchAttention(); void refetchAll(); }}
        />
      )}
    </View>
  );
}

function QueueList({
  rows, loading, onPressRow, onSetStatus, selectMode, selected, onToggleSelected, emptyText,
}: {
  rows: AdminQueueRow[]; loading: boolean; onPressRow: (row: AdminQueueRow) => void;
  onSetStatus: (row: AdminQueueRow, status: QuizQuestionStatus) => void;
  selectMode: boolean; selected: Map<string, AdminQueueRow>; onToggleSelected: (row: AdminQueueRow) => void;
  emptyText: string;
}) {
  if (loading) return <View style={styles.centered}><ActivityIndicator color={C.primary} /></View>;
  if (rows.length === 0) return <View style={styles.centered}><Text style={styles.emptyText}>{emptyText}</Text></View>;

  return (
    <FlatList
      data={rows}
      keyExtractor={rowKey}
      contentContainerStyle={styles.list}
      renderItem={({ item }) => {
        const isSelected = selected.has(rowKey(item));
        return (
          <View style={styles.row}>
            <Touchable
              feedback="tint"
              style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 }}
              onPress={() => (selectMode ? onToggleSelected(item) : onPressRow(item))}
            >
              {selectMode && (
                <View style={[styles.checkbox, isSelected && styles.checkboxChecked]}>
                  {isSelected && <Text style={styles.checkboxMark}>✓</Text>}
                </View>
              )}
              <View style={{ flex: 1 }}>
                <Text style={styles.rowSource} numberOfLines={1}>{item.source_label ?? SOURCE_LABELS[item.source_type]}</Text>
                <Text style={styles.rowQuestion} numberOfLines={2}>{item.question}</Text>
                <Text style={styles.rowMeta}>{SOURCE_LABELS[item.source_type]} · {STATUS_LABELS[item.status]}</Text>
              </View>
            </Touchable>
            {!selectMode && item.status !== 'active' && (
              <Touchable feedback="tint" style={styles.rowActionBtn} onPress={() => onSetStatus(item, 'active')}>
                <Text style={styles.rowActionText}>Activate</Text>
              </Touchable>
            )}
            {!selectMode && item.status !== 'archived' && (
              <Touchable feedback="tint" style={styles.rowActionBtn} onPress={() => onSetStatus(item, 'archived')}>
                <Text style={[styles.rowActionText, { color: C.error }]}>Archive</Text>
              </Touchable>
            )}
          </View>
        );
      }}
    />
  );
}

function LegacyCleanupTab() {
  const { data: rows, isLoading, refetch } = useLegacyCleanupRows();
  const { data: menuItems } = useMenuItems();
  const [busyId, setBusyId] = useState<string | null>(null);

  const handleResolve = async (legacyId: string, menuItemId: string) => {
    setBusyId(legacyId);
    try {
      await resolveLegacyRow(legacyId, menuItemId);
      void refetch();
    } catch (e) {
      showAppAlert('Error', (e as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleDismiss = async (legacyId: string) => {
    setBusyId(legacyId);
    try {
      await dismissLegacyRow(legacyId);
      void refetch();
    } catch (e) {
      showAppAlert('Error', (e as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  if (isLoading) return <View style={styles.centered}><ActivityIndicator color={C.primary} /></View>;
  if (!rows || rows.length === 0) return <View style={styles.centered}><Text style={styles.emptyText}>No legacy rows need cleanup.</Text></View>;

  return (
    <FlatList
      data={rows}
      keyExtractor={(r) => r.id}
      contentContainerStyle={styles.list}
      renderItem={({ item }) => (
        <View style={styles.legacyRow}>
          <Text style={styles.rowQuestion} numberOfLines={2}>{item.question}</Text>
          <Text style={styles.rowMeta}>Legacy item: &quot;{item.item}&quot; · {item.import_status}</Text>
          {item.import_candidates && item.import_candidates.length > 0 ? (
            <View style={styles.candidateRow}>
              {item.import_candidates.map((c) => (
                <Touchable
                  key={c.id}
                  feedback="tint"
                  style={styles.candidateChip}
                  onPress={() => void handleResolve(item.id, c.id)}
                  disabled={busyId === item.id}
                >
                  <Text style={styles.candidateChipText}>{c.name}</Text>
                </Touchable>
              ))}
            </View>
          ) : (
            <Text style={styles.noCandidates}>No candidate menu items found.</Text>
          )}
          <Touchable feedback="tint" style={styles.dismissBtn} onPress={() => void handleDismiss(item.id)} disabled={busyId === item.id}>
            <Text style={styles.dismissBtnText}>Dismiss (discard)</Text>
          </Touchable>
        </View>
      )}
      ListHeaderComponent={!menuItems ? <ActivityIndicator color={C.primary} style={{ marginBottom: 8 }} /> : null}
    />
  );
}

function GlossaryTab() {
  const { data: terms, isLoading, refetch } = useGlossaryTerms();

  const setStatus = async (id: string, status: 'active' | 'archived') => {
    try {
      await updateGlossaryTerm(id, { status });
      void refetch();
    } catch (e) {
      showAppAlert('Error', (e as Error).message);
    }
  };

  if (isLoading) return <View style={styles.centered}><ActivityIndicator color={C.primary} /></View>;
  if (!terms || terms.length === 0) return <View style={styles.centered}><Text style={styles.emptyText}>No glossary terms yet.</Text></View>;

  return (
    <FlatList
      data={terms}
      keyExtractor={(t) => t.id}
      contentContainerStyle={styles.list}
      renderItem={({ item }) => (
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <Text style={styles.rowQuestion}>{item.term}</Text>
            <Text style={styles.rowMeta} numberOfLines={2}>{item.definition}</Text>
            <Text style={styles.rowMeta}>{item.status}</Text>
          </View>
          {item.status !== 'active' && (
            <Touchable feedback="tint" style={styles.rowActionBtn} onPress={() => void setStatus(item.id, 'active')}>
              <Text style={styles.rowActionText}>Approve</Text>
            </Touchable>
          )}
          {item.status !== 'archived' && (
            <Touchable feedback="tint" style={styles.rowActionBtn} onPress={() => void setStatus(item.id, 'archived')}>
              <Text style={[styles.rowActionText, { color: C.error }]}>Archive</Text>
            </Touchable>
          )}
        </View>
      )}
    />
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  tabRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, padding: 12, borderBottomWidth: 1, borderBottomColor: C.border },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8, margin: 12, marginBottom: 0 },
  search: {
    backgroundColor: C.surfaceHigh, borderWidth: 1, borderColor: C.border,
    borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10, color: C.text, fontFamily: FONT.regular, fontSize: 14,
  },
  searchFlex: { flex: 1 },
  selectToggle: {
    paddingHorizontal: 14, paddingVertical: 10, borderRadius: 10,
    backgroundColor: C.surfaceHigh, borderWidth: 1, borderColor: C.border,
  },
  selectToggleText: { fontSize: 13, fontFamily: FONT.semiBold, color: C.primary },

  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  emptyText: { fontSize: 14, color: C.textMuted, fontFamily: FONT.regular, textAlign: 'center' },

  list: { padding: 12, paddingBottom: 90 },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    padding: 12, borderBottomWidth: 1, borderBottomColor: C.border,
  },
  rowSource:   { fontSize: 11, fontFamily: FONT.semiBold, color: C.primary, marginBottom: 2 },
  rowQuestion: { fontSize: 14, fontFamily: FONT.medium, color: C.text },
  rowMeta:     { fontSize: 11, fontFamily: FONT.regular, color: C.textMuted, marginTop: 4 },
  rowActionBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: C.surfaceHigh },
  rowActionText: { fontSize: 12, fontFamily: FONT.medium, color: C.primary },

  checkbox: {
    width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: C.border,
    alignItems: 'center', justifyContent: 'center',
  },
  checkboxChecked: { backgroundColor: C.primary, borderColor: C.primary },
  checkboxMark: { color: '#fff', fontSize: 13, fontFamily: FONT.semiBold },

  bulkBar: {
    position: 'absolute', left: 12, right: 12, bottom: 12,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: C.surface, borderWidth: 1, borderColor: C.borderBright, borderRadius: 14,
    paddingVertical: 12, paddingHorizontal: 16, gap: 10,
    shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 8,
  },
  bulkBarCount: { fontSize: 13, fontFamily: FONT.semiBold, color: C.text },
  bulkBarActions: { flexDirection: 'row', gap: 8 },
  bulkBarBtn: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, backgroundColor: C.surfaceHigh },
  bulkBarBtnText: { fontSize: 12, fontFamily: FONT.semiBold, color: C.text },
  bulkBarBtnPrimary: { backgroundColor: C.primary },
  bulkBarBtnTextPrimary: { fontSize: 12, fontFamily: FONT.semiBold, color: '#fff' },

  legacyRow: { padding: 12, borderBottomWidth: 1, borderBottomColor: C.border, gap: 6 },
  candidateRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  candidateChip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: C.primaryMuted },
  candidateChipText: { fontSize: 12, fontFamily: FONT.medium, color: C.primary },
  noCandidates: { fontSize: 12, fontFamily: FONT.regular, color: C.textMuted, fontStyle: 'italic' },
  dismissBtn: { alignSelf: 'flex-start', marginTop: 4 },
  dismissBtnText: { fontSize: 12, fontFamily: FONT.medium, color: C.error },
});

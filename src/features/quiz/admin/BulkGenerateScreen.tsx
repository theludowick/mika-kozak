import React, { useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator, FlatList } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { Touchable } from '../../../components/ui/Touchable';
import { supabase } from '../../../lib/supabase';
import { generateQuizQuestions } from '../../../services/quizAdminService';
import { C, FONT } from '../../../constants/theme';

interface MissingSource {
  sourceType: 'sop' | 'menu_item';
  sourceId: string;
  label: string;
}

async function fetchMissingSources(): Promise<MissingSource[]> {
  const [
    { data: versions, error: vErr },
    { data: sopQ, error: sqErr },
    { data: items, error: iErr },
    { data: menuQ, error: mqErr },
  ] = await Promise.all([
    supabase.from('sop_versions').select('id, sops(title)'),
    supabase.from('sop_questions').select('sop_version_id'),
    supabase.from('menu_items').select('id, name'),
    supabase.from('menu_item_questions').select('menu_item_id'),
  ]);
  if (vErr) throw new Error(vErr.message);
  if (sqErr) throw new Error(sqErr.message);
  if (iErr) throw new Error(iErr.message);
  if (mqErr) throw new Error(mqErr.message);

  const coveredVersions = new Set((sopQ ?? []).map((r) => r.sop_version_id as string));
  const coveredItems = new Set((menuQ ?? []).map((r) => r.menu_item_id as string));

  const missingSops: MissingSource[] = (versions ?? [])
    .filter((v) => !coveredVersions.has(v.id as string))
    .map((v) => {
      const sop = v.sops as { title: string } | { title: string }[] | null;
      const title = Array.isArray(sop) ? sop[0]?.title : sop?.title;
      return { sourceType: 'sop' as const, sourceId: v.id as string, label: title ?? 'Untitled SOP' };
    });

  const missingItems: MissingSource[] = (items ?? [])
    .filter((i) => !coveredItems.has(i.id as string))
    .map((i) => ({ sourceType: 'menu_item' as const, sourceId: i.id as string, label: i.name as string }));

  return [...missingSops, ...missingItems];
}

type RowState = 'pending' | 'running' | 'done' | 'failed';

export function BulkGenerateScreen() {
  const { data: missing, isLoading } = useQuery({
    queryKey: ['quiz', 'admin', 'bulk-missing'],
    queryFn: fetchMissingSources,
  });

  const [states, setStates] = useState<Record<string, { state: RowState; error?: string }>>({});
  const [running, setRunning] = useState(false);

  const rowKey = (s: MissingSource) => `${s.sourceType}:${s.sourceId}`;

  const runAll = async () => {
    if (!missing || running) return;
    setRunning(true);
    for (const source of missing) {
      const key = rowKey(source);
      setStates((prev) => ({ ...prev, [key]: { state: 'running' } }));
      try {
        await generateQuizQuestions(source.sourceType, source.sourceId);
        setStates((prev) => ({ ...prev, [key]: { state: 'done' } }));
      } catch (e) {
        setStates((prev) => ({ ...prev, [key]: { state: 'failed', error: (e as Error).message } }));
      }
    }
    setRunning(false);
  };

  if (isLoading) return <View style={styles.centered}><ActivityIndicator color={C.primary} /></View>;

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Text style={styles.headerText}>
          {missing?.length ?? 0} source{missing?.length === 1 ? '' : 's'} with no quiz questions yet
        </Text>
        <Touchable
          feedback="tint"
          style={[styles.runBtn, (running || !missing?.length) && styles.btnDisabled]}
          onPress={() => void runAll()}
          disabled={running || !missing?.length}
        >
          {running ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.runBtnText}>Generate All</Text>}
        </Touchable>
      </View>

      {(!missing || missing.length === 0) ? (
        <View style={styles.centered}>
          <Text style={styles.emptyText}>Every SOP and menu item already has quiz questions.</Text>
        </View>
      ) : (
        <FlatList
          data={missing}
          keyExtractor={rowKey}
          contentContainerStyle={styles.list}
          renderItem={({ item }) => {
            const status = states[rowKey(item)];
            return (
              <View style={styles.row}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowLabel} numberOfLines={1}>{item.label}</Text>
                  <Text style={styles.rowType}>{item.sourceType === 'sop' ? 'SOP' : 'Menu item'}</Text>
                  {status?.state === 'failed' && status.error && (
                    <Text style={styles.rowError} numberOfLines={2}>{status.error}</Text>
                  )}
                </View>
                <StatusBadge state={status?.state ?? 'pending'} />
              </View>
            );
          }}
        />
      )}
    </View>
  );
}

function StatusBadge({ state }: { state: RowState }) {
  if (state === 'running') return <ActivityIndicator color={C.primary} size="small" />;
  const config: Record<RowState, { label: string; color: string }> = {
    pending: { label: 'Pending', color: C.textMuted },
    running: { label: 'Running', color: C.primary },
    done: { label: 'Done', color: C.accent },
    failed: { label: 'Failed', color: C.error },
  };
  const { label, color } = config[state];
  return <Text style={[styles.badge, { color }]}>{label}</Text>;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    padding: 16, borderBottomWidth: 1, borderBottomColor: C.border,
  },
  headerText: { flex: 1, fontSize: 13, fontFamily: FONT.regular, color: C.textSub },
  runBtn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10, backgroundColor: C.primary },
  runBtnText: { color: '#fff', fontSize: 13, fontFamily: FONT.semiBold },
  btnDisabled: { opacity: 0.5 },

  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  emptyText: { fontSize: 14, color: C.textMuted, fontFamily: FONT.regular, textAlign: 'center' },

  list: { padding: 12 },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    padding: 12, borderBottomWidth: 1, borderBottomColor: C.border,
  },
  rowLabel: { fontSize: 14, fontFamily: FONT.medium, color: C.text },
  rowType:  { fontSize: 11, fontFamily: FONT.regular, color: C.textMuted, marginTop: 2 },
  rowError: { fontSize: 11, fontFamily: FONT.regular, color: C.error, marginTop: 4 },
  badge:    { fontSize: 12, fontFamily: FONT.semiBold },
});

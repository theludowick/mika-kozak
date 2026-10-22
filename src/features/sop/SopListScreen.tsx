import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  FlatList,
  StyleSheet,
  TextInput,
  ScrollView,
  RefreshControl,
  Platform,
  Modal,
} from 'react-native';
import { useContentWidth } from '../../components/ui/SideTabBar';
import { Touchable } from '../../components/ui/Touchable';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import {
  useSopsForLocation,
  useSopCategories,
  useSopSearch,
  createSop,
} from '../../services/sopService';
import { useLocation } from '../../contexts/LocationContext';
import { useAuth } from '../auth/AuthContext';
import { QUERY_KEYS } from '../../constants/queryKeys';
import type { SopListItem } from '../../types/sop';
import { LoadingState } from '../../components/ui/LoadingState';
import { ErrorState } from '../../components/ui/ErrorState';
import { EmptyState } from '../../components/ui/EmptyState';
import { SopCategoryManagementModal } from '../profile/SopCategoryManagementModal';
import {
  MenuTriggerButton,
  ListActionsMenu,
  type MenuAnchor,
  type ActionIconName,
} from '../../components/ui/ListActionsMenu';
import { showAppAlert } from '../../components/ui/AppAlert';
import { C, FONT } from '../../constants/theme';

type FlatRow = { _type: 'catHeader'; category: string } | { _type: 'sopRow'; sop: SopListItem };

// Groups by category name rather than compressing contiguous runs: `items`
// isn't always sorted by category — search results are sorted by relevance
// rank instead, so two SOPs from the same category can end up non-adjacent.
// A contiguous-run grouping would then emit that category twice (duplicate
// React key); grouping by name handles either input order correctly.
function groupByCategory(items: SopListItem[]): Array<{ category: string; sops: SopListItem[] }> {
  const order: string[] = [];
  const byCategory = new Map<string, SopListItem[]>();
  for (const sop of items) {
    let group = byCategory.get(sop.categoryName);
    if (!group) {
      group = [];
      byCategory.set(sop.categoryName, group);
      order.push(sop.categoryName);
    }
    group.push(sop);
  }
  return order.map((category) => ({ category, sops: byCategory.get(category)! }));
}

function buildRows(items: SopListItem[]): FlatRow[] {
  const rows: FlatRow[] = [];
  for (const group of groupByCategory(items)) {
    rows.push({ _type: 'catHeader', category: group.category });
    for (const sop of group.sops) {
      rows.push({ _type: 'sopRow', sop });
    }
  }
  return rows;
}

export function SopListScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { location, position } = useLocation();
  const { isAdmin } = useAuth();
  const windowWidth = useContentWidth();

  const [viewOverride, setViewOverride] = useState<'grid' | 'list' | null>(null);
  const autoGrid = Platform.OS === 'web' && windowWidth > 600;
  const useGrid = viewOverride ? viewOverride === 'grid' : autoGrid;
  const gridCols = useGrid ? (windowWidth > 900 ? 6 : 3) : 0;

  // position === 'all' (admin) fetches every SOP assigned to this location
  const {
    data: sops,
    isLoading,
    isError,
    error,
    refetch,
    isFetching,
  } = useSopsForLocation(location, position);
  const { data: sopCategories = [] } = useSopCategories();
  const refreshKey = QUERY_KEYS.sopList(location, position);

  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState('');
  const [showFilter, setShowFilter] = useState(false);

  const trimmedSearch = search.trim();
  const versionIds = useMemo(
    () => (sops ?? []).flatMap((s) => s.versionStubs.map((v) => v.versionId)),
    [sops],
  );
  const { data: searchRanks } = useSopSearch(versionIds, trimmedSearch);

  const [menuAnchor, setMenuAnchor] = useState<MenuAnchor | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);

  const categories = useMemo(() => {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const s of sops ?? []) {
      if (!seen.has(s.categoryName)) {
        seen.add(s.categoryName);
        result.push(s.categoryName);
      }
    }
    return result;
  }, [sops]);

  const filtered = useMemo(() => {
    let items = sops ?? [];
    if (trimmedSearch) {
      const q = trimmedSearch.toLowerCase();
      if (searchRanks) {
        // Ranked: name match (1000, always highest) > header/body FTS rank
        // (migration 025). Title floor is a defensive fallback for
        // partial-word/typo queries websearch_to_tsquery's stemming might
        // miss, not a substitute for the FTS ranking.
        items = items
          .map((s) => {
            const bestRank = Math.max(
              s.title.toLowerCase().includes(q) ? 1000 : 0,
              ...s.versionStubs.map((v) => searchRanks[v.versionId] ?? 0),
            );
            return { s, bestRank };
          })
          .filter((x) => x.bestRank > 0)
          .sort((a, b) => b.bestRank - a.bestRank)
          .map((x) => x.s);
      } else {
        // Ranked search hasn't resolved yet (or has no results) — fall back
        // to title-only so search never looks broken while loading.
        items = items.filter((s) => s.title.toLowerCase().includes(q));
      }
    }
    if (activeCategory) {
      items = items.filter((s) => s.categoryName === activeCategory);
    }
    return items;
  }, [sops, trimmedSearch, searchRanks, activeCategory]);

  const rows = useMemo(() => buildRows(filtered), [filtered]);

  const categoryGroups = useMemo(() => {
    if (!useGrid) return [];
    return groupByCategory(filtered);
  }, [filtered, useGrid]);

  if (isLoading) return <LoadingState message="Loading SOP…" />;
  if (isError)
    return <ErrorState message={(error as Error).message} onRetry={() => void refetch()} />;

  return (
    <View style={styles.container}>
      {/* Search */}
      <View style={styles.searchRow}>
        <TextInput
          style={[styles.searchInput, { flex: 1 }]}
          placeholder="Search SOP…"
          placeholderTextColor={C.textMuted}
          value={search}
          onChangeText={setSearch}
          returnKeyType="search"
        />
        <MenuTriggerButton onOpen={setMenuAnchor} style={styles.menuBtn} />
      </View>

      {/* Category chips */}
      {showFilter && categories.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ flexShrink: 0, flexGrow: 0 }}
          contentContainerStyle={styles.chipRow}
        >
          <Chip label="All" active={!activeCategory} onPress={() => setActiveCategory('')} />
          {categories.map((cat) => (
            <Chip
              key={cat}
              label={cat}
              active={activeCategory === cat}
              onPress={() => setActiveCategory(activeCategory === cat ? '' : cat)}
            />
          ))}
        </ScrollView>
      )}

      {useGrid ? (
        /* Web grid view */
        <ScrollView
          contentContainerStyle={styles.gridContent}
          refreshControl={
            <RefreshControl
              refreshing={isFetching && !isLoading}
              onRefresh={() => void queryClient.invalidateQueries({ queryKey: refreshKey })}
              tintColor={C.primary}
            />
          }
        >
          {filtered.length === 0 && (
            <EmptyState title="No SOP found" message="Try adjusting your search or filters." />
          )}
          {categoryGroups.map((group) => (
            <View key={group.category}>
              <CategoryHeader label={group.category} />
              <View style={styles.gridWrap}>
                {group.sops.map((sop) => (
                  <SopGridTile
                    key={sop.id}
                    sop={sop}
                    cols={gridCols}
                    onPress={() => router.push(`/sop/${sop.id}` as never)}
                  />
                ))}
              </View>
            </View>
          ))}
        </ScrollView>
      ) : (
        /* Mobile list view */
        <FlatList
          data={rows}
          keyExtractor={(row) => {
            if (row._type === 'catHeader') return `hdr-${row.category}`;
            return `sop-${row.sop.id}`;
          }}
          renderItem={({ item: row }) => {
            if (row._type === 'catHeader') return <CategoryHeader label={row.category} />;
            return (
              <SopRow sop={row.sop} onPress={() => router.push(`/sop/${row.sop.id}` as never)} />
            );
          }}
          contentContainerStyle={styles.flatList}
          ListEmptyComponent={
            <EmptyState title="No SOP found" message="Try adjusting your search or filters." />
          }
          refreshControl={
            <RefreshControl
              refreshing={isFetching && !isLoading}
              onRefresh={() => void queryClient.invalidateQueries({ queryKey: refreshKey })}
              tintColor={C.primary}
            />
          }
        />
      )}

      <ListActionsMenu
        anchor={menuAnchor}
        onClose={() => setMenuAnchor(null)}
        items={[
          ...(isAdmin
            ? [
                {
                  key: 'add',
                  icon: 'add' as ActionIconName,
                  label: 'Add',
                  onPress: () => {
                    setMenuAnchor(null);
                    setShowAddModal(true);
                  },
                },
              ]
            : []),
          {
            key: 'filter',
            icon: 'filter' as ActionIconName,
            label: showFilter ? 'Hide filters' : 'Filter',
            active: showFilter,
            onPress: () => {
              setMenuAnchor(null);
              setShowFilter((v) => !v);
            },
          },
          ...(Platform.OS === 'web'
            ? [
                {
                  key: 'view',
                  icon: (useGrid ? 'lineView' : 'gridView') as ActionIconName,
                  label: useGrid ? 'List view' : 'Grid view',
                  onPress: () => {
                    setMenuAnchor(null);
                    setViewOverride(useGrid ? 'list' : 'grid');
                  },
                },
              ]
            : []),
          ...(isAdmin
            ? [
                {
                  key: 'settings',
                  icon: 'setting' as ActionIconName,
                  label: 'Settings',
                  onPress: () => {
                    setMenuAnchor(null);
                    setShowSettings(true);
                  },
                },
              ]
            : []),
        ]}
      />

      <AddSopModal
        visible={showAddModal}
        categories={sopCategories}
        onClose={() => setShowAddModal(false)}
        onCreated={(sopId) => {
          setShowAddModal(false);
          void queryClient.invalidateQueries({ queryKey: refreshKey });
          void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.sopCategories });
          router.push(`/sop/${sopId}` as never);
        }}
      />

      <SopCategoryManagementModal visible={showSettings} onClose={() => setShowSettings(false)} />
    </View>
  );
}

// ── Sub-components ────────────────────────────────────────────────────────────

function AddSopModal({
  visible,
  categories,
  onClose,
  onCreated,
}: {
  visible: boolean;
  categories: Array<{ id: string; name: string }>;
  onClose: () => void;
  onCreated: (sopId: string) => void;
}) {
  const [title, setTitle] = useState('');
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  React.useEffect(() => {
    if (visible) {
      setTitle('');
      setCategoryId(categories[0]?.id ?? null);
      setSaving(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const canCreate = !!title.trim() && !!categoryId && !saving;

  const handleCreate = async () => {
    if (!canCreate || !categoryId) return;
    setSaving(true);
    try {
      const sopId = await createSop(title.trim(), categoryId);
      onCreated(sopId);
    } catch (e) {
      showAppAlert('Error', (e as Error).message);
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Touchable feedback={false} style={styles.modalBackdrop} onPress={onClose}>
        <Touchable feedback={false} style={styles.modalCard}>
          <Text style={styles.modalTitle}>New SOP</Text>
          <TextInput
            style={styles.modalInput}
            placeholder="SOP title"
            placeholderTextColor={C.textMuted}
            value={title}
            onChangeText={setTitle}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={() => void handleCreate()}
          />
          {categories.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.modalCatRow}
            >
              {categories.map((cat) => (
                <Chip
                  key={cat.id}
                  label={cat.name}
                  active={categoryId === cat.id}
                  onPress={() => setCategoryId(cat.id)}
                />
              ))}
            </ScrollView>
          ) : (
            <Text style={styles.modalHint}>
              Create a category first (Settings) before adding a SOP.
            </Text>
          )}
          <View style={styles.modalActions}>
            <Touchable feedback="tint" style={styles.smallBtnGhost} onPress={onClose}>
              <Text style={styles.smallBtnGhostText}>Cancel</Text>
            </Touchable>
            <Touchable
              feedback="tint"
              style={[styles.smallBtnPrimary, !canCreate && { opacity: 0.5 }]}
              onPress={() => void handleCreate()}
              disabled={!canCreate}
            >
              <Text style={styles.smallBtnPrimaryText}>{saving ? 'Creating…' : 'Create'}</Text>
            </Touchable>
          </View>
        </Touchable>
      </Touchable>
    </Modal>
  );
}

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Touchable
      onPress={onPress}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: active }}
      accessibilityLabel={label}
      style={[styles.chip, active && { borderColor: C.primary, backgroundColor: C.primary }]}
    >
      <Text style={[styles.chipText, active && { color: C.bg, fontFamily: FONT.bold }]}>
        {label}
      </Text>
    </Touchable>
  );
}

function CategoryHeader({ label }: { label: string }) {
  return (
    <View style={styles.catHeader}>
      <Text style={styles.catHeaderText}>{label}</Text>
      <View style={styles.catHeaderLine} />
    </View>
  );
}

function SopGridTile({
  sop,
  cols,
  onPress,
}: {
  sop: SopListItem;
  cols: number;
  onPress: () => void;
}) {
  return (
    <View style={[styles.gridCell, { width: `${Math.floor(100 / cols)}%` as `${number}%` }]}>
      <Touchable
        style={styles.gridTile}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={sop.title}
      >
        <Text style={styles.gridTileTitle} numberOfLines={2} ellipsizeMode="tail">
          {sop.title}
        </Text>
      </Touchable>
    </View>
  );
}

function SopRow({ sop, onPress }: { sop: SopListItem; onPress: () => void }) {
  const hasMultiVersions = sop.versionStubs.length > 1;

  return (
    <Touchable
      style={styles.sopRow}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={sop.title}
    >
      <Text style={styles.sopRowTitle} numberOfLines={1}>
        {sop.title}
      </Text>
      {hasMultiVersions && <Text style={styles.sopVersionsBadge}>{sop.versionStubs.length}v</Text>}
    </Touchable>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: { flex: 1 },

  searchRow: {
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchInput: {
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 9,
    color: C.text,
    fontSize: 14,
    fontFamily: FONT.regular,
    height: 40,
  },
  menuBtn: {
    width: 40,
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },

  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.4)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: C.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.border,
    padding: 18,
    width: '100%',
    maxWidth: 420,
  },
  modalTitle: { fontSize: 16, color: C.text, fontFamily: FONT.bold, marginBottom: 12 },
  modalInput: {
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: C.text,
    fontSize: 14,
    fontFamily: FONT.regular,
    marginBottom: 12,
  },
  modalCatRow: { flexGrow: 0, marginBottom: 14 },
  modalHint: {
    fontSize: 12.5,
    color: C.textMuted,
    fontFamily: FONT.regular,
    marginBottom: 14,
    lineHeight: 18,
  },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  smallBtnGhost: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: 'transparent',
  },
  smallBtnGhostText: { fontSize: 13, color: C.textSub, fontFamily: FONT.semiBold },
  smallBtnPrimary: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 8,
    backgroundColor: C.primary,
  },
  smallBtnPrimaryText: { fontSize: 13, color: C.bg, fontFamily: FONT.bold },

  chipRow: {
    paddingHorizontal: 12,
    paddingTop: 6,
    paddingBottom: 2,
    gap: 7,
    flexDirection: 'row',
    alignItems: 'center',
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    minHeight: 40,
    justifyContent: 'center',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  chipText: { fontSize: 12.5, color: C.text, fontFamily: FONT.semiBold },

  flatList: { paddingBottom: 40 },

  catHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 14,
    paddingBottom: 4,
  },
  catHeaderText: {
    fontSize: 10.5,
    letterSpacing: 1.5,
    textTransform: 'uppercase',
    color: C.textMuted,
    fontFamily: FONT.bold,
    flexShrink: 0,
  },
  catHeaderLine: { flex: 1, height: 1, backgroundColor: C.border },

  // White card rows per design 4c
  sopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginHorizontal: 12,
    marginBottom: 8,
    paddingHorizontal: 14,
    paddingVertical: 13,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 10,
  },
  sopRowTitle: { flex: 1, fontSize: 14.5, color: C.text, fontFamily: FONT.bold },
  sopVersionsBadge: {
    fontSize: 10,
    color: C.textMuted,
    fontFamily: FONT.semiBold,
    marginLeft: 6,
  },

  // Web grid
  gridContent: { paddingHorizontal: 12, paddingBottom: 40 },
  gridWrap: { flexDirection: 'row', flexWrap: 'wrap' },
  gridCell: { padding: 4 },
  gridTile: {
    height: 72,
    padding: 12,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 10,
    backgroundColor: C.surface,
    alignItems: 'flex-start',
    justifyContent: 'flex-start',
  },
  gridTileTitle: { fontSize: 12.5, color: C.text, fontFamily: FONT.bold, lineHeight: 17 },
});

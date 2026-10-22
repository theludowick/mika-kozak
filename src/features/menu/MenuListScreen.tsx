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
} from 'react-native';
import { useContentWidth } from '../../components/ui/SideTabBar';
import { Touchable } from '../../components/ui/Touchable';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { useMenuItems, bulkMoveCategory } from '../../services/menuService';
import { useCategories } from '../../services/categoryService';
import { moveItemsToTrash } from '../../services/trashService';
import { useMenuFilters } from './useMenuFilters';
import { useLocation } from '../../contexts/LocationContext';
import { useAuth } from '../auth/AuthContext';
import { QUERY_KEYS } from '../../constants/queryKeys';
import type { MenuItem, MenuItemPhoto } from '../../types/menu';
import { resizeSupabaseImageUrl } from '../../utils/imageUtils';
import { LoadingState } from '../../components/ui/LoadingState';
import { ErrorState } from '../../components/ui/ErrorState';
import { EmptyState } from '../../components/ui/EmptyState';
import { BulkActionBar } from './components/BulkActionBar';
import { ItemFormModal } from './components/ItemFormModal';
import { CategoryEditModal } from './components/CategoryEditModal';
import {
  MenuTriggerButton,
  ListActionsMenu,
  type MenuAnchor,
  type ActionIconName,
} from '../../components/ui/ListActionsMenu';
import { C, FONT } from '../../constants/theme';

type ViewMode = 'grid' | 'list';

// ── Row-based flat list items ─────────────────────────────────────────────────

type FlatRow =
  | { _type: 'catHeader'; category: string }
  | { _type: 'gridRow'; items: MenuItem[]; cols: number }
  | { _type: 'listItem'; item: MenuItem };

function buildRows(
  items: MenuItem[],
  viewMode: ViewMode,
  cols: number,
  withHeaders: boolean,
): FlatRow[] {
  if (viewMode === 'list') {
    const rows: FlatRow[] = [];
    let lastCat = '\0';
    items.forEach((item) => {
      if (withHeaders && item.category !== lastCat) {
        rows.push({ _type: 'catHeader', category: item.category });
        lastCat = item.category;
      }
      rows.push({ _type: 'listItem', item });
    });
    return rows;
  }

  const rows: FlatRow[] = [];
  let lastCat = '\0';
  let bucket: MenuItem[] = [];

  const flushBucket = () => {
    if (bucket.length > 0) {
      rows.push({ _type: 'gridRow', items: [...bucket], cols });
      bucket = [];
    }
  };

  items.forEach((item) => {
    if (withHeaders && item.category !== lastCat) {
      flushBucket();
      rows.push({ _type: 'catHeader', category: item.category });
      lastCat = item.category;
    }
    bucket.push(item);
    if (bucket.length === cols) flushBucket();
  });
  flushBucket();
  return rows;
}

function getGridCols(w: number): number {
  if (Platform.OS !== 'web') return 2;
  if (w >= 1400) return 6;
  if (w >= 1100) return 5;
  if (w >= 800) return 4;
  if (w >= 560) return 3;
  return 2;
}

const GRID_PADDING = 12;
const GRID_GAP = 8;

export function MenuListScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const windowWidth = useContentWidth();
  const { location } = useLocation();
  const { isAdmin } = useAuth();

  const { data: items, isLoading, isError, error, refetch, isFetching } = useMenuItems(location);
  const { data: categories, isLoading: catLoading, isError: catError } = useCategories();

  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [showFilters, setShowFilters] = useState(false);
  const [showAddItem, setShowAddItem] = useState(false);
  const [showCategorySettings, setShowCategorySettings] = useState(false);
  const [menuAnchor, setMenuAnchor] = useState<MenuAnchor | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const isSelecting = selectedIds.size > 0;

  const categoryOrder = useMemo(() => (categories ?? []).map((c) => c.name), [categories]);

  const {
    filters,
    filtered,
    categories: filterCategories,
    subCategories,
    setSearch,
    setCategory,
    setSubCategory,
  } = useMenuFilters(items, location, categoryOrder);

  const gridCols = getGridCols(windowWidth);
  const gridItemWidth = (windowWidth - GRID_PADDING * 2 - GRID_GAP * (gridCols - 1)) / gridCols;
  const activeFilters = (filters.category ? 1 : 0) + (filters.subCategory ? 1 : 0);

  const rows = useMemo(
    () => buildRows(filtered, viewMode, gridCols, !showFilters),
    [filtered, viewMode, gridCols, showFilters],
  );

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBulkMove = async (category: string) => {
    await bulkMoveCategory([...selectedIds], category);
    void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.menuItems });
  };

  const handleBulkDelete = async () => {
    const toDelete = (items ?? []).filter((i) => selectedIds.has(i.id));
    await moveItemsToTrash(toDelete);
    void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.menuItems });
  };

  if (isLoading) return <LoadingState message="Loading menu…" />;
  if (isError)
    return <ErrorState message={(error as Error).message} onRetry={() => void refetch()} />;

  return (
    <View style={styles.container}>
      {/* Search + menu */}
      <View style={styles.searchRow}>
        <TextInput
          style={styles.searchInput}
          placeholder="Search items…"
          placeholderTextColor={C.textMuted}
          value={filters.search}
          onChangeText={setSearch}
          returnKeyType="search"
        />
        <MenuTriggerButton onOpen={setMenuAnchor} style={styles.menuBtn} />
      </View>

      {/* Category + sub-category filters */}
      {showFilters && (
        <View style={styles.expandedFilters}>
          {filterCategories.length > 0 && (
            <View style={styles.filterSection}>
              <Text style={styles.filterLabel}>Category</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipRow}
              >
                <Chip
                  label="All"
                  active={!filters.category}
                  onPress={() => setCategory('')}
                  variant="accent"
                />
                {filterCategories.map((cat) => (
                  <Chip
                    key={cat}
                    label={cat}
                    active={filters.category === cat}
                    onPress={() => setCategory(filters.category === cat ? '' : cat)}
                    variant="accent"
                  />
                ))}
              </ScrollView>
            </View>
          )}
          {subCategories.length > 1 && (
            <View style={styles.filterSection}>
              <Text style={styles.filterLabel}>Sub-category</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipRow}
              >
                <Chip
                  label="All"
                  active={!filters.subCategory}
                  onPress={() => setSubCategory('')}
                  variant="accent"
                />
                {subCategories.map((sub) => (
                  <Chip
                    key={sub}
                    label={sub}
                    active={filters.subCategory === sub}
                    onPress={() => setSubCategory(filters.subCategory === sub ? '' : sub)}
                    variant="accent"
                  />
                ))}
              </ScrollView>
            </View>
          )}
        </View>
      )}

      {/* Item rows */}
      <FlatList
        key={`${viewMode}-${gridCols}-${showFilters}`}
        data={rows}
        keyExtractor={(row, i) => {
          if (row._type === 'catHeader') return `hdr-${row.category}`;
          if (row._type === 'gridRow') return `grow-${i}`;
          return `li-${row.item.id}`;
        }}
        renderItem={({ item: row }) => {
          if (row._type === 'catHeader') return <CategoryHeader label={row.category} />;
          if (row._type === 'gridRow') {
            return (
              <GridRow
                items={row.items}
                cols={row.cols}
                itemWidth={gridItemWidth}
                location={location}
                isAdmin={isAdmin}
                selectedIds={selectedIds}
                onPress={(item) => {
                  if (isSelecting && isAdmin) {
                    toggleSelect(item.id);
                    return;
                  }
                  router.push(`/menu/${item.id}`);
                }}
                onLongPress={(item) => {
                  if (isAdmin) toggleSelect(item.id);
                }}
              />
            );
          }
          return (
            <ListCard
              item={row.item}
              location={location}
              isAdmin={isAdmin}
              selected={selectedIds.has(row.item.id)}
              onPress={() => {
                if (isSelecting && isAdmin) {
                  toggleSelect(row.item.id);
                  return;
                }
                router.push(`/menu/${row.item.id}`);
              }}
              onLongPress={() => {
                if (isAdmin) toggleSelect(row.item.id);
              }}
            />
          );
        }}
        contentContainerStyle={viewMode === 'grid' ? styles.gridList : styles.flatList}
        ListEmptyComponent={
          <EmptyState title="No items found" message="Try adjusting your filters or search term." />
        }
        refreshControl={
          <RefreshControl
            refreshing={isFetching}
            onRefresh={() => void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.menuItems })}
            tintColor={C.primary}
          />
        }
      />

      {/* Bulk action bar */}
      {isSelecting && isAdmin && (
        <BulkActionBar
          selectedCount={selectedIds.size}
          categories={categories ?? []}
          onMoveCategory={handleBulkMove}
          onDelete={handleBulkDelete}
          onClear={() => setSelectedIds(new Set())}
        />
      )}

      <ItemFormModal
        visible={showAddItem}
        categories={categories ?? []}
        items={items ?? []}
        onClose={() => setShowAddItem(false)}
      />

      <CategoryEditModal
        visible={showCategorySettings}
        categories={categories ?? []}
        items={items ?? []}
        isLoading={catLoading}
        isError={catError}
        onClose={() => setShowCategorySettings(false)}
        onEditItem={(itemId) => router.push(`/menu/${itemId}`)}
      />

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
                    setShowAddItem(true);
                  },
                },
              ]
            : []),
          {
            key: 'filter',
            icon: 'filter' as ActionIconName,
            label: showFilters
              ? 'Hide filters'
              : activeFilters > 0
                ? `Filter (${activeFilters})`
                : 'Filter',
            active: showFilters,
            onPress: () => {
              setMenuAnchor(null);
              setShowFilters((v) => !v);
            },
          },
          {
            key: 'view',
            icon: (viewMode === 'grid' ? 'lineView' : 'gridView') as ActionIconName,
            label: viewMode === 'grid' ? 'List view' : 'Grid view',
            onPress: () => {
              setMenuAnchor(null);
              setViewMode(viewMode === 'grid' ? 'list' : 'grid');
            },
          },
          ...(isAdmin
            ? [
                {
                  key: 'settings',
                  icon: 'setting' as ActionIconName,
                  label: 'Settings',
                  onPress: () => {
                    setMenuAnchor(null);
                    setShowCategorySettings(true);
                  },
                },
              ]
            : []),
        ]}
      />
    </View>
  );
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function locationPhotoRecord(item: MenuItem, location: string): MenuItemPhoto | null {
  return (
    item.photos?.find((p) =>
      p.locations.includes(location as import('../../types/menu').LocationCode),
    ) ?? null
  );
}

function locationPhoto(item: MenuItem, location: string, width: number): string | null {
  // Grid/list thumbnails don't need the full ~800px upload — request a
  // resized render so cards on a location with many items don't each pull
  // the full-size asset just to show a 50-200px thumbnail.
  const photo = locationPhotoRecord(item, location);
  const height =
    photo?.width && photo?.height ? Math.round(width * (photo.height / photo.width)) : undefined;
  return resizeSupabaseImageUrl(photo?.imageUrl ?? null, width, height);
}

// Grid/list tiles are always square (aspectRatio 1 / 52x52), so plain
// "cover" already gives the desired result for both orientations: landscape
// photos fill by height (full height shown, cropped left/right) and
// portrait photos fill by width (full width shown, cropped top/bottom).
// An earlier version special-cased portraits to "contain" to avoid any
// cropping, but that pillarboxed them instead of showing full width.

// ── Sub-components ────────────────────────────────────────────────────────────

function Chip({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
  variant?: 'primary' | 'accent';
}) {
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

function GridRow({
  items,
  cols,
  itemWidth,
  location,
  isAdmin,
  selectedIds,
  onPress,
  onLongPress,
}: {
  items: MenuItem[];
  cols: number;
  itemWidth: number;
  location: string;
  isAdmin: boolean;
  selectedIds: Set<string>;
  onPress: (item: MenuItem) => void;
  onLongPress: (item: MenuItem) => void;
}) {
  return (
    <View style={[styles.gridRow, { gap: GRID_GAP }]}>
      {items.map((item) => {
        const selected = selectedIds.has(item.id);
        return (
          <Touchable
            key={item.id}
            style={[styles.gridCard, { width: itemWidth }, selected && styles.cardSelected]}
            onPress={() => onPress(item)}
            onLongPress={() => onLongPress(item)}
            accessibilityRole="button"
            accessibilityLabel={`View ${item.name}`}
          >
            {selected && (
              <View style={styles.checkOverlay}>
                <Text style={styles.checkMark}>✓</Text>
              </View>
            )}
            {locationPhoto(item, location, Math.round(itemWidth * 2)) ? (
              <Image
                source={{ uri: locationPhoto(item, location, Math.round(itemWidth * 2))! }}
                style={styles.gridImage}
                contentFit="cover"
                transition={200}
              />
            ) : (
              <View style={[styles.gridImage, styles.imagePlaceholder]} />
            )}
            <View style={styles.gridBody}>
              <Text style={styles.gridName} numberOfLines={2}>
                {item.name}
              </Text>
              {item.subCategory ? (
                <Text style={styles.gridSub} numberOfLines={1}>
                  {item.subCategory}
                </Text>
              ) : item.category ? (
                <Text style={styles.gridSub} numberOfLines={1}>
                  {item.category}
                </Text>
              ) : null}
            </View>
          </Touchable>
        );
      })}
      {Array.from({ length: cols - items.length }).map((_, i) => (
        <View key={`ph-${i}`} style={{ width: itemWidth }} />
      ))}
    </View>
  );
}

function ListCard({
  item,
  location,
  isAdmin,
  selected,
  onPress,
  onLongPress,
}: {
  item: MenuItem;
  location: string;
  isAdmin: boolean;
  selected: boolean;
  onPress: () => void;
  onLongPress: () => void;
}) {
  return (
    <Touchable
      style={[styles.listCard, selected && styles.cardSelected]}
      onPress={onPress}
      onLongPress={onLongPress}
      accessibilityRole="button"
      accessibilityLabel={`View ${item.name}`}
    >
      <View style={styles.listImageWrap}>
        {locationPhoto(item, location, 104) ? (
          <Image
            source={{ uri: locationPhoto(item, location, 104)! }}
            style={styles.listImage}
            contentFit="cover"
            transition={200}
          />
        ) : (
          <View style={[styles.listImage, styles.imagePlaceholder]} />
        )}
        {selected && (
          <View style={styles.listCheckOverlay}>
            <Text style={styles.checkMark}>✓</Text>
          </View>
        )}
      </View>
      <View style={styles.listBody}>
        <Text style={styles.listName}>{item.name}</Text>
        {item.category || item.subCategory ? (
          <View style={styles.listBreadcrumb}>
            {item.category ? <Text style={styles.listBreadcrumbCat}>{item.category}</Text> : null}
            {item.category && item.subCategory ? (
              <Text style={styles.listBreadcrumbSep}> › </Text>
            ) : null}
            {item.subCategory ? (
              <Text style={styles.listBreadcrumbSub}>{item.subCategory}</Text>
            ) : null}
          </View>
        ) : null}
      </View>
      <Text style={styles.listArrow}>›</Text>
    </Touchable>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: { flex: 1 },

  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 4,
  },
  searchInput: {
    flex: 1,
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

  expandedFilters: { borderTopWidth: 1, borderTopColor: C.border, marginTop: 10, paddingTop: 2 },
  filterSection: { paddingTop: 10 },
  filterLabel: {
    fontSize: 10,
    letterSpacing: 2,
    textTransform: 'uppercase',
    color: C.textMuted,
    fontFamily: FONT.semiBold,
    paddingHorizontal: 14,
    marginBottom: 7,
  },
  chipRow: { paddingHorizontal: 12, gap: 7, flexDirection: 'row' },
  chip: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    minHeight: 40,
    justifyContent: 'center',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  chipText: { fontSize: 12.5, color: C.text, fontFamily: FONT.semiBold },

  catHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: GRID_PADDING,
    paddingTop: 16,
    paddingBottom: 10,
  },
  catHeaderText: {
    fontSize: 10.5,
    letterSpacing: 1.5,
    textTransform: 'uppercase',
    color: C.textMuted,
    fontFamily: FONT.bold,
  },
  catHeaderLine: { flex: 1, height: 1, backgroundColor: C.border },

  gridList: { paddingBottom: 40 },
  gridRow: { flexDirection: 'row', paddingHorizontal: GRID_PADDING, marginBottom: GRID_GAP },
  gridCard: {
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    overflow: 'hidden',
  },
  gridImage: { width: '100%', aspectRatio: 1, backgroundColor: C.track },
  gridBody: { padding: 8, gap: 2 },
  gridName: { fontSize: 12, color: C.text, fontFamily: FONT.semiBold, lineHeight: 17 },
  gridSub: { fontSize: 10, color: C.textSub, fontFamily: FONT.regular },

  flatList: { padding: 12, paddingTop: 6, paddingBottom: 40 },
  listCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 10,
    marginBottom: 8,
    padding: 8,
    gap: 12,
  },
  listImageWrap: { position: 'relative' },
  listImage: { width: 52, height: 52, borderRadius: 7, backgroundColor: C.track },
  listBody: { flex: 1, gap: 2 },
  listName: { fontSize: 14.5, color: C.text, fontFamily: FONT.bold },
  listBreadcrumb: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  listBreadcrumbCat: {
    fontSize: 11,
    letterSpacing: 0.5,
    textTransform: 'uppercase',
    color: C.textSub,
    fontFamily: FONT.regular,
  },
  listBreadcrumbSep: { fontSize: 11, color: C.textSub, fontFamily: FONT.regular },
  listBreadcrumbSub: {
    fontSize: 11,
    color: C.textSub,
    fontFamily: FONT.regular,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  listArrow: { fontSize: 17, color: C.chevron, paddingRight: 8 },

  cardSelected: { borderColor: C.primary, backgroundColor: C.primaryMuted },
  checkOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(46,74,58,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1,
  },
  listCheckOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(46,74,58,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkMark: { fontSize: 24, color: '#fff', fontFamily: FONT.bold },

  imagePlaceholder: { backgroundColor: C.track },
});

import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { QUERY_KEYS } from '../constants/queryKeys';
import type { MenuItem, MenuItemPhoto, MenuItemOverrides, LocationCode } from '../types/menu';
import { ALL_LOCATIONS } from '../types/menu';
import type { BnBlock } from '../types/sop';
import { newId } from '../components/editor/BlockEditor';
import { blocksToPlainText } from '../utils/blocksToText';

// Plain-text -> single-paragraph block, for callers (ItemFormModal's create
// flow) that still collect these fields as plain strings at creation time —
// mirrors sopService.ts's createSop() pattern of starting from empty/simple
// content and editing afterward, rather than requiring a rich editor at
// creation time.
function wrapPlainText(text: string): BnBlock[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  return [
    {
      id: newId(),
      type: 'paragraph',
      props: {},
      content: [{ type: 'text', text: trimmed, styles: {} }],
      children: [],
    },
  ];
}

async function fetchMenuItems(location?: LocationCode): Promise<MenuItem[]> {
  let query = supabase.from('menu_items').select(`
      id, csv_id, name, category, sub_category, locations, image_url, related_csv_ids,
      ingredients_blocks, description_blocks, presentation_blocks, takeout_blocks,
      facts_blocks, upsell_blocks, ingredients_text, overrides, sort_order,
      menu_item_photos (id, image_url, locations, note, sort_order, width, height)
    `);

  // Empty locations array means "available everywhere" (see isAvailableAt in
  // locationParser.ts) — mirror that here so a location-scoped fetch matches
  // the same items the client used to get by fetching everything and
  // filtering in JS.
  if (location) {
    query = query.or(`locations.eq.{},locations.cs.{${location}}`);
  }

  const { data, error } = await query.order('category').order('sort_order').order('name');

  if (error) throw new Error(error.message);

  return (data ?? []).map((row): MenuItem => {
    const photos: MenuItemPhoto[] = (
      (row.menu_item_photos ?? []) as {
        id: string;
        image_url: string;
        locations: string[];
        note: string | null;
        sort_order: number;
        width: number | null;
        height: number | null;
      }[]
    )
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((p) => ({
        id: p.id,
        imageUrl: p.image_url,
        locations: (p.locations ?? []).filter((l): l is LocationCode =>
          ALL_LOCATIONS.includes(l as LocationCode),
        ),
        note: p.note,
        sortOrder: p.sort_order,
        width: p.width,
        height: p.height,
      }));

    return {
      id: row.id as string,
      csvId: (row.csv_id as string | null) ?? '',
      relatedIds: (row.related_csv_ids as string[] | null) ?? [],
      name: row.name as string,
      category: (row.category as string | null) ?? '',
      subCategory: (row.sub_category as string | null) ?? '',
      locations: ((row.locations as string[] | null) ?? []).filter((l): l is LocationCode =>
        ALL_LOCATIONS.includes(l as LocationCode),
      ),
      imageUrl: photos[0]?.imageUrl ?? (row.image_url as string | null) ?? null,
      photos,
      ingredientsText: (row.ingredients_text as string | null) ?? '',
      fields: {
        ingredients: (row.ingredients_blocks as BnBlock[] | null) ?? [],
        description: (row.description_blocks as BnBlock[] | null) ?? [],
        presentation: (row.presentation_blocks as BnBlock[] | null) ?? [],
        takeout: (row.takeout_blocks as BnBlock[] | null) ?? [],
        facts: (row.facts_blocks as BnBlock[] | null) ?? [],
        upsell: (row.upsell_blocks as BnBlock[] | null) ?? [],
      },
      overrides: (row.overrides as MenuItemOverrides | null) ?? {},
    };
  });
}

export function useMenuItems(location?: LocationCode) {
  return useQuery({
    queryKey: location ? [...QUERY_KEYS.menuItems, location] : QUERY_KEYS.menuItems,
    queryFn: () => fetchMenuItems(location),
    staleTime: 1000 * 60 * 15,
  });
}

// Mirrors sopService.ts's contentHash() — same djb2-style hash, computed
// client-side and written alongside content on save. Feeds
// menu_item_questions' staleness trigger (013_quiz_foundation.sql), the
// same pattern SOPs already use.
function contentHash(patch: {
  ingredients: BnBlock[];
  description: BnBlock[];
  presentation: BnBlock[];
  takeout: BnBlock[];
  facts: BnBlock[];
  upsell: BnBlock[];
  overrides: import('../types/menu').MenuItemOverrides;
}): string {
  const str = [
    JSON.stringify(patch.ingredients),
    JSON.stringify(patch.description),
    JSON.stringify(patch.presentation),
    JSON.stringify(patch.takeout),
    JSON.stringify(patch.facts),
    JSON.stringify(patch.upsell),
    JSON.stringify(patch.overrides),
  ].join('|');
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash) ^ str.charCodeAt(i);
    hash = hash >>> 0;
  }
  return hash.toString(16);
}

export async function updateMenuItem(
  id: string,
  patch: {
    name: string;
    category: string;
    subCategory: string;
    ingredients: BnBlock[];
    description: BnBlock[];
    presentation: BnBlock[];
    takeout: BnBlock[];
    facts: BnBlock[];
    upsell: BnBlock[];
    locations: LocationCode[];
    overrides: import('../types/menu').MenuItemOverrides;
    relatedIds: string[];
  },
): Promise<void> {
  const { error } = await supabase
    .from('menu_items')
    .update({
      name: patch.name,
      category: patch.category,
      sub_category: patch.subCategory,
      ingredients_blocks: patch.ingredients,
      description_blocks: patch.description,
      presentation_blocks: patch.presentation,
      takeout_blocks: patch.takeout,
      facts_blocks: patch.facts,
      upsell_blocks: patch.upsell,
      ingredients_text: blocksToPlainText(patch.ingredients),
      description_text: blocksToPlainText(patch.description),
      presentation_text: blocksToPlainText(patch.presentation),
      takeout_text: blocksToPlainText(patch.takeout),
      facts_text: blocksToPlainText(patch.facts),
      upsell_text: blocksToPlainText(patch.upsell),
      locations: patch.locations,
      overrides: patch.overrides,
      related_csv_ids: patch.relatedIds,
      content_hash: contentHash(patch),
    })
    .eq('id', id);
  if (error) throw new Error(error.message);
}

export async function createMenuItem(item: {
  name: string;
  category: string;
  subCategory: string;
  locations: LocationCode[];
  ingredients: string;
  description: string;
  presentation: string;
  takeout: string;
  facts: string;
  upsell: string;
  sortOrder: number;
}): Promise<string> {
  const ingredients = wrapPlainText(item.ingredients);
  const description = wrapPlainText(item.description);
  const presentation = wrapPlainText(item.presentation);
  const takeout = wrapPlainText(item.takeout);
  const facts = wrapPlainText(item.facts);
  const upsell = wrapPlainText(item.upsell);
  const { data, error } = await supabase
    .from('menu_items')
    .insert({
      name: item.name,
      category: item.category,
      sub_category: item.subCategory,
      locations: item.locations,
      ingredients_blocks: ingredients,
      description_blocks: description,
      presentation_blocks: presentation,
      takeout_blocks: takeout,
      facts_blocks: facts,
      upsell_blocks: upsell,
      ingredients_text: blocksToPlainText(ingredients),
      description_text: blocksToPlainText(description),
      presentation_text: blocksToPlainText(presentation),
      takeout_text: blocksToPlainText(takeout),
      facts_text: blocksToPlainText(facts),
      upsell_text: blocksToPlainText(upsell),
      sort_order: item.sortOrder,
      overrides: {},
    })
    .select('id')
    .single();
  if (error) throw new Error(error.message);
  return data.id as string;
}

export async function reorderMenuItems(orderedIds: string[]): Promise<void> {
  const results = await Promise.all(
    orderedIds.map((id, i) => supabase.from('menu_items').update({ sort_order: i }).eq('id', id)),
  );
  const failed = results.find((r) => r.error);
  if (failed?.error) throw new Error(failed.error.message);
}

export async function bulkMoveCategory(ids: string[], category: string): Promise<void> {
  const { error } = await supabase.from('menu_items').update({ category }).in('id', ids);
  if (error) throw new Error(error.message);
}

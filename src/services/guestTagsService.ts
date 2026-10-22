import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { QUERY_KEYS } from '../constants/queryKeys';
import { isGuestTag, type GuestTag } from '../features/quiz/guestQuestions';

// Guest-needs tags per menu item (menu_item_guest_tags, 032). Staff only ever
// see confirmed rows — AI suggestions wait for an admin, because these feed
// allergy questions.

interface TagRow {
  menu_item_id: string;
  tags: string[] | null;
  suggested_tags: string[] | null;
  status: 'suggested' | 'confirmed';
  confirmed_at: string | null;
}

const toTags = (raw: string[] | null): GuestTag[] => (raw ?? []).filter(isGuestTag);

async function fetchConfirmedGuestTags(): Promise<Map<string, GuestTag[]>> {
  const { data, error } = await supabase
    .from('menu_item_guest_tags')
    .select('menu_item_id, tags')
    .eq('status', 'confirmed');
  if (error) throw new Error(error.message);
  return new Map(
    ((data ?? []) as Pick<TagRow, 'menu_item_id' | 'tags'>[]).map((r) => [
      r.menu_item_id,
      toTags(r.tags),
    ]),
  );
}

export function useConfirmedGuestTags(enabled: boolean) {
  return useQuery({
    queryKey: QUERY_KEYS.guestTagsConfirmed,
    queryFn: fetchConfirmedGuestTags,
    enabled,
    staleTime: 1000 * 60 * 15,
    // Before 032 is applied the table doesn't exist — fail once, quietly,
    // and the quiz simply has no guest questions.
    retry: false,
  });
}

// ── Admin ───────────────────────────────────────────────────────────────────

export interface GuestTagAdminRow {
  menuItemId: string;
  name: string;
  category: string;
  contentHash: string | null;
  ingredientsText: string;
  /** null = never tagged */
  tags: GuestTag[] | null;
  suggestedTags: GuestTag[] | null;
  status: 'untagged' | 'suggested' | 'confirmed';
}

async function fetchGuestTagAdminRows(): Promise<GuestTagAdminRow[]> {
  const [itemsRes, tagsRes] = await Promise.all([
    supabase
      .from('menu_items')
      .select('id, name, category, content_hash, ingredients_text')
      .order('category')
      .order('sort_order')
      .order('name'),
    supabase
      .from('menu_item_guest_tags')
      .select('menu_item_id, tags, suggested_tags, status, confirmed_at'),
  ]);
  if (itemsRes.error) throw new Error(itemsRes.error.message);
  if (tagsRes.error) throw new Error(tagsRes.error.message);
  const byItem = new Map(((tagsRes.data ?? []) as TagRow[]).map((r) => [r.menu_item_id, r]));
  return (itemsRes.data ?? []).map((i) => {
    const t = byItem.get(i.id as string);
    return {
      menuItemId: i.id as string,
      name: i.name as string,
      category: (i.category as string | null) ?? '',
      contentHash: (i.content_hash as string | null) ?? null,
      ingredientsText: (i.ingredients_text as string | null) ?? '',
      tags: t ? toTags(t.tags) : null,
      suggestedTags: t?.suggested_tags ? toTags(t.suggested_tags) : null,
      status: t ? t.status : 'untagged',
    };
  });
}

export function useGuestTagAdminRows(enabled: boolean) {
  return useQuery({
    queryKey: QUERY_KEYS.guestTagsAdmin,
    queryFn: fetchGuestTagAdminRows,
    enabled,
    retry: false,
  });
}

/** Saves an admin's tag set. `confirm` marks it reviewed (pinned to the item's current content). */
export async function saveGuestTags(
  row: Pick<GuestTagAdminRow, 'menuItemId' | 'contentHash'>,
  tags: GuestTag[],
  confirm: boolean,
  userId: string,
): Promise<void> {
  const now = new Date().toISOString();
  const { error } = await supabase.from('menu_item_guest_tags').upsert({
    menu_item_id: row.menuItemId,
    tags,
    status: confirm ? 'confirmed' : 'suggested',
    confirmed_by: confirm ? userId : null,
    confirmed_at: confirm ? now : null,
    menu_item_content_hash: row.contentHash,
    updated_at: now,
  });
  if (error) throw new Error(error.message);
}

/** Asks the AI to suggest tags for these items. Never touches confirmed rows. */
export async function suggestGuestTags(menuItemIds: string[]): Promise<{ suggested: number }> {
  const { data, error } = await supabase.functions.invoke<{ suggested: number }>(
    'suggest-guest-tags',
    {
      body: { menuItemIds },
    },
  );
  if (error) throw new Error(error.message);
  return data ?? { suggested: 0 };
}

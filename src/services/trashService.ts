import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../features/auth/AuthContext';
import { QUERY_KEYS } from '../constants/queryKeys';
import { blocksToPlainText } from '../utils/blocksToText';
import type { BnBlock } from '../types/sop';
import type { MenuItem } from '../types/menu';

// Menu trash (046). Trashing only marks a dish deleted — staff stop seeing it
// and its training facts are retired — so Restore brings back everything:
// formatting, photos, order and training. Delete forever (or 30 days in the
// trash) removes it for good. Items trashed before 046 live in
// menu_items_trash as plain text and can be restored as plain-text dishes.

export interface TrashedItem {
  id: string;
  name: string;
  category: string;
  deletedAt: string;
  deletedByName: string | null;
  photos: number;
}

export interface LegacyTrashedItem {
  id: string;
  name: string;
  category: string;
  deletedAt: string;
}

/** Days a dish stays in the trash before it's removed automatically. */
export const TRASH_DAYS = 30;

const TRASH_KEY = ['menu', 'trash'] as const;

export async function moveItemsToTrash(items: Pick<MenuItem, 'id'>[]): Promise<void> {
  const { error } = await supabase.rpc('trash_menu_items', { p_ids: items.map((i) => i.id) });
  if (error) throw new Error(error.message);
}

export function useTrash() {
  const { company, isAdmin } = useAuth();
  return useQuery({
    queryKey: [...TRASH_KEY, company?.id],
    enabled: !!company && isAdmin,
    queryFn: async () => {
      const [{ data: items, error }, { data: legacy, error: legacyError }] = await Promise.all([
        supabase
          .from('menu_items')
          .select('id, name, category, deleted_at, deleted_by, menu_item_photos(id)')
          .not('deleted_at', 'is', null)
          .order('deleted_at', { ascending: false }),
        supabase
          .from('menu_items_trash')
          .select('id, name, category, deleted_at')
          .order('deleted_at', { ascending: false }),
      ]);
      if (error) throw new Error(error.message);
      if (legacyError) throw new Error(legacyError.message);
      const rows = (items ?? []) as {
        id: string;
        name: string;
        category: string | null;
        deleted_at: string;
        deleted_by: string | null;
        menu_item_photos: { id: string }[];
      }[];
      const byIds = [...new Set(rows.map((r) => r.deleted_by).filter((id): id is string => !!id))];
      const { data: people } = byIds.length
        ? await supabase.from('profiles').select('id, full_name').in('id', byIds)
        : { data: [] };
      const nameOf = new Map(
        ((people ?? []) as { id: string; full_name: string | null }[]).map((p) => [p.id, p.full_name]),
      );
      return {
        items: rows.map(
          (r): TrashedItem => ({
            id: r.id,
            name: r.name,
            category: r.category ?? '',
            deletedAt: r.deleted_at,
            deletedByName: (r.deleted_by && nameOf.get(r.deleted_by)) || null,
            photos: r.menu_item_photos?.length ?? 0,
          }),
        ),
        legacy: ((legacy ?? []) as { id: string; name: string; category: string | null; deleted_at: string }[]).map(
          (r): LegacyTrashedItem => ({
            id: r.id,
            name: r.name,
            category: r.category ?? '',
            deletedAt: r.deleted_at,
          }),
        ),
      };
    },
  });
}

function useTrashMutation<T>(run: (arg: T) => Promise<void>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: TRASH_KEY });
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.menuItems });
    },
  });
}

async function rpc(name: string, ids: string[]): Promise<void> {
  const { error } = await supabase.rpc(name, { p_ids: ids });
  if (error) throw new Error(error.message);
}

export function useRestoreItems() {
  return useTrashMutation((ids: string[]) => rpc('restore_menu_items', ids));
}

export function useDeleteForever() {
  return useTrashMutation((ids: string[]) => rpc('purge_menu_items', ids));
}

/** Each line of old plain text becomes a paragraph. */
function textToBlocks(text: string | null): BnBlock[] {
  return (text ?? '')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => ({
      id: Math.random().toString(36).slice(2, 10),
      type: 'paragraph',
      props: {},
      content: [{ type: 'text', text: line.trim(), styles: {} }],
      children: [],
    })) as BnBlock[];
}

const LEGACY_FIELDS = ['ingredients', 'description', 'presentation', 'takeout', 'facts', 'upsell'] as const;

/** Puts an old-style trashed item back on the menu as a plain-text dish. */
export function useRestoreLegacy() {
  return useTrashMutation(async (id: string) => {
    const { data: row, error } = await supabase
      .from('menu_items_trash')
      .select('*')
      .eq('id', id)
      .single();
    if (error) throw new Error(error.message);
    const r = row as Record<string, unknown>;
    const fields: Record<string, unknown> = {};
    for (const f of LEGACY_FIELDS) {
      const blocks = textToBlocks(r[f] as string | null);
      fields[`${f}_blocks`] = blocks;
      fields[`${f}_text`] = blocksToPlainText(blocks);
    }
    const { error: insertError } = await supabase.from('menu_items').insert({
      name: r.name,
      category: r.category,
      sub_category: r.sub_category,
      locations: r.locations ?? [],
      image_url: r.image_url,
      related_csv_ids: r.related_csv_ids ?? [],
      overrides: {},
      ...fields,
    });
    if (insertError) throw new Error(insertError.message);
    const { error: deleteError } = await supabase.from('menu_items_trash').delete().eq('id', id);
    if (deleteError) throw new Error(deleteError.message);
  });
}

/** Removes an old-style trashed item for good. */
export function useDeleteLegacy() {
  return useTrashMutation(async (id: string) => {
    const { error } = await supabase.from('menu_items_trash').delete().eq('id', id);
    if (error) throw new Error(error.message);
  });
}

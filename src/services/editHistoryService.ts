import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';

export type EditHistoryEntityType = 'menu_item' | 'sop_version';

export interface EditHistoryEntry {
  id: string;
  field: string;
  oldValue: string | null;
  newValue: string | null;
  editedAt: string;
  editedByName: string;
}

interface ProfileRel {
  full_name: string | null;
}

async function fetchEditHistory(
  entityType: EditHistoryEntityType,
  entityId: string,
): Promise<EditHistoryEntry[]> {
  const { data, error } = await supabase
    .from('edit_history')
    .select('id, field, old_value, new_value, edited_at, profiles(full_name)')
    .eq('entity_type', entityType)
    .eq('entity_id', entityId)
    .order('edited_at', { ascending: false });
  if (error) throw new Error(error.message);

  return (data ?? []).map((row) => {
    const profileRel = row.profiles as ProfileRel | ProfileRel[] | null;
    const profile = Array.isArray(profileRel) ? (profileRel[0] ?? null) : profileRel;
    return {
      id: row.id as string,
      field: row.field as string,
      oldValue: row.old_value as string | null,
      newValue: row.new_value as string | null,
      editedAt: row.edited_at as string,
      editedByName: profile?.full_name ?? 'Unknown',
    };
  });
}

/** Admin-only (edit_history RLS) — 20 most recent field-level edits for one menu item or SOP version. */
export function useEditHistory(entityType: EditHistoryEntityType, entityId: string | null) {
  return useQuery({
    queryKey: ['editHistory', entityType, entityId],
    queryFn: () => fetchEditHistory(entityType, entityId as string),
    enabled: !!entityId,
    staleTime: 10_000,
  });
}

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { QUERY_KEYS } from '../constants/queryKeys';
import type { DbPosition, UserLocationAssignment } from '../types/profile';
import type { LocationCode } from '../types/menu';

// ── Per-location positions (admin-managed, independent per location) ─────────

async function fetchPositions(): Promise<DbPosition[]> {
  const { data, error } = await supabase
    .from('location_positions')
    .select('location, code, name, sort_order')
    .order('sort_order');
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({
    location: r.location as LocationCode,
    code: r.code as string,
    name: r.name as string,
    sortOrder: r.sort_order as number,
  }));
}

export function usePositions() {
  return useQuery({
    queryKey: QUERY_KEYS.positions,
    queryFn: fetchPositions,
    staleTime: 1000 * 60 * 30,
  });
}

// ── User location+position assignments ───────────────────────────────────────

async function fetchUserAssignments(userId: string): Promise<UserLocationAssignment[]> {
  const { data, error } = await supabase
    .from('user_location_assignments')
    .select('user_id, location, position')
    .eq('user_id', userId);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({
    userId: r.user_id as string,
    location: r.location as LocationCode,
    position: r.position as string,
  }));
}

export function useUserAssignments(userId: string | undefined) {
  return useQuery({
    queryKey: QUERY_KEYS.userAssignments(userId ?? ''),
    queryFn: () => fetchUserAssignments(userId!),
    enabled: !!userId,
    staleTime: 1000 * 60 * 30,
  });
}

// ── Admin: create position at a location ─────────────────────────────────────

export function useCreatePosition() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ location, code, name }: { location: LocationCode; code: string; name: string }) => {
      const { data: all } = await supabase
        .from('location_positions')
        .select('sort_order')
        .eq('location', location)
        .order('sort_order', { ascending: false })
        .limit(1);
      const maxOrder = ((all ?? [])[0] as { sort_order?: number } | undefined)?.sort_order ?? -1;
      const { error } = await supabase
        .from('location_positions')
        .insert({ location, code, name, sort_order: maxOrder + 1 });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.positions }),
  });
}

// ── Admin: rename position at a location ─────────────────────────────────────

export function useRenamePosition() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ location, code, name }: { location: LocationCode; code: string; name: string }) => {
      const { error } = await supabase
        .from('location_positions')
        .update({ name })
        .eq('location', location)
        .eq('code', code);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.positions }),
  });
}

// ── Admin: remove position from a location ───────────────────────────────────

export function useDeletePosition() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ location, code }: { location: LocationCode; code: string }) => {
      const { error } = await supabase
        .from('location_positions')
        .delete()
        .eq('location', location)
        .eq('code', code);
      if (error) throw new Error(error.message);

      // No FK/cascade ties assignments to the positions catalog — without this,
      // staff stay assigned to a position that no longer exists anywhere in the
      // admin UI, and LocationContext/the chat function keep resolving through it.
      const { error: assignError } = await supabase
        .from('user_location_assignments')
        .delete()
        .eq('location', location)
        .eq('position', code);
      if (assignError) throw new Error(assignError.message);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.positions });
      void queryClient.invalidateQueries({ queryKey: ['user', 'assignments'] });
    },
  });
}

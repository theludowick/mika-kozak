import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { QUERY_KEYS } from '../constants/queryKeys';
import type {
  SopCategory,
  SopListItem,
  SopVersion,
  SopVersionStub,
  BnBlock,
  BnInlineNode,
} from '../types/sop';
import { requestImageCaption } from './captionService';

// ── Categories ────────────────────────────────────────────────────────────────

async function fetchSopCategories(): Promise<SopCategory[]> {
  const { data, error } = await supabase
    .from('sop_categories')
    .select('id, name, parent_id, position')
    .order('position');
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({
    id: r.id as string,
    name: r.name as string,
    parentId: r.parent_id as string | null,
    position: (r.position as number) ?? 0,
  }));
}

export function useSopCategories() {
  return useQuery({
    queryKey: QUERY_KEYS.sopCategories,
    queryFn: fetchSopCategories,
    staleTime: 1000 * 60 * 30,
  });
}

// ── Admin: category CRUD ──────────────────────────────────────────────────────
// Plain async functions (not mutation hooks) — SopCategoryManagementModal drives
// its own local `saving` state and invalidates manually, matching the pattern
// menu categories use in categoryService.ts / CategoryEditModal.tsx.

export async function createSopCategory(name: string, position: number): Promise<void> {
  const { error } = await supabase.from('sop_categories').insert({ name, position });
  if (error) throw new Error(error.message);
}

export async function renameSopCategory(id: string, name: string): Promise<void> {
  const { error } = await supabase.from('sop_categories').update({ name }).eq('id', id);
  if (error) throw new Error(error.message);
}

export async function deleteSopCategoryRow(id: string): Promise<void> {
  const { error } = await supabase.from('sop_categories').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

export async function reorderSopCategories(orderedIds: string[]): Promise<void> {
  const results = await Promise.all(
    orderedIds.map((id, i) => supabase.from('sop_categories').update({ position: i }).eq('id', id)),
  );
  const failed = results.find((r) => r.error);
  if (failed?.error) throw new Error(failed.error.message);
}

// ── Admin: SOP list for the category management modal ────────────────────────

export interface SopManagementItem {
  id: string;
  title: string;
  categoryId: string | null;
  position: number;
}

export function useAllSopsForManagement() {
  return useQuery({
    queryKey: ['sop', 'allForManagement'],
    queryFn: async (): Promise<SopManagementItem[]> => {
      const { data, error } = await supabase
        .from('sops')
        .select('id, title, category_id, position')
        .order('position');
      if (error) throw new Error(error.message);
      return (data ?? []).map((s) => ({
        id: s.id as string,
        title: s.title as string,
        categoryId: s.category_id as string | null,
        position: (s.position as number) ?? 0,
      }));
    },
    staleTime: 1000 * 60 * 5,
  });
}

export async function reorderSops(orderedIds: string[]): Promise<void> {
  const results = await Promise.all(
    orderedIds.map((id, i) => supabase.from('sops').update({ position: i }).eq('id', id)),
  );
  const failed = results.find((r) => r.error);
  if (failed?.error) throw new Error(failed.error.message);
}

export async function moveSopToCategory(sopId: string, categoryId: string): Promise<void> {
  const { error } = await supabase.from('sops').update({ category_id: categoryId }).eq('id', sopId);
  if (error) throw new Error(error.message);
}

export async function deleteSopRow(sopId: string): Promise<void> {
  const { error } = await supabase.from('sops').delete().eq('id', sopId);
  if (error) throw new Error(error.message);
}

// Mutation-hook wrapper for screens (SopVersionsScreen) that already use the
// useMutation pattern for version CRUD.
export function useDeleteSop() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ sopId }: { sopId: string }) => {
      await deleteSopRow(sopId);
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['sop'] }),
  });
}

export async function createSop(title: string, categoryId: string | null): Promise<string> {
  const { data, error } = await supabase
    .from('sops')
    .insert({ title, category_id: categoryId })
    .select('id')
    .single();
  if (error) throw new Error(error.message);
  const sopId = data.id as string;
  const { error: verErr } = await supabase
    .from('sop_versions')
    .insert({ sop_id: sopId, name: 'All locations', content: [] });
  if (verErr) throw new Error(verErr.message);
  return sopId;
}

// ── SOP list for a location+position ─────────────────────────────────────────

async function fetchSopsForLocationPosition(
  location: string,
  position: string,
): Promise<SopListItem[]> {
  // In assignment rows, 'all' is a wildcard: the version applies to every position
  // at that location. A caller position of 'all' (admin) means "no position filter".
  let assignQuery = supabase
    .from('sop_version_assignments')
    .select('sop_id, sop_version_id, position')
    .eq('location', location);
  if (position !== 'all') assignQuery = assignQuery.in('position', [position, 'all']);
  const { data: rawAssignments, error: aErr } = await assignQuery;
  if (aErr) throw new Error(aErr.message);

  let assignments = rawAssignments ?? [];
  if (position !== 'all') {
    // If a SOP has both an exact-position version and an 'all' version, the exact one wins
    const bySop = new Map<string, typeof assignments>();
    for (const a of assignments) {
      const list = bySop.get(a.sop_id as string) ?? [];
      list.push(a);
      bySop.set(a.sop_id as string, list);
    }
    assignments = [...bySop.values()].flatMap((list) => {
      const exact = list.filter((a) => a.position === position);
      return exact.length > 0 ? exact : list;
    });
  }

  if (assignments.length === 0) return [];

  const versionIds = [...new Set(assignments.map((a) => a.sop_version_id as string))];
  const { data: versions, error: vErr } = await supabase
    .from('sop_versions')
    .select('id, name')
    .in('id', versionIds);
  if (vErr) throw new Error(vErr.message);

  const versionNameById = new Map<string, string>(
    (versions ?? []).map((v) => [v.id as string, v.name as string]),
  );

  const sopIds = [...new Set(assignments.map((a) => a.sop_id as string))];
  const { data: sops, error: sErr } = await supabase
    .from('sops')
    .select('id, title, category_id, position, sop_categories(id, name, position)')
    .in('id', sopIds);
  if (sErr) throw new Error(sErr.message);

  const stubsBySopId = new Map<string, SopVersionStub[]>();
  const seenStubs = new Set<string>();
  for (const a of assignments) {
    const sopId = a.sop_id as string;
    const stubKey = `${sopId}:${a.sop_version_id as string}`;
    if (seenStubs.has(stubKey)) continue;
    seenStubs.add(stubKey);
    const stubs = stubsBySopId.get(sopId) ?? [];
    stubs.push({
      versionId: a.sop_version_id as string,
      versionName: versionNameById.get(a.sop_version_id as string) ?? '',
      positionLabel: (a.position as string) ?? 'all',
    });
    stubsBySopId.set(sopId, stubs);
  }

  return (sops ?? [])
    .map((s): SopListItem => {
      const catRaw = s.sop_categories;
      const cat = (Array.isArray(catRaw) ? catRaw[0] : catRaw) as {
        id: string;
        name: string;
        position: number;
      } | null;
      return {
        id: s.id as string,
        title: s.title as string,
        categoryId: s.category_id as string,
        categoryName: cat?.name ?? '',
        categoryPosition: cat?.position ?? 0,
        position: (s.position as number) ?? 0,
        versionStubs: stubsBySopId.get(s.id as string) ?? [],
      };
    })
    .sort((a, b) => {
      if (a.categoryPosition !== b.categoryPosition) return a.categoryPosition - b.categoryPosition;
      if (a.position !== b.position) return a.position - b.position;
      return a.title.localeCompare(b.title);
    });
}

export function useSopsForLocation(location: string, position: string) {
  return useQuery({
    queryKey: QUERY_KEYS.sopList(location, position),
    queryFn: () => fetchSopsForLocationPosition(location, position),
    staleTime: 1000 * 60 * 15,
    enabled: !!location && !!position,
  });
}

// Ranked search (name > headers > body) over an already-resolved set of SOP
// version ids — see migration 025's search_sops function. Returns a
// versionId -> rank lookup; RLS (migration 024) silently drops any version
// id the caller isn't authorized to see, so results are never a superset of
// what useSopsForLocation would have returned anyway.
async function searchSopVersions(
  versionIds: string[],
  query: string,
): Promise<Record<string, number>> {
  if (versionIds.length === 0 || !query.trim()) return {};
  const { data, error } = await supabase.rpc('search_sops', {
    p_version_ids: versionIds,
    p_query: query.trim(),
  });
  if (error) throw new Error(error.message);
  const ranks: Record<string, number> = {};
  for (const row of (data ?? []) as { version_id: string; rank: number }[]) {
    ranks[row.version_id] = row.rank;
  }
  return ranks;
}

export function useSopSearch(versionIds: string[], query: string) {
  return useQuery({
    queryKey: ['sopSearch', query.trim(), versionIds],
    queryFn: () => searchSopVersions(versionIds, query),
    enabled: query.trim().length > 0 && versionIds.length > 0,
    staleTime: 30_000,
  });
}

// ── Version stubs for a SOP at a location (optionally filtered by position) ──

async function fetchVersionStubsForSop(
  sopId: string,
  location: string,
  position?: string,
): Promise<SopVersionStub[]> {
  let query = supabase
    .from('sop_version_assignments')
    .select('sop_version_id, position, sop_versions(id, name)')
    .eq('sop_id', sopId)
    .eq('location', location);
  if (position) query = query.in('position', [position, 'all']);
  const { data, error } = await query;
  if (error) throw new Error(error.message);

  let rows = data ?? [];
  // Exact position match wins over the 'all' wildcard
  if (position && rows.some((r) => r.position === position)) {
    rows = rows.filter((r) => r.position === position);
  }

  const seen = new Set<string>();
  return rows
    .filter((r) => {
      const id = r.sop_version_id as string;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    })
    .map((r) => {
      const vRaw = r.sop_versions;
      const v = (Array.isArray(vRaw) ? vRaw[0] : vRaw) as { id: string; name: string } | null;
      return {
        versionId: r.sop_version_id as string,
        versionName: v?.name ?? '',
        positionLabel: (r.position as string) ?? 'all',
      };
    });
}

export function useSopVersionStubs(
  sopId: string,
  location: string,
  position?: string,
  opts?: { enabled?: boolean },
) {
  return useQuery({
    queryKey: QUERY_KEYS.sopVersions(sopId, location, position),
    queryFn: () => fetchVersionStubsForSop(sopId, location, position),
    staleTime: 1000 * 60 * 15,
    enabled: (opts?.enabled ?? true) && !!sopId && !!location,
  });
}

// ── Admin: all versions for a SOP with their assignments ─────────────────────

export interface SopVersionWithAssignments {
  versionId: string;
  versionName: string;
  assignments: Array<{ location: string; position: string }>;
  updatedAt: string;
}

async function fetchSopVersionsWithAssignments(
  sopId: string,
): Promise<SopVersionWithAssignments[]> {
  const { data, error } = await supabase
    .from('sop_versions')
    .select('id, name, updated_at, sop_version_assignments(location, position)')
    .eq('sop_id', sopId)
    .order('name');
  if (error) throw new Error(error.message);
  return (data ?? []).map((v) => {
    const aRaw = v.sop_version_assignments;
    const assignments = (Array.isArray(aRaw) ? aRaw : []) as Array<{
      location: string;
      position: string;
    }>;
    return {
      versionId: v.id as string,
      versionName: v.name as string,
      assignments,
      updatedAt: v.updated_at as string,
    };
  });
}

export function useSopVersionsWithAssignments(sopId: string) {
  return useQuery({
    queryKey: QUERY_KEYS.sopVersionsAll(sopId),
    queryFn: () => fetchSopVersionsWithAssignments(sopId),
    staleTime: 1000 * 60 * 5,
    enabled: !!sopId,
  });
}

// ── Single version content ────────────────────────────────────────────────────

async function fetchSopVersion(versionId: string): Promise<SopVersion> {
  const { data, error } = await supabase
    .from('sop_versions')
    .select('id, sop_id, name, content, content_hash, notion_page_id, updated_at')
    .eq('id', versionId)
    .single();
  if (error) throw new Error(error.message);
  return {
    id: data.id as string,
    sopId: data.sop_id as string,
    name: data.name as string,
    content: (data.content as BnBlock[]) ?? [],
    contentHash: data.content_hash as string | null,
    notionPageId: data.notion_page_id as string | null,
    updatedAt: data.updated_at as string,
  };
}

export function useSopVersion(versionId: string | null) {
  return useQuery({
    queryKey: QUERY_KEYS.sopVersion(versionId ?? ''),
    queryFn: () => fetchSopVersion(versionId!),
    staleTime: 1000 * 60 * 10,
    enabled: !!versionId,
  });
}

// ── SOP metadata fetch (single sop) ──────────────────────────────────────────

export async function fetchSopById(sopId: string) {
  const { data, error } = await supabase
    .from('sops')
    .select('id, title, category_id, position, sop_categories(id, name, position)')
    .eq('id', sopId)
    .single();
  if (error) throw new Error(error.message);
  const catRaw = data.sop_categories;
  const cat = (Array.isArray(catRaw) ? catRaw[0] : catRaw) as {
    id: string;
    name: string;
    position: number;
  } | null;
  return {
    id: data.id as string,
    title: data.title as string,
    categoryId: data.category_id as string,
    categoryName: cat?.name ?? '',
    categoryPosition: cat?.position ?? 0,
    position: (data.position as number) ?? 0,
  };
}

// ── Admin mutations ───────────────────────────────────────────────────────────

export function useAllSops() {
  return useQuery({
    queryKey: ['sop', 'all'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('sops')
        .select('id, title, category_id, position, sop_categories(id, name, position)')
        .order('title');
      if (error) throw new Error(error.message);
      return (data ?? []).map((s) => {
        const catRaw = s.sop_categories;
        const cat = (Array.isArray(catRaw) ? catRaw[0] : catRaw) as {
          id: string;
          name: string;
          position: number;
        } | null;
        return { id: s.id as string, title: s.title as string, categoryName: cat?.name ?? '' };
      });
    },
    staleTime: 1000 * 60 * 30,
  });
}

export async function uploadSopImage(
  localUri: string,
  context?: { sopTitle?: string; heading?: string },
): Promise<string> {
  const ext = localUri.split('.').pop()?.toLowerCase() ?? 'jpg';
  const mimeType = ext === 'png' ? 'image/png' : 'image/jpeg';
  const fileName = `${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;

  const response = await fetch(localUri);
  const blob = await response.blob();

  const { data, error } = await supabase.storage
    .from('sop-media')
    .upload(`editor/${fileName}`, blob, { contentType: mimeType, upsert: false });

  if (error) throw new Error(error.message);

  const { data: urlData } = supabase.storage.from('sop-media').getPublicUrl(data.path);
  requestImageCaption(urlData.publicUrl, context);
  return urlData.publicUrl;
}

export async function uploadSopVideo(localUri: string): Promise<string> {
  const ext = localUri.split('.').pop()?.toLowerCase() ?? 'mp4';
  const mimeMap: Record<string, string> = {
    mp4: 'video/mp4',
    mov: 'video/quicktime',
    avi: 'video/avi',
    webm: 'video/webm',
    mkv: 'video/x-matroska',
    m4v: 'video/mp4',
  };
  const mimeType = mimeMap[ext] ?? 'video/mp4';
  const fileName = `${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;

  const response = await fetch(localUri);
  const blob = await response.blob();

  const { data, error } = await supabase.storage
    .from('sop-media')
    .upload(`editor/${fileName}`, blob, { contentType: mimeType, upsert: false });

  if (error) throw new Error(error.message);

  const { data: urlData2 } = supabase.storage.from('sop-media').getPublicUrl(data.path);
  return urlData2.publicUrl;
}

function contentHash(content: BnBlock[]): string {
  const str = JSON.stringify(content);
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash) ^ str.charCodeAt(i);
    hash = hash >>> 0; // convert to unsigned 32-bit
  }
  return hash.toString(16);
}

function inlineToText(nodes: BnInlineNode[]): string {
  return nodes.map((n) => (n.type === 'text' ? n.text : inlineToText(n.content))).join('');
}

// Section headings, cached so the quiz-generation edge function and (later)
// chat's SOP catalog can use them as cheap extra context beyond title alone
// — see supabase/functions/_shared/blocksToText.ts's extractHeaders, which
// this mirrors for the client side.
function extractHeaders(blocks: BnBlock[]): string[] {
  const headers: string[] = [];
  for (const block of blocks) {
    if (block.type === 'heading' && Array.isArray(block.content)) {
      const text = inlineToText(block.content as BnInlineNode[]).trim();
      if (text) headers.push(text);
    }
    if (block.children?.length) headers.push(...extractHeaders(block.children));
  }
  return headers;
}

// Plain-text body extraction for full-text search (content_text/search_vector,
// see migration 025). Mirrors extractHeaders' pattern; skips images (no sync
// caption available client-side — image content isn't searchable text here).
function extractBodyText(blocks: BnBlock[]): string {
  const lines: string[] = [];
  for (const block of blocks) {
    if (Array.isArray(block.content)) {
      const text = inlineToText(block.content as BnInlineNode[]).trim();
      if (text) lines.push(text);
    }
    if (block.children?.length) {
      const childText = extractBodyText(block.children);
      if (childText) lines.push(childText);
    }
  }
  return lines.join('\n');
}

export function useUpdateSopContent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ versionId, content }: { versionId: string; content: BnBlock[] }) => {
      const hash = contentHash(content);
      const headers = extractHeaders(content);
      const contentText = extractBodyText(content);
      const { error } = await supabase
        .from('sop_versions')
        .update({
          content,
          content_hash: hash,
          headers,
          content_text: contentText,
          updated_at: new Date().toISOString(),
        })
        .eq('id', versionId);
      if (error) throw new Error(error.message);
    },
    onSuccess: (_data, { versionId }) => {
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.sopVersion(versionId) });
    },
  });
}

// ── Version CRUD ──────────────────────────────────────────────────────────────

export function useCreateSopVersion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ sopId, name }: { sopId: string; name: string }): Promise<string> => {
      const { data, error } = await supabase
        .from('sop_versions')
        .insert({ sop_id: sopId, name, content: [] })
        .select('id')
        .single();
      if (error) throw new Error(error.message);
      return data.id as string;
    },
    onSuccess: (_id, { sopId }) => {
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.sopVersionsAll(sopId) });
    },
  });
}

export function useRenameSopVersion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      versionId,
      name,
      sopId,
    }: {
      versionId: string;
      name: string;
      sopId: string;
    }) => {
      const { error } = await supabase.from('sop_versions').update({ name }).eq('id', versionId);
      if (error) throw new Error(error.message);
      void sopId;
    },
    onSuccess: (_data, { sopId }) => {
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.sopVersionsAll(sopId) });
      void queryClient.invalidateQueries({ queryKey: ['sop'] });
    },
  });
}

export function useDeleteSopVersion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ versionId, sopId }: { versionId: string; sopId: string }) => {
      const { error } = await supabase.from('sop_versions').delete().eq('id', versionId);
      if (error) throw new Error(error.message);
      void sopId;
    },
    onSuccess: (_data, { sopId }) => {
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.sopVersionsAll(sopId) });
      void queryClient.invalidateQueries({ queryKey: ['sop', 'list'] });
    },
  });
}

export function useDuplicateSopVersion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      versionId,
      sopId,
    }: {
      versionId: string;
      sopId: string;
    }): Promise<string> => {
      const { data: src, error: fetchErr } = await supabase
        .from('sop_versions')
        .select('name, content')
        .eq('id', versionId)
        .single();
      if (fetchErr) throw new Error(fetchErr.message);

      const { data: copy, error: insertErr } = await supabase
        .from('sop_versions')
        .insert({ sop_id: sopId, name: `${src.name as string} (copy)`, content: src.content })
        .select('id')
        .single();
      if (insertErr) throw new Error(insertErr.message);
      return copy.id as string;
    },
    onSuccess: (_id, { sopId }) => {
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.sopVersionsAll(sopId) });
    },
  });
}

// ── Version assignments bulk set ──────────────────────────────────────────────

export function useSetSopVersionAssignments() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      versionId,
      sopId,
      assignments,
    }: {
      versionId: string;
      sopId: string;
      assignments: Array<{ location: string; position: string }>;
    }) => {
      const { error: delErr } = await supabase
        .from('sop_version_assignments')
        .delete()
        .eq('sop_version_id', versionId);
      if (delErr) throw new Error(delErr.message);

      if (assignments.length > 0) {
        const rows = assignments.map((a) => ({
          sop_id: sopId,
          sop_version_id: versionId,
          location: a.location,
          position: a.position,
        }));
        const { error: insErr } = await supabase.from('sop_version_assignments').insert(rows);
        if (insErr) throw new Error(insErr.message);
      }
    },
    onSuccess: (_data, { sopId }) => {
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.sopVersionsAll(sopId) });
      void queryClient.invalidateQueries({ queryKey: ['sop', 'list'] });
    },
  });
}

export function useUpdateSopTitleCategory() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      sopId,
      title,
      categoryId,
    }: {
      sopId: string;
      title: string;
      categoryId: string;
    }) => {
      const { error } = await supabase
        .from('sops')
        .update({ title, category_id: categoryId })
        .eq('id', sopId);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['sop'] });
    },
  });
}

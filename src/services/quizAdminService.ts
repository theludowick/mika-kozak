import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import type { QuestionFormat } from '../types/quiz';

export type QuizSourceType = 'sop' | 'menu_item' | 'general';
export type QuizQuestionStatus = 'draft' | 'active' | 'needs_review' | 'archived';

const TABLE: Record<QuizSourceType, string> = {
  sop: 'sop_questions',
  menu_item: 'menu_item_questions',
  general: 'general_questions',
};

// ── Generation (calls the AI edge function) ──────────────────────────────────

interface GenerateResult {
  questions: unknown[];
  cached?: boolean;
}

export async function generateQuizQuestions(
  sourceType: 'sop' | 'menu_item',
  sourceId: string,
  forceRegenerate = false,
): Promise<GenerateResult> {
  const { data, error } = await supabase.functions.invoke<GenerateResult>('generate-quiz-questions', {
    body: { sourceType, sourceId, forceRegenerate },
  });
  if (error) throw new Error(error.message);
  if (!data) throw new Error('No response from generate-quiz-questions');
  return data;
}

export function useGenerateQuizQuestions() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ sourceType, sourceId, forceRegenerate }: {
      sourceType: 'sop' | 'menu_item'; sourceId: string; forceRegenerate?: boolean;
    }) => generateQuizQuestions(sourceType, sourceId, forceRegenerate),
    onSuccess: (_data, { sourceType, sourceId }) => {
      void queryClient.invalidateQueries({ queryKey: ['quiz', 'admin', 'source', sourceType, sourceId] });
      void queryClient.invalidateQueries({ queryKey: ['quiz', 'admin', 'queue'] });
    },
  });
}

// ── Cross-source browse/review queue ─────────────────────────────────────────

export interface AdminQueueRow {
  id: string;
  source_type: QuizSourceType;
  source_id: string | null;
  question: string;
  correct_answer: string;
  wrong_options: string[];
  format: QuestionFormat | null; // null for sop-sourced rows (no format column there)
  locations: string[] | null; // null for sop-sourced rows (scoped via sop_version_assignments instead)
  status: QuizQuestionStatus;
  generated_at: string | null;
  last_reviewed_at: string | null;
  source_label: string | null; // SOP title (+ version name) / menu item name / "General"
}

export interface QueueFilters {
  search?: string;
  sourceType?: QuizSourceType;
  status?: QuizQuestionStatus;
  page?: number;
  pageSize?: number;
}

export async function fetchAdminQueue(filters: QueueFilters): Promise<{ rows: AdminQueueRow[]; total: number }> {
  const { search, sourceType, status, page = 0, pageSize = 50 } = filters;
  let query = supabase.from('quiz_admin_queue').select('*', { count: 'exact' });
  if (search?.trim()) query = query.ilike('question', `%${search.trim()}%`);
  if (sourceType) query = query.eq('source_type', sourceType);
  if (status) query = query.eq('status', status);
  query = query.order('generated_at', { ascending: false }).range(page * pageSize, page * pageSize + pageSize - 1);

  const { data, error, count } = await query;
  if (error) throw new Error(error.message);
  return { rows: (data ?? []) as AdminQueueRow[], total: count ?? 0 };
}

export function useAdminQueue(filters: QueueFilters) {
  return useQuery({
    queryKey: ['quiz', 'admin', 'queue', filters],
    queryFn: () => fetchAdminQueue(filters),
    staleTime: 1000 * 30,
  });
}

// ── Legacy import cleanup list ───────────────────────────────────────────────

export interface LegacyCleanupRow {
  id: string;
  item: string;
  question: string;
  import_status: 'ambiguous' | 'unmatched';
  import_candidates: { id: string; name: string }[] | null;
}

export async function fetchLegacyCleanupRows(): Promise<LegacyCleanupRow[]> {
  const { data, error } = await supabase
    .from('quiz_questions_legacy')
    .select('id, item, question, import_status, import_candidates')
    .in('import_status', ['ambiguous', 'unmatched'])
    .order('item');
  if (error) throw new Error(error.message);
  return (data ?? []) as LegacyCleanupRow[];
}

export function useLegacyCleanupRows() {
  return useQuery({
    queryKey: ['quiz', 'admin', 'legacy-cleanup'],
    queryFn: fetchLegacyCleanupRows,
    staleTime: 1000 * 60,
  });
}

/** Manually resolves one ambiguous/unmatched legacy row to a real menu item, migrating it. */
export async function resolveLegacyRow(legacyId: string, menuItemId: string): Promise<void> {
  const { data: legacyRow, error: fetchError } = await supabase
    .from('quiz_questions_legacy')
    .select('*')
    .eq('id', legacyId)
    .single();
  if (fetchError || !legacyRow) throw new Error(fetchError?.message ?? 'Legacy row not found');

  const { data: item, error: itemError } = await supabase
    .from('menu_items')
    .select('id, locations')
    .eq('id', menuItemId)
    .single();
  if (itemError || !item) throw new Error(itemError?.message ?? 'Menu item not found');

  const legacyLocations = (legacyRow.locations as string[] | null) ?? [];
  const itemLocations = (item.locations as string[] | null) ?? [];
  const locations = legacyLocations.length ? legacyLocations : (itemLocations.length ? itemLocations : ['GT', 'NW', 'VD', 'LG', 'NT']);

  const format: QuestionFormat = ['CS', 'CM', 'CI'].includes((legacyRow.format as string)?.toUpperCase())
    ? ((legacyRow.format as string).toUpperCase() as QuestionFormat)
    : 'OA';
  const options = [legacyRow.option_a, legacyRow.option_b, legacyRow.option_c, legacyRow.option_d].filter(Boolean) as string[];
  const correctLetters = ((legacyRow.correct as string) ?? '').toUpperCase().split(/[,;]/).map((s) => s.trim());
  const letterIndex: Record<string, number> = { A: 0, B: 1, C: 2, D: 3 };
  const correctTexts = correctLetters.map((l) => options[letterIndex[l] ?? -1]).filter(Boolean) as string[];
  const wrongOptions = options.filter((o) => !correctTexts.includes(o));

  const { error: insertError } = await supabase.from('menu_item_questions').insert({
    menu_item_id: menuItemId,
    question: legacyRow.question,
    format: format === 'OA' || correctTexts.length === 0 ? 'OA' : format,
    correct_answer: correctTexts.length > 0 ? correctTexts.join('; ') : ((legacyRow.model_answer as string) ?? '(no answer recorded)'),
    wrong_options: correctTexts.length > 0 ? wrongOptions : [],
    locations,
    status: 'draft',
  });
  if (insertError) throw new Error(insertError.message);

  await supabase.from('quiz_questions_legacy').update({ import_status: 'migrated' }).eq('id', legacyId);
}

export async function dismissLegacyRow(legacyId: string): Promise<void> {
  const { error } = await supabase.from('quiz_questions_legacy').update({ import_status: 'migrated' }).eq('id', legacyId);
  if (error) throw new Error(error.message);
}

// ── Per-question CRUD ─────────────────────────────────────────────────────────

export interface QuestionPatch {
  question?: string;
  correct_answer?: string;
  wrong_options?: string[];
  format?: QuestionFormat;
  status?: QuizQuestionStatus;
  locations?: string[];
  positions?: string[];
}

export async function updateQuestion(sourceType: QuizSourceType, id: string, patch: QuestionPatch): Promise<void> {
  const { error } = await supabase.from(TABLE[sourceType]).update(patch).eq('id', id);
  if (error) throw new Error(error.message);
}

export async function createQuestion(sourceType: QuizSourceType, payload: {
  sourceId?: string; // sop_version_id or menu_item_id; unused for 'general'
  question: string;
  format: QuestionFormat;
  correct_answer: string;
  wrong_options: string[];
  locations?: string[];
  positions?: string[];
}): Promise<void> {
  if (sourceType === 'sop') {
    const { error } = await supabase.from('sop_questions').insert({
      sop_version_id: payload.sourceId,
      question: payload.question,
      correct_answer: payload.correct_answer,
      wrong_options: payload.format === 'OA' ? [] : payload.wrong_options,
      status: 'draft',
    });
    if (error) throw new Error(error.message);
    return;
  }
  if (sourceType === 'menu_item') {
    const { error } = await supabase.from('menu_item_questions').insert({
      menu_item_id: payload.sourceId,
      question: payload.question,
      format: payload.format,
      correct_answer: payload.correct_answer,
      wrong_options: payload.format === 'OA' ? [] : payload.wrong_options,
      locations: payload.locations?.length ? payload.locations : ['GT', 'NW', 'VD', 'LG', 'NT'],
      status: 'draft',
    });
    if (error) throw new Error(error.message);
    return;
  }
  const { error } = await supabase.from('general_questions').insert({
    question: payload.question,
    format: payload.format,
    correct_answer: payload.correct_answer,
    wrong_options: payload.format === 'OA' ? [] : payload.wrong_options,
    locations: payload.locations ?? [],
    positions: payload.positions ?? [],
    status: 'draft',
  });
  if (error) throw new Error(error.message);
}

export function useUpdateQuestion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ sourceType, id, patch }: { sourceType: QuizSourceType; id: string; patch: QuestionPatch }) =>
      updateQuestion(sourceType, id, patch),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['quiz', 'admin'] });
      // Status changes (activate/archive) must also invalidate the employee-facing
      // pool, which lives under a sibling key, not a child of ['quiz', 'admin'].
      void queryClient.invalidateQueries({ queryKey: ['quiz', 'questions'] });
    },
  });
}

/** Sets status on many rows at once, grouped into one request per source table. */
export async function bulkUpdateStatus(
  rows: { sourceType: QuizSourceType; id: string }[],
  status: QuizQuestionStatus,
): Promise<void> {
  const bySource = new Map<QuizSourceType, string[]>();
  for (const r of rows) bySource.set(r.sourceType, [...(bySource.get(r.sourceType) ?? []), r.id]);

  const results = await Promise.all(
    [...bySource.entries()].map(([sourceType, ids]) =>
      supabase.from(TABLE[sourceType]).update({ status }).in('id', ids),
    ),
  );
  const failed = results.find((r) => r.error);
  if (failed?.error) throw new Error(failed.error.message);
}

export function useBulkUpdateStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ rows, status }: { rows: { sourceType: QuizSourceType; id: string }[]; status: QuizQuestionStatus }) =>
      bulkUpdateStatus(rows, status),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['quiz', 'admin'] });
      void queryClient.invalidateQueries({ queryKey: ['quiz', 'questions'] });
    },
  });
}

// ── Per-source question list (SOP editor / menu item admin panel) ──────────

export async function fetchQuestionsForSopVersion(sopVersionId: string) {
  const { data, error } = await supabase
    .from('sop_questions')
    .select('id, question, correct_answer, wrong_options, status, generated_at, source_snippet')
    .eq('sop_version_id', sopVersionId)
    .order('generated_at', { ascending: false });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export function useQuestionsForSopVersion(sopVersionId: string | undefined) {
  return useQuery({
    queryKey: ['quiz', 'admin', 'source', 'sop', sopVersionId],
    queryFn: () => fetchQuestionsForSopVersion(sopVersionId!),
    enabled: !!sopVersionId,
  });
}

export async function fetchQuestionsForMenuItem(menuItemId: string) {
  const { data, error } = await supabase
    .from('menu_item_questions')
    .select('id, question, format, correct_answer, wrong_options, locations, status, generated_at, source_snippet')
    .eq('menu_item_id', menuItemId)
    .order('generated_at', { ascending: false });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export function useQuestionsForMenuItem(menuItemId: string | undefined) {
  return useQuery({
    queryKey: ['quiz', 'admin', 'source', 'menu_item', menuItemId],
    queryFn: () => fetchQuestionsForMenuItem(menuItemId!),
    enabled: !!menuItemId,
  });
}

// ── Glossary review ───────────────────────────────────────────────────────────

export interface GlossaryTerm {
  id: string;
  term: string;
  definition: string;
  status: 'draft' | 'active' | 'archived';
}

export async function fetchGlossaryTerms(status?: 'draft' | 'active' | 'archived'): Promise<GlossaryTerm[]> {
  let query = supabase.from('glossary_terms').select('id, term, definition, status').order('term');
  if (status) query = query.eq('status', status);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []) as GlossaryTerm[];
}

export function useGlossaryTerms(status?: 'draft' | 'active' | 'archived') {
  return useQuery({
    queryKey: ['quiz', 'admin', 'glossary', status ?? 'all'],
    queryFn: () => fetchGlossaryTerms(status),
  });
}

export async function updateGlossaryTerm(id: string, patch: { term?: string; definition?: string; status?: 'draft' | 'active' | 'archived' }): Promise<void> {
  const { error } = await supabase.from('glossary_terms').update(patch).eq('id', id);
  if (error) throw new Error(error.message);
}

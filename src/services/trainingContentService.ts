import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../features/auth/AuthContext';

// Admin side of the content engine (training-content edge function,
// 038_training_content.sql): queue sources, run workers, browse what was
// generated. Staff never read these directly — Phase 3 delivers training.

export type SourceType = 'menu_item' | 'sop';
export type JobStatus = 'queued' | 'running' | 'done' | 'failed';
export type QuestionStatus = 'pending_review' | 'active' | 'rejected' | 'retired';
export type QuestionType =
  | 'single' | 'multi' | 'true_false' | 'fill_blank' | 'order' | 'scenario' | 'open' | 'image_single';

export interface GenerationJob {
  id: string;
  sourceType: SourceType;
  sourceId: string;
  label: string;
  status: JobStatus;
  attempts: number;
  error: string | null;
  stats: {
    units_kept?: number;
    units_added?: number;
    units_retired?: number;
    questions_active?: number;
    questions_rejected?: number;
    questions_pending?: number;
    cost_usd?: number;
  };
  createdAt: string;
  finishedAt: string | null;
}

export interface ContentQuestion {
  id: string;
  type: QuestionType;
  difficulty: number;
  status: QuestionStatus;
  prompt: string;
  content: {
    options?: string[] | { label: string; image: string | null }[];
    steps?: string[];
    image?: string | null;
    mode?: 'identify' | 'pick';
    menu_item_id?: string;
  };
  imagePaths?: string[];
  answer: Record<string, unknown> | null;
  explanation: string | null;
  validation: { ok: boolean; issue: string } | null;
}

export interface ContentUnit {
  id: string;
  topic: string;
  statement: string;
  sourceQuote: string;
  locations: string[];
  importance: 'critical' | 'core' | 'background';
  lesson: { title: string; body: string } | null;
  questions: ContentQuestion[];
}

const JOBS_KEY = (companyId: string) => ['training-content', 'jobs', companyId] as const;
const UNITS_KEY = (type: SourceType, id: string) => ['training-content', 'units', type, id] as const;

async function invoke<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke<T>('training-content', { body });
  if (error) {
    const detail = await (error as { context?: Response }).context?.json?.().catch(() => null);
    throw new Error((detail as { error?: string } | null)?.error ?? error.message);
  }
  return data as T;
}

/** Every job for the company, newest first; polls while anything is in flight. */
export function useGenerationJobs() {
  const { company } = useAuth();
  return useQuery({
    queryKey: JOBS_KEY(company?.id ?? ''),
    queryFn: async (): Promise<GenerationJob[]> => {
      const { data, error } = await supabase
        .from('generation_jobs')
        .select('id, source_type, source_id, label, status, attempts, error, stats, created_at, finished_at')
        .eq('company_id', company!.id)
        .order('created_at', { ascending: false });
      if (error) throw new Error(error.message);
      return (data ?? []).map((r) => ({
        id: r.id as string,
        sourceType: r.source_type as SourceType,
        sourceId: r.source_id as string,
        label: r.label as string,
        status: r.status as JobStatus,
        attempts: r.attempts as number,
        error: r.error as string | null,
        stats: (r.stats ?? {}) as GenerationJob['stats'],
        createdAt: r.created_at as string,
        finishedAt: r.finished_at as string | null,
      }));
    },
    enabled: !!company,
    refetchInterval: (query) =>
      (query.state.data ?? []).some((j) => j.status === 'queued' || j.status === 'running') ? 3000 : false,
  });
}

export interface EnqueueResult {
  queued: number;
  unchanged: number;
  skipped: { label: string; reason: string }[];
}

export function useEnqueueGeneration() {
  const { company } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { scope: 'pilot' | 'all' } | { sources: { type: SourceType; id: string }[] }) =>
      invoke<EnqueueResult>({ action: 'enqueue', companyId: company!.id, ...input }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: JOBS_KEY(company?.id ?? '') }),
  });
}

/** Asks the server to start one queued job; resolves with its id, or null when the queue is empty. */
export async function startGenerationWorker(companyId: string): Promise<string | null> {
  const result = await invoke<{ claimed: string | null }>({ action: 'work', companyId });
  return result.claimed;
}

const GUIDELINES_KEY = (companyId: string) => ['training-content', 'guidelines', companyId] as const;

/** The company's content guidelines — house rules added to every generation step. */
export function useContentGuidelines() {
  const { company } = useAuth();
  return useQuery({
    queryKey: GUIDELINES_KEY(company?.id ?? ''),
    queryFn: async (): Promise<string> => {
      const { data, error } = await supabase
        .from('companies')
        .select('settings')
        .eq('id', company!.id)
        .single();
      if (error) throw new Error(error.message);
      return (data?.settings as { content_guidelines?: string } | null)?.content_guidelines ?? '';
    },
    enabled: !!company,
  });
}

/** Company admins only (set_content_guidelines, 039). */
export function useSaveContentGuidelines() {
  const { company } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (text: string) => {
      const { error } = await supabase.rpc('set_content_guidelines', {
        p_company: company!.id,
        p_text: text,
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: GUIDELINES_KEY(company?.id ?? '') }),
  });
}

/** Active units of one source with their lesson and questions, answers included (admins). */
export function useSourceUnits(type: SourceType, id: string, enabled: boolean) {
  return useQuery({
    queryKey: UNITS_KEY(type, id),
    queryFn: async (): Promise<ContentUnit[]> => {
      const { data: units, error } = await supabase
        .from('knowledge_units')
        .select('id, topic, statement, source_quote, locations, importance')
        .eq('source_type', type)
        .eq('source_id', id)
        .eq('status', 'active')
        .order('created_at');
      if (error) throw new Error(error.message);
      const unitIds = (units ?? []).map((u) => u.id as string);
      if (unitIds.length === 0) return [];

      const [{ data: lessons }, { data: questions }] = await Promise.all([
        supabase.from('lessons').select('unit_id, title, body').in('unit_id', unitIds).eq('status', 'active'),
        supabase
          .from('questions')
          .select('id, unit_id, type, difficulty, status, current_version_id')
          .in('unit_id', unitIds)
          .order('created_at'),
      ]);
      const versionIds = (questions ?? []).map((q) => q.current_version_id as string).filter(Boolean);
      const [{ data: versions }, { data: keys }] = await Promise.all([
        supabase.from('question_versions').select('id, prompt, content, validation').in('id', versionIds),
        supabase.from('question_answer_keys').select('question_version_id, answer, explanation').in('question_version_id', versionIds),
      ]);
      const versionById = new Map((versions ?? []).map((v) => [v.id as string, v]));
      const keyByVersion = new Map((keys ?? []).map((k) => [k.question_version_id as string, k]));
      const lessonByUnit = new Map((lessons ?? []).map((l) => [l.unit_id as string, l]));

      return (units ?? []).map((u) => ({
        id: u.id as string,
        topic: u.topic as string,
        statement: u.statement as string,
        sourceQuote: u.source_quote as string,
        locations: u.locations as string[],
        importance: u.importance as ContentUnit['importance'],
        lesson: lessonByUnit.has(u.id as string)
          ? { title: lessonByUnit.get(u.id as string)!.title as string, body: lessonByUnit.get(u.id as string)!.body as string }
          : null,
        questions: (questions ?? [])
          .filter((q) => q.unit_id === u.id)
          .map((q) => {
            const v = versionById.get(q.current_version_id as string);
            const k = keyByVersion.get(q.current_version_id as string);
            return {
              id: q.id as string,
              type: q.type as QuestionType,
              difficulty: q.difficulty as number,
              status: q.status as QuestionStatus,
              prompt: (v?.prompt as string) ?? '',
              content: (v?.content ?? {}) as ContentQuestion['content'],
              answer: (k?.answer ?? null) as Record<string, unknown> | null,
              explanation: (k?.explanation as string | undefined) ?? null,
              validation: (v?.validation ?? null) as ContentQuestion['validation'],
            };
          }),
      }));
    },
    enabled,
  });
}

// ── Phase 2b: refresh, photo questions, review, editing, custom questions ────

/**
 * After an admin edits a dish or SOP: re-generate it if it was generated
 * before and its text changed. Fire-and-forget — the server queues and
 * processes in the background, and quietly does nothing otherwise.
 */
export function refreshTrainingContent(
  companyId: string,
  sources?: { type: SourceType; id: string }[],
): Promise<{ queued: number }> {
  return invoke<{ queued: number }>({ action: 'refresh', companyId, sources });
}

function useInvalidateContent() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ['training-content'] });
}

/** Creates "Which dish is this?" questions for photographed dishes (no AI). */
export function useSyncPhotoQuestions() {
  const { company } = useAuth();
  const invalidate = useInvalidateContent();
  return useMutation({
    mutationFn: async (): Promise<{ dishes_added: number; dishes_retired: number }> => {
      const { data, error } = await supabase.rpc('sync_photo_questions', { p_company: company!.id });
      if (error) throw new Error(error.message);
      return data as { dishes_added: number; dishes_retired: number };
    },
    onSuccess: () => void invalidate(),
  });
}

/** Approve or restore ('active'), pull ('retired') or reject a question. */
export function useSetQuestionStatus() {
  const invalidate = useInvalidateContent();
  return useMutation({
    mutationFn: async ({ id, status }: { id: string; status: 'active' | 'retired' | 'rejected' }) => {
      const { error } = await supabase.rpc('set_question_status', { p_question: id, p_status: status });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => void invalidate(),
  });
}

export interface QuestionEdit {
  id: string;
  prompt: string;
  content: Record<string, unknown>;
  imagePaths?: string[];
  answer: Record<string, unknown>;
  explanation: string;
}

/** Saves an edit as a new version of the question and makes it live. */
export function useEditQuestion() {
  const invalidate = useInvalidateContent();
  return useMutation({
    mutationFn: async (edit: QuestionEdit) => {
      const { error } = await supabase.rpc('edit_question', {
        p_question: edit.id,
        p_prompt: edit.prompt,
        p_content: edit.content,
        p_image_paths: edit.imagePaths ?? [],
        p_answer: edit.answer,
        p_explanation: edit.explanation,
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => void invalidate(),
  });
}

/** Questions waiting for an admin: pending review. */
export function useReviewQueue() {
  const { company } = useAuth();
  return useQuery({
    queryKey: ['training-content', 'review', company?.id ?? ''],
    queryFn: async (): Promise<(ContentQuestion & { statement: string })[]> => {
      const { data: qs, error } = await supabase
        .from('questions')
        .select('id, type, difficulty, status, current_version_id, knowledge_units!inner(statement)')
        .eq('company_id', company!.id)
        .eq('status', 'pending_review')
        .order('created_at')
        .limit(200);
      if (error) throw new Error(error.message);
      return hydrateQuestions(
        (qs ?? []).map((q) => ({
          ...q,
          statement: (q.knowledge_units as unknown as { statement: string }).statement,
        })),
      );
    },
    enabled: !!company,
  });
}

/** Admin-written questions, newest first. */
export function useCustomQuestions() {
  const { company } = useAuth();
  return useQuery({
    queryKey: ['training-content', 'custom', company?.id ?? ''],
    queryFn: async (): Promise<(ContentQuestion & { statement: string })[]> => {
      const { data: qs, error } = await supabase
        .from('questions')
        .select('id, type, difficulty, status, current_version_id, knowledge_units!inner(statement)')
        .eq('company_id', company!.id)
        .eq('origin', 'custom')
        .neq('status', 'retired')
        .order('created_at', { ascending: false });
      if (error) throw new Error(error.message);
      return hydrateQuestions(
        (qs ?? []).map((q) => ({
          ...q,
          statement: (q.knowledge_units as unknown as { statement: string }).statement,
        })),
      );
    },
    enabled: !!company,
  });
}

async function hydrateQuestions<
  T extends { id: unknown; type: unknown; difficulty: unknown; status: unknown; current_version_id: unknown; statement: string },
>(rows: T[]): Promise<(ContentQuestion & { statement: string })[]> {
  const versionIds = rows.map((q) => q.current_version_id as string).filter(Boolean);
  if (versionIds.length === 0) return [];
  const [{ data: versions }, { data: keys }] = await Promise.all([
    supabase.from('question_versions').select('id, prompt, content, image_paths, validation').in('id', versionIds),
    supabase
      .from('question_answer_keys')
      .select('question_version_id, answer, explanation')
      .in('question_version_id', versionIds),
  ]);
  const versionById = new Map((versions ?? []).map((v) => [v.id as string, v]));
  const keyByVersion = new Map((keys ?? []).map((k) => [k.question_version_id as string, k]));
  return rows.map((q) => {
    const v = versionById.get(q.current_version_id as string);
    const k = keyByVersion.get(q.current_version_id as string);
    return {
      id: q.id as string,
      type: q.type as QuestionType,
      difficulty: q.difficulty as number,
      status: q.status as QuestionStatus,
      prompt: (v?.prompt as string) ?? '',
      content: (v?.content ?? {}) as ContentQuestion['content'],
      imagePaths: (v?.image_paths as string[] | undefined) ?? [],
      answer: (k?.answer ?? null) as Record<string, unknown> | null,
      explanation: (k?.explanation as string | undefined) ?? null,
      validation: (v?.validation ?? null) as ContentQuestion['validation'],
      statement: q.statement,
    };
  });
}

/** Uploads an image for a custom question; returns its public URL. */
export async function uploadTrainingImage(companyId: string, localUri: string): Promise<string> {
  const blob = await (await fetch(localUri)).blob();
  const ext = blob.type === 'image/png' ? 'png' : 'jpg';
  const path = `${companyId}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
  const { error } = await supabase.storage
    .from('training-media')
    .upload(path, blob, { contentType: blob.type || 'image/jpeg', upsert: false });
  if (error) throw new Error(error.message);
  return supabase.storage.from('training-media').getPublicUrl(path).data.publicUrl;
}

export interface CustomQuestionInput {
  /** The question's own photo, if it has one. */
  promptImage: string | null;
  prompt: string;
  /** Each option is text, a photo, or both. */
  options: { label: string; image: string | null }[];
  correctIndex: number;
  explanation: string;
}

export function useCreateCustomQuestion() {
  const { company } = useAuth();
  const invalidate = useInvalidateContent();
  return useMutation({
    mutationFn: async (input: CustomQuestionInput) => {
      const images = [input.promptImage, ...input.options.map((o) => o.image)].filter(
        (x): x is string => !!x,
      );
      const { error } = await supabase.rpc('create_custom_question', {
        p_company: company!.id,
        p_type: 'image_single',
        p_prompt: input.prompt,
        p_content: { image: input.promptImage, options: input.options },
        p_image_paths: images,
        p_answer: { correct_index: input.correctIndex },
        p_explanation: input.explanation,
        p_locations: [],
        p_positions: [],
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => void invalidate(),
  });
}

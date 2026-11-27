import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { QUERY_KEYS } from '../constants/queryKeys';
import type {
  ParsedQuestion,
  StoredQuestionFormat,
  QuizOption,
  QuizFilters,
  DbQuestionSource,
  QuestionSource,
} from '../types/quiz';
import { isDbQuestionSource, SPOT_THE_MISTAKE_PREFIX } from '../types/quiz';
import { isDeliverableLegacyFormat } from '../features/training/deliveryPolicy';

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const temp = a[i];
    const swap = a[j];
    if (temp !== undefined && swap !== undefined) {
      a[i] = swap;
      a[j] = temp;
    }
  }
  return a;
}

interface SourceRow {
  id: string;
  question: string;
  correct_answer: string;
  wrong_options: string[] | null;
  format?: string | null;
}

// sop_questions has no `format` column (correct_answer + wrong_options only,
// see supabase/migrations/009_sop_tables.sql) — empty wrong_options means
// open-answer, non-empty means single-select MC. menu_item_questions and
// general_questions always carry a real format, used as-is.
// Open-answer and spot-the-mistake questions are no longer delivered
// (deliveryPolicy) — including any old ones still marked active here.
function isDeliverable(q: ParsedQuestion): boolean {
  // Spot-the-mistake questions (a passage to find the error in) are retired too.
  return isDeliverableLegacyFormat(q.format) && !('passage' in q && q.passage);
}

export function parseSourceRow(row: SourceRow, sourceType: DbQuestionSource): ParsedQuestion {
  const wrongOptions = row.wrong_options ?? [];
  const format: StoredQuestionFormat = (row.format as StoredQuestionFormat | null) ?? (wrongOptions.length > 0 ? 'CS' : 'OA');

  const isSpotTheMistake = row.question.startsWith(SPOT_THE_MISTAKE_PREFIX) && wrongOptions.length > 0;
  const base = {
    id: row.id,
    sourceType,
    topics: [],
    positions: [],
    locations: [],
    item: '',
    question: isSpotTheMistake ? 'Spot the mistake' : row.question,
    imageUrl: null,
    ...(isSpotTheMistake ? { passage: row.question.slice(SPOT_THE_MISTAKE_PREFIX.length) } : {}),
  };

  if (format === 'OA' || wrongOptions.length === 0) {
    return { ...base, format: 'OA', modelAnswer: row.correct_answer };
  }

  const correctTexts = format === 'CM' ? row.correct_answer.split('; ') : [row.correct_answer];
  const optionTexts = [...correctTexts, ...wrongOptions];
  const options: QuizOption[] = shuffle(
    optionTexts.map((text) => ({ text, isCorrect: correctTexts.includes(text) })),
  );

  return { ...base, format, options };
}

// ── SOP-sourced questions ────────────────────────────────────────────────────
// Mirrors sopService.ts's fetchSopsForLocationPosition exactly: 'all' in an
// assignment row is a wildcard (applies to every position at that location);
// a caller position of 'all' (admin) means no position filter; when a SOP has
// both an exact-position and an 'all' version assigned, the exact one wins.

async function fetchAssignedSopVersionIds(location: string, position: string): Promise<string[]> {
  let assignQuery = supabase
    .from('sop_version_assignments')
    .select('sop_id, sop_version_id, position')
    .eq('location', location);
  if (position !== 'all') assignQuery = assignQuery.in('position', [position, 'all']);
  const { data, error } = await assignQuery;
  if (error) throw new Error(error.message);

  let assignments = data ?? [];
  if (position !== 'all') {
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
  return assignments.map((a) => a.sop_version_id as string);
}

async function fetchSopQuizQuestions(location: string, position: string): Promise<ParsedQuestion[]> {
  const versionIds = await fetchAssignedSopVersionIds(location, position);
  if (versionIds.length === 0) return [];
  const { data, error } = await supabase
    .from('sop_questions')
    .select('id, question, correct_answer, wrong_options')
    .in('sop_version_id', versionIds)
    .eq('status', 'active');
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => parseSourceRow(row, 'sop')).filter(isDeliverable);
}

// ── Menu-item-sourced questions ──────────────────────────────────────────────

async function fetchMenuItemQuizQuestions(location: string): Promise<ParsedQuestion[]> {
  const { data, error } = await supabase
    .from('menu_item_questions')
    .select('id, question, format, correct_answer, wrong_options')
    .eq('status', 'active')
    .contains('locations', [location]);
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => parseSourceRow(row, 'menu_item')).filter(isDeliverable);
}

// ── Standalone questions ─────────────────────────────────────────────────────
// locations/positions empty = unrestricted, matching the convention used
// throughout the app (e.g. chat/index.ts's menu-item location filtering).

async function fetchGeneralQuizQuestions(location: string, position: string): Promise<ParsedQuestion[]> {
  const { data, error } = await supabase
    .from('general_questions')
    .select('id, question, format, correct_answer, wrong_options, locations, positions')
    .eq('status', 'active');
  if (error) throw new Error(error.message);
  return (data ?? [])
    .filter((row) => {
      const locs = (row.locations as string[] | null) ?? [];
      if (locs.length > 0 && !locs.includes(location)) return false;
      if (position === 'all') return true;
      const positions = (row.positions as string[] | null) ?? [];
      return positions.length === 0 || positions.includes(position);
    })
    .map((row) => parseSourceRow(row, 'general'))
    .filter(isDeliverable);
}

// ── Fetch specific questions by id (used by missed-questions practice) ──────

const SOURCE_TABLE: Record<DbQuestionSource, string> = {
  sop: 'sop_questions',
  menu_item: 'menu_item_questions',
  general: 'general_questions',
};

async function fetchQuestionsForSource(
  sourceType: DbQuestionSource,
  ids: string[],
): Promise<ParsedQuestion[]> {
  if (ids.length === 0) return [];
  const cols = sourceType === 'sop'
    ? 'id, question, correct_answer, wrong_options'
    : 'id, question, format, correct_answer, wrong_options';
  const { data, error } = await supabase
    .from(SOURCE_TABLE[sourceType])
    .select(cols)
    .in('id', ids)
    .returns<SourceRow[]>();
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => parseSourceRow(row, sourceType)).filter(isDeliverable);
}

// Generated (live-built menu photo) refs are skipped — there's no row to
// fetch; callers that need them rebuild them from menu data instead.
export async function fetchQuestionsByIds(
  refs: { sourceType: QuestionSource; id: string }[],
): Promise<ParsedQuestion[]> {
  const idsBySource: Record<DbQuestionSource, string[]> = { sop: [], menu_item: [], general: [] };
  for (const r of refs) if (isDbQuestionSource(r.sourceType)) idsBySource[r.sourceType].push(r.id);

  const results = await Promise.all(
    (Object.keys(idsBySource) as DbQuestionSource[]).map((sourceType) =>
      fetchQuestionsForSource(sourceType, idsBySource[sourceType]),
    ),
  );
  return results.flat();
}

// ── Combined ──────────────────────────────────────────────────────────────────

export async function fetchQuizQuestions(location: string, position: string): Promise<ParsedQuestion[]> {
  const [sop, menuItem, general] = await Promise.all([
    fetchSopQuizQuestions(location, position),
    fetchMenuItemQuizQuestions(location),
    fetchGeneralQuizQuestions(location, position),
  ]);
  return [...sop, ...menuItem, ...general];
}

export function useQuizQuestions(location: string, position: string) {
  return useQuery({
    queryKey: QUERY_KEYS.quizQuestions(location, position),
    queryFn: () => fetchQuizQuestions(location, position),
    staleTime: 1000 * 60 * 15,
    enabled: !!location && !!position,
  });
}

// ── Latest attempt (Home dashboard "last quiz score") ───────────────────────

export interface LatestQuizAttempt {
  score: number;
  completedAt: string;
  filters: QuizFilters;
}

async function fetchLatestQuizAttempt(userId: string): Promise<LatestQuizAttempt | null> {
  const { data, error } = await supabase
    .from('quiz_attempts')
    .select('score, completed_at, filters')
    .eq('user_id', userId)
    .order('completed_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data) return null;
  return { score: data.score, completedAt: data.completed_at, filters: data.filters as QuizFilters };
}

export function useLatestQuizAttempt(userId: string | undefined) {
  return useQuery({
    queryKey: QUERY_KEYS.quizAttempts(userId ?? ''),
    queryFn: () => fetchLatestQuizAttempt(userId!),
    enabled: !!userId,
    staleTime: 1000 * 30,
  });
}

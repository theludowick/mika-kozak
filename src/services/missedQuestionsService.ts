import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { QUERY_KEYS } from '../constants/queryKeys';
import { fetchQuestionsByIds } from './quizService';
import type { ParsedQuestion } from '../types/quiz';
import type { HistoryEntry } from '../features/quiz/streamFeed';

interface ResponseRow {
  question_source: ParsedQuestion['sourceType'];
  question_id: string;
  is_correct: boolean | null;
  answered_at: string;
}

// A question counts as an "unresolved miss" if the user's most recent
// response to it was wrong. RLS on quiz_responses already scopes rows to the
// calling user, so no explicit user filter is needed here. OA questions
// (is_correct null, never auto-graded) are excluded — there's nothing to
// "get right" to resolve them.
async function fetchUnresolvedMissedQuestions(): Promise<ParsedQuestion[]> {
  const { data, error } = await supabase
    .from('quiz_responses')
    .select('question_source, question_id, is_correct, answered_at')
    .not('is_correct', 'is', null)
    .order('answered_at', { ascending: true });
  if (error) throw new Error(error.message);

  const latestCorrectness = new Map<string, { sourceType: ParsedQuestion['sourceType']; id: string; correct: boolean }>();
  for (const row of (data ?? []) as ResponseRow[]) {
    const key = `${row.question_source}:${row.question_id}`;
    latestCorrectness.set(key, { sourceType: row.question_source, id: row.question_id, correct: !!row.is_correct });
  }

  const missedRefs = [...latestCorrectness.values()]
    .filter((v) => !v.correct)
    .map((v) => ({ sourceType: v.sourceType, id: v.id }));

  if (missedRefs.length === 0) return [];
  return fetchQuestionsByIds(missedRefs);
}

export function useMissedQuestions(userId: string | undefined) {
  return useQuery({
    queryKey: QUERY_KEYS.missedQuestions(userId ?? ''),
    queryFn: fetchUnresolvedMissedQuestions,
    enabled: !!userId,
    staleTime: 1000 * 30,
  });
}

// ── Answer history for the continuous stream's feed (spaced review + fresh
// question ordering, see features/quiz/streamFeed.ts). Bounded to the most
// recent rows so cost stays flat for long-time users; anything older than
// this window has long since graduated out of the 1/3/7-day review ladder.

const HISTORY_WINDOW = 2000;

export async function fetchQuizHistory(): Promise<HistoryEntry[]> {
  const { data, error } = await supabase
    .from('quiz_responses')
    .select('question_source, question_id, is_correct, answered_at')
    .not('is_correct', 'is', null)
    .order('answered_at', { ascending: false })
    .limit(HISTORY_WINDOW);
  if (error) throw new Error(error.message);
  return ((data ?? []) as ResponseRow[]).map((r) => ({
    key: `${r.question_source}:${r.question_id}`,
    isCorrect: !!r.is_correct,
    answeredAt: r.answered_at,
  }));
}

export function useQuizHistory(userId: string | undefined) {
  return useQuery({
    queryKey: QUERY_KEYS.quizHistory(userId ?? ''),
    queryFn: fetchQuizHistory,
    enabled: !!userId,
    staleTime: 1000 * 30,
  });
}

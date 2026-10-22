import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { QUERY_KEYS } from '../constants/queryKeys';
import { fetchQuizQuestions } from './quizService';
import { selectQuizOfDayQuestions, todayUtcDateString } from '../features/quiz/quizOfDaySeed';
import type { ParsedQuestion } from '../types/quiz';

async function fetchQuizOfDayQuestions(location: string, position: string): Promise<ParsedQuestion[]> {
  const pool = await fetchQuizQuestions(location, position);
  return selectQuizOfDayQuestions(pool, location, position, todayUtcDateString());
}

export function useQuizOfDayQuestions(location: string, position: string) {
  return useQuery({
    queryKey: QUERY_KEYS.quizOfDay(location, position, todayUtcDateString()),
    queryFn: () => fetchQuizOfDayQuestions(location, position),
    staleTime: 1000 * 60 * 15,
    enabled: !!location && !!position,
  });
}

export interface QuizOfDayStatus {
  completed: boolean;
  score: number | null;
}

async function fetchQuizOfDayStatus(userId: string, dateStr: string): Promise<QuizOfDayStatus> {
  const { data, error } = await supabase
    .from('quiz_attempts')
    .select('score')
    .eq('user_id', userId)
    .eq('is_quiz_of_day', true)
    .eq('quiz_of_day_date', dateStr)
    .order('completed_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return { completed: !!data, score: data?.score ?? null };
}

export function useQuizOfDayStatus(userId: string | undefined, dateStr: string = todayUtcDateString()) {
  return useQuery({
    queryKey: QUERY_KEYS.quizOfDayStatus(userId ?? '', dateStr),
    queryFn: () => fetchQuizOfDayStatus(userId!, dateStr),
    enabled: !!userId,
    staleTime: 1000 * 30,
  });
}

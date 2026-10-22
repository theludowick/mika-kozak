import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { QUERY_KEYS } from '../constants/queryKeys';
import { fetchQuestionsByIds } from './quizService';
import type { ParsedQuestion } from '../types/quiz';

// Read-side summary for the Quiz hub banner: recent accuracy, a rule-based
// coaching line, this week's coins and which of the last 7 days were played.
// Everything is derived from the user's own rows (RLS-scoped) and bounded —
// last 120 graded responses, last 7 days of points_ledger — so cost stays
// flat no matter how long someone has been using the app.

export const RECENT_RESPONSE_WINDOW = 120;
const RECENT_MISS_WINDOW = 4;
const MIN_TOPIC_ANSWERS = 5;
const STRONG_TOPIC_ACCURACY = 0.85;

export interface QuizHubInsights {
  /** Accuracy (0–100) over the last RECENT_RESPONSE_WINDOW graded answers; null if none yet. */
  recentAccuracy: number | null;
  recentAnswerCount: number;
  coachingLine: string;
  coinsLast7Days: number;
  /** Oldest → newest, last item is today (local time). */
  last7Days: { date: string; played: boolean }[];
}

interface ResponseRow {
  question_source: ParsedQuestion['sourceType'];
  question_id: string;
  is_correct: boolean;
}

function localDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five'];
function countWord(n: number): string {
  return NUMBER_WORDS[n] ?? String(n);
}

// Pure so it can be unit-tested without Supabase. `responses` is newest-first.
export function buildCoachingLine(responses: { isCorrect: boolean; topics: string[] }[]): string {
  if (responses.length === 0) {
    return 'Play your first round and we’ll show you where you shine.';
  }

  const byTopic = new Map<string, { correct: number; total: number }>();
  for (const r of responses) {
    for (const t of r.topics) {
      const s = byTopic.get(t) ?? { correct: 0, total: 0 };
      s.total++;
      if (r.isCorrect) s.correct++;
      byTopic.set(t, s);
    }
  }

  const recentMisses = responses.filter((r) => !r.isCorrect).slice(0, RECENT_MISS_WINDOW);
  if (recentMisses.length === 0) {
    return `No misses in your last ${responses.length} answers. Keep it rolling.`;
  }

  // Weakest = topic that shows up most in the most recent misses.
  const missTopicCounts = new Map<string, number>();
  for (const m of recentMisses) {
    for (const t of m.topics) missTopicCounts.set(t, (missTopicCounts.get(t) ?? 0) + 1);
  }
  const [weakTopic, weakCount] = [...missTopicCounts.entries()].sort((a, b) => b[1] - a[1])[0] ?? [
    null,
    0,
  ];

  // Strongest = best accuracy among topics with enough answers, excluding the weak one.
  const strong = [...byTopic.entries()]
    .filter(
      ([t, s]) =>
        t !== weakTopic &&
        s.total >= MIN_TOPIC_ANSWERS &&
        s.correct / s.total >= STRONG_TOPIC_ACCURACY,
    )
    .sort((a, b) => b[1].correct / b[1].total - a[1].correct / a[1].total)[0];

  const strongPart = strong ? `${strong[0]} is locked in. ` : '';
  if (recentMisses.length === 1) {
    const where = weakTopic ? `, in ${weakTopic}` : '';
    return `${strongPart}Just one miss in your last ${responses.length} answers${where}. Clean it up below.`;
  }
  if (!weakTopic || weakCount < 2) {
    return `${strongPart}Your recent misses are spread out. Review them to close the gaps.`;
  }
  const missesPhrase =
    weakCount === recentMisses.length
      ? `all of your last ${countWord(recentMisses.length)} misses were there`
      : `${countWord(weakCount)} of your last ${countWord(recentMisses.length)} misses were there`;
  return `${strongPart}${weakTopic} keeps slipping. ${missesPhrase.charAt(0).toUpperCase()}${missesPhrase.slice(1)}.`;
}

async function fetchQuizHubInsights(userId: string): Promise<QuizHubInsights> {
  const sevenDaysAgo = new Date();
  sevenDaysAgo.setHours(0, 0, 0, 0);
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);

  const [responsesRes, ledgerRes] = await Promise.all([
    supabase
      .from('quiz_responses')
      .select('question_source, question_id, is_correct')
      .not('is_correct', 'is', null)
      .order('answered_at', { ascending: false })
      .limit(RECENT_RESPONSE_WINDOW),
    supabase
      .from('points_ledger')
      .select('points, created_at')
      .eq('user_id', userId)
      .gte('created_at', sevenDaysAgo.toISOString()),
  ]);
  if (responsesRes.error) throw new Error(responsesRes.error.message);
  if (ledgerRes.error) throw new Error(ledgerRes.error.message);

  const rows = (responsesRes.data ?? []) as ResponseRow[];
  const correct = rows.filter((r) => r.is_correct).length;

  const refs = new Map<string, { sourceType: ParsedQuestion['sourceType']; id: string }>();
  for (const r of rows)
    refs.set(`${r.question_source}:${r.question_id}`, {
      sourceType: r.question_source,
      id: r.question_id,
    });
  const questions = refs.size > 0 ? await fetchQuestionsByIds([...refs.values()]) : [];
  const topicsByKey = new Map(questions.map((q) => [`${q.sourceType}:${q.id}`, q.topics]));

  const coachingLine = buildCoachingLine(
    rows.map((r) => ({
      isCorrect: r.is_correct,
      topics: topicsByKey.get(`${r.question_source}:${r.question_id}`) ?? [],
    })),
  );

  const ledger = (ledgerRes.data ?? []) as { points: number; created_at: string }[];
  const playedDays = new Set(ledger.map((l) => localDateKey(new Date(l.created_at))));
  const last7Days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(sevenDaysAgo);
    d.setDate(d.getDate() + i);
    const key = localDateKey(d);
    return { date: key, played: playedDays.has(key) };
  });

  return {
    recentAccuracy: rows.length > 0 ? Math.round((correct / rows.length) * 100) : null,
    recentAnswerCount: rows.length,
    coachingLine,
    coinsLast7Days: ledger.reduce((sum, l) => sum + l.points, 0),
    last7Days,
  };
}

export function useQuizHubInsights(userId: string | undefined) {
  return useQuery({
    queryKey: QUERY_KEYS.quizHubInsights(userId ?? ''),
    queryFn: () => fetchQuizHubInsights(userId!),
    enabled: !!userId,
    staleTime: 1000 * 30,
  });
}

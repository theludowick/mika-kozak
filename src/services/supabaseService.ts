import { supabase } from '../lib/supabase';
import type { Profile } from '../types/profile';
import type { QuizSession, QuizResults } from '../types/quiz';
import { gradedCorrectness, isDbQuestionSource } from '../types/quiz';

// ── Profile ─────────────────────────────────────────────────────────────────

export async function getProfile(userId: string): Promise<Profile | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .single();

  if (error) {
    if (error.code === 'PGRST116') return null; // row not found
    throw error;
  }
  return data as Profile;
}

export async function upsertProfile(profile: Partial<Profile> & { id: string }): Promise<void> {
  const { error } = await supabase.from('profiles').upsert({
    ...profile,
    updated_at: new Date().toISOString(),
  });
  if (error) throw error;
}

// ── Quiz attempts ────────────────────────────────────────────────────────────
// Writes both the session summary (quiz_attempts) and a per-question response
// log (quiz_responses) — the latter is the raw signal an eventual adaptive-
// difficulty system needs (is_correct, response_time_ms), captured from day
// one even though nothing reads it yet.

export async function saveQuizAttempt(
  userId: string,
  session: QuizSession,
  results: QuizResults,
): Promise<string> {
  const { data, error } = await supabase
    .from('quiz_attempts')
    .insert({
      user_id: userId,
      started_at: session.startedAt,
      completed_at: session.completedAt ?? new Date().toISOString(),
      score: results.score,
      correct_count: results.correctCount,
      incorrect_count: results.incorrectCount,
      total_questions: results.totalQuestions,
      filters: session.filters,
      is_quiz_of_day: session.isQuizOfDay,
      quiz_of_day_date: session.quizOfDayDate,
    })
    .select('id')
    .single();

  if (error) throw error;
  const attemptId = (data as { id: string }).id;

  const responses = session.questions
    .map((q, i) => {
      const ans = session.answers[i];
      const responseTimeMs = session.responseTimesMs[i] ?? null;
      if (!ans || ans.status === 'unanswered' || ans.status === 'skipped') return null;

      if (ans.status === 'answered_mc') {
        // Match pairs have no options (selectedIndices is always []).
        const options = 'options' in q ? q.options : [];
        const selectedTexts = ans.selectedIndices.map((idx) => options[idx]?.text).filter((t): t is string => !!t);
        return {
          attempt_id: attemptId,
          question_source: q.sourceType,
          question_id: q.id,
          is_correct: ans.isCorrect,
          selected_option: q.format !== 'CM' ? selectedTexts[0] ?? null : null,
          selected_options: q.format === 'CM' ? selectedTexts : null,
          response_time_ms: responseTimeMs,
        };
      }
      // answered_open
      return {
        attempt_id: attemptId,
        question_source: q.sourceType,
        question_id: q.id,
        is_correct: gradedCorrectness(ans),
        written_answer: ans.writtenAnswer,
        response_time_ms: responseTimeMs,
      };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null);

  if (responses.length > 0) {
    let { error: responsesError } = await supabase.from('quiz_responses').insert(responses);
    // 23514 = check_violation: the database hasn't been migrated to accept
    // the generated menu-photo sources yet (031_generated_question_sources).
    // Keep the stored-question responses rather than failing the whole save
    // — a throw here would also skip the gamification call for this attempt.
    if (responsesError?.code === '23514') {
      const stored = responses.filter((r) => isDbQuestionSource(r.question_source));
      responsesError = stored.length > 0
        ? (await supabase.from('quiz_responses').insert(stored)).error
        : null;
    }
    if (responsesError) throw responsesError;
  }

  return attemptId;
}

// ── Menu progress ────────────────────────────────────────────────────────────

export async function markMenuItemLearned(userId: string, menuItemId: string): Promise<void> {
  const { error } = await supabase.from('menu_item_progress').upsert({
    user_id: userId,
    menu_item_id: menuItemId,
    viewed_at: new Date().toISOString(),
    marked_learned: true,
    updated_at: new Date().toISOString(),
  });
  if (error) throw error;
}

export async function recordMenuItemView(userId: string, menuItemId: string): Promise<void> {
  const { error } = await supabase.from('menu_item_progress').upsert({
    user_id: userId,
    menu_item_id: menuItemId,
    viewed_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });
  if (error) throw error;
}

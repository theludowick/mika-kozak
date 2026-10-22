import { supabase } from '../lib/supabase';
import type { OpenAnswerGrade } from '../types/quiz';

// Scores a written answer against the model answer via the grade-open-answer
// edge function (Jev, falling back to Claude). Returns null when grading is
// unavailable — the caller then just reveals the model answer, ungraded, the
// way open answers always worked.
export async function gradeOpenAnswer(
  question: string,
  modelAnswer: string,
  answer: string,
): Promise<OpenAnswerGrade | null> {
  try {
    const { data, error } = await supabase.functions.invoke<OpenAnswerGrade>('grade-open-answer', {
      body: { question, modelAnswer, answer },
    });
    if (error || !data || typeof data.score !== 'number') return null;
    return {
      score: data.score,
      verdict: data.verdict,
      grader: data.grader,
      missedPoints: Array.isArray(data.missedPoints) ? data.missedPoints : [],
    };
  } catch {
    return null;
  }
}

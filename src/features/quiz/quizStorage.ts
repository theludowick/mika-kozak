import AsyncStorage from '@react-native-async-storage/async-storage';
import type { QuizSession } from '../../types/quiz';
import { isDeliverableLegacyFormat } from '../training/deliveryPolicy';

const KEY = 'quiz_session_in_progress';

export async function saveSession(session: QuizSession): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(session));
  } catch (e) {
    if (__DEV__) console.warn('[quizStorage] save failed', e);
  }
}

// A session saved before open-answer questions were retired (deliveryPolicy)
// may still hold some. Unanswered ones are dropped — keeping the parallel
// arrays aligned and the current position on the same next question —
// while answered ones stay so the session's score doesn't change.
function dropRetiredQuestions(session: QuizSession): QuizSession {
  const keep = session.questions.map(
    (q, i) => isDeliverableLegacyFormat(q.format) || session.answers[i]?.status !== 'unanswered',
  );
  if (keep.every(Boolean)) return session;
  const removedBefore = keep.slice(0, session.currentIndex).filter((k) => !k).length;
  return {
    ...session,
    questions: session.questions.filter((_, i) => keep[i]),
    answers: session.answers.filter((_, i) => keep[i]),
    responseTimesMs: session.responseTimesMs.filter((_, i) => keep[i]),
    currentIndex: session.currentIndex - removedBefore,
  };
}

export async function loadSession(): Promise<QuizSession | null> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as QuizSession;
    // Sessions saved by older builds may predate fields added since — backfill
    // so callers never have to guard against a missing/mismatched array.
    if (!Array.isArray(parsed.responseTimesMs) || parsed.responseTimesMs.length !== parsed.questions.length) {
      parsed.responseTimesMs = parsed.questions.map(() => null);
    }
    return dropRetiredQuestions(parsed);
  } catch (e) {
    if (__DEV__) console.warn('[quizStorage] load failed', e);
    return null;
  }
}

export async function clearSession(): Promise<void> {
  try {
    await AsyncStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}

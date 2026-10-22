import AsyncStorage from '@react-native-async-storage/async-storage';
import type { QuizSession } from '../../types/quiz';

const KEY = 'quiz_session_in_progress';

export async function saveSession(session: QuizSession): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(session));
  } catch (e) {
    if (__DEV__) console.warn('[quizStorage] save failed', e);
  }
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
    return parsed;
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

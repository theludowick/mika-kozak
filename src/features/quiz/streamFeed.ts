import type { ParsedQuestion } from '../../types/quiz';

// The continuous quiz is one endless stream, saved under the hood as sets of
// STREAM_SET_SIZE (each set = one quiz_attempt, so coins/streak/quests keep
// working unchanged). This module decides what goes into the next set:
//   1. spaced review — questions you missed, re-asked 1, 3 and 7 days later
//      (Leitner-style: a miss resets the ladder, each later correct answer
//      climbs one step, clearing all steps graduates the question);
//   2. fresh questions — never-seen first, then the ones you get wrong most,
//      then whatever you saw longest ago.
// The first set of the day is the daily challenge and is picked elsewhere
// (quizOfDaySeed) so everyone at a location gets the same ten.
// Pure so it can be unit-tested without Supabase.

export const STREAM_SET_SIZE = 10;
/** Days to wait before re-asking a missed question, per review step. */
export const REVIEW_INTERVAL_DAYS = [1, 3, 7] as const;
/** At most this many review questions per set, so a bad day doesn't turn the whole stream into reruns. */
export const MAX_REVIEWS_PER_SET = 4;
/** "Which is NOT correct" questions are rationed — a few are useful, a run of them is tiring. */
export const MAX_INCORRECT_FORMAT_PER_SET = 2;
/** Photo questions generated from the menu — a handful per set keeps them a treat, not the whole diet. */
export const MAX_VISUAL_PER_SET = 3;
export const MAX_MATCH_PER_SET = 1;
/** Guest-recommendation scenarios — the most effortful format, so two at most. */
export const MAX_GUEST_PER_SET = 2;

function isPhoto(q: ParsedQuestion): boolean {
  return q.sourceType === 'menu_photo' || q.sourceType === 'menu_photo_pick' || q.sourceType === 'menu_match';
}
function isGenerated(q: ParsedQuestion): boolean {
  return isPhoto(q) || q.sourceType === 'menu_guest';
}

/** Menu items a generated question is about — two questions on the same dish in one set would give each other away. */
function menuItemIds(q: ParsedQuestion): string[] {
  if (!isGenerated(q)) return [];
  return q.format === 'MP' ? q.pairs.map((p) => p.id) : [q.id];
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function questionKey(q: Pick<ParsedQuestion, 'sourceType' | 'id'>): string {
  return `${q.sourceType}:${q.id}`;
}

export interface HistoryEntry {
  key: string;
  isCorrect: boolean;
  /** ISO timestamp */
  answeredAt: string;
}

interface QuestionStats {
  correct: number;
  total: number;
  lastSeenAt: number;
  /** null = not in review (never missed, or graduated). */
  reviewStep: number | null;
  /** When the current review step started (the miss, or the last correct review answer). */
  reviewSince: number;
}

function summarize(history: HistoryEntry[]): Map<string, QuestionStats> {
  const sorted = [...history].sort((a, b) => (a.answeredAt < b.answeredAt ? -1 : 1));
  const stats = new Map<string, QuestionStats>();
  for (const h of sorted) {
    const t = Date.parse(h.answeredAt);
    const s = stats.get(h.key) ?? {
      correct: 0,
      total: 0,
      lastSeenAt: 0,
      reviewStep: null,
      reviewSince: 0,
    };
    s.total++;
    s.lastSeenAt = t;
    if (h.isCorrect) {
      s.correct++;
      // Only a correct answer given once the step's wait is over counts as
      // climbing — getting it right again five minutes after missing it
      // doesn't prove it stuck.
      if (s.reviewStep !== null) {
        const wait = (REVIEW_INTERVAL_DAYS[s.reviewStep] ?? 0) * DAY_MS;
        if (t - s.reviewSince >= wait) {
          s.reviewStep = s.reviewStep + 1 >= REVIEW_INTERVAL_DAYS.length ? null : s.reviewStep + 1;
          s.reviewSince = t;
        }
      }
    } else {
      s.reviewStep = 0;
      s.reviewSince = t;
    }
    stats.set(h.key, s);
  }
  return stats;
}

/** Keys of questions whose review is due at `now`, most overdue first. */
export function dueReviewKeys(history: HistoryEntry[], now: number): string[] {
  const due: { key: string; overdue: number }[] = [];
  for (const [key, s] of summarize(history)) {
    if (s.reviewStep === null) continue;
    const dueAt = s.reviewSince + (REVIEW_INTERVAL_DAYS[s.reviewStep] ?? 0) * DAY_MS;
    if (now >= dueAt) due.push({ key, overdue: now - dueAt });
  }
  return due.sort((a, b) => b.overdue - a.overdue).map((d) => d.key);
}

function shuffle<T>(arr: T[], rand: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = a[i] as T;
    a[i] = a[j] as T;
    a[j] = tmp;
  }
  return a;
}

export interface StreamSet {
  questions: ParsedQuestion[];
  /** Keys of the questions in this set that are spaced-review repeats. */
  reviewKeys: string[];
}

export function buildStreamSet({
  pool,
  history,
  excludeKeys,
  now = Date.now(),
  size = STREAM_SET_SIZE,
  rand = Math.random,
}: {
  /** Every question the user can currently be asked (active, assigned to their location/position). */
  pool: ParsedQuestion[];
  history: HistoryEntry[];
  /** Questions already asked in this stream — not repeated until the pool runs dry. */
  excludeKeys: Iterable<string>;
  now?: number;
  size?: number;
  rand?: () => number;
}): StreamSet {
  const byKey = new Map(pool.map((q) => [questionKey(q), q]));
  const excluded = new Set(excludeKeys);
  // Small pools: once everything has been asked this stream, start over
  // rather than ending — the stream never runs out.
  const available = [...byKey.keys()].filter((k) => !excluded.has(k));
  const candidates = new Set(available.length > 0 ? available : byKey.keys());

  const picked: string[] = [];
  let incorrectFormatCount = 0;
  let visualCount = 0;
  let matchCount = 0;
  let guestCount = 0;
  const usedMenuItems = new Set<string>();
  const tryPick = (key: string): boolean => {
    const q = byKey.get(key);
    if (!q || !candidates.has(key) || picked.includes(key)) return false;
    if (q.format === 'CI' && incorrectFormatCount >= MAX_INCORRECT_FORMAT_PER_SET) return false;
    const itemIds = menuItemIds(q);
    if (isPhoto(q) && visualCount >= MAX_VISUAL_PER_SET) return false;
    if (q.format === 'MP' && matchCount >= MAX_MATCH_PER_SET) return false;
    if (q.sourceType === 'menu_guest' && guestCount >= MAX_GUEST_PER_SET) return false;
    if (itemIds.some((id) => usedMenuItems.has(id))) return false;
    if (q.format === 'CI') incorrectFormatCount++;
    if (isPhoto(q)) visualCount++;
    if (q.format === 'MP') matchCount++;
    if (q.sourceType === 'menu_guest') guestCount++;
    itemIds.forEach((id) => usedMenuItems.add(id));
    picked.push(key);
    return true;
  };

  const reviewKeys: string[] = [];
  for (const key of dueReviewKeys(history, now)) {
    if (reviewKeys.length >= MAX_REVIEWS_PER_SET || picked.length >= size) break;
    if (tryPick(key)) reviewKeys.push(key);
  }

  // Fresh questions in three tiers, shuffled within each so sets don't feel
  // like the same list in the same order.
  const stats = summarize(history);
  const unseen: string[] = [];
  const shaky: { key: string; accuracy: number }[] = [];
  const known: { key: string; lastSeenAt: number }[] = [];
  for (const key of candidates) {
    const s = stats.get(key);
    if (!s) unseen.push(key);
    else if (s.correct < s.total) shaky.push({ key, accuracy: s.correct / s.total });
    else known.push({ key, lastSeenAt: s.lastSeenAt });
  }
  const ordered = [
    ...shuffle(unseen, rand),
    ...shuffle(shaky, rand)
      .sort((a, b) => a.accuracy - b.accuracy)
      .map((s) => s.key),
    ...shuffle(known, rand)
      .sort((a, b) => a.lastSeenAt - b.lastSeenAt)
      .map((s) => s.key),
  ];
  for (const key of ordered) {
    if (picked.length >= size) break;
    tryPick(key);
  }
  // The rations can leave a set short on a pool that's mostly CI or mostly
  // photos — top up rather than serve a stub set, but still never put two
  // questions about the same dish side by side.
  for (const key of ordered) {
    if (picked.length >= size) break;
    const q = byKey.get(key);
    if (!q || picked.includes(key)) continue;
    const itemIds = menuItemIds(q);
    if (itemIds.some((id) => usedMenuItems.has(id))) continue;
    itemIds.forEach((id) => usedMenuItems.add(id));
    picked.push(key);
  }

  // Mix reviews in with fresh questions instead of front-loading every repeat.
  const questions = shuffle(picked, rand)
    .map((k) => byKey.get(k))
    .filter((q): q is ParsedQuestion => !!q);
  return { questions, reviewKeys };
}

/** Keys whose most recent answer was wrong — the "unresolved misses" set, from history alone. */
export function latestWrongKeys(history: HistoryEntry[]): Set<string> {
  const latest = new Map<string, HistoryEntry>();
  for (const h of history) {
    const cur = latest.get(h.key);
    if (!cur || h.answeredAt > cur.answeredAt) latest.set(h.key, h);
  }
  return new Set([...latest.values()].filter((h) => !h.isCorrect).map((h) => h.key));
}

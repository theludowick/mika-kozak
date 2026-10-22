import type { ParsedQuestion } from '../../types/quiz';

export const QUIZ_OF_DAY_QUESTION_COUNT = 10;

/** UTC calendar date (YYYY-MM-DD) — the shared "day" boundary for Quiz of the Day, matching the server's streak/quest date convention. */
export function todayUtcDateString(): string {
  return new Date().toISOString().slice(0, 10);
}

// xmur3 — turns an arbitrary string into a 32-bit seed for mulberry32.
function hashSeed(str: string): number {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^= h >>> 16) >>> 0;
}

// mulberry32 — small, fast, deterministic PRNG given a 32-bit seed.
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seededShuffle<T>(items: T[], seed: number): T[] {
  const rand = mulberry32(seed);
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const temp = a[i];
    const swap = a[j];
    if (temp !== undefined && swap !== undefined) {
      a[i] = swap;
      a[j] = temp;
    }
  }
  return a;
}

/**
 * Deterministically picks the same N questions for every user at the same
 * (location, position) on the same UTC date, with zero server coordination:
 * both clients fetch the same active-question pool, sort it into a canonical
 * order (DB row order across the three unioned source tables isn't stable),
 * then shuffle with a PRNG seeded from (location, position, date).
 */
export function selectQuizOfDayQuestions(
  pool: ParsedQuestion[],
  location: string,
  position: string,
  dateStr: string,
  count: number = QUIZ_OF_DAY_QUESTION_COUNT,
): ParsedQuestion[] {
  const sorted = [...pool].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const seed = hashSeed(`${location}|${position}|${dateStr}`);
  return seededShuffle(sorted, seed).slice(0, count);
}

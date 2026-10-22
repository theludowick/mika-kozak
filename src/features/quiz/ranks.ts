// Rank ladder for the Quiz hub. Ranks are earned by total correct answers
// (user_stats.total_correct_answers), so they only ever go up and reward
// knowledge rather than daily-bonus farming. Thresholds/titles live here as a
// constant for now; move to a table if companies need their own ladders.

export interface Rank {
  title: string;
  minCorrect: number;
}

export const RANKS: readonly Rank[] = [
  { title: 'Fresh Apron', minCorrect: 0 },
  { title: 'Prep Cook Apprentice', minCorrect: 25 },
  { title: 'Napkin Folding Prodigy', minCorrect: 75 },
  { title: 'Mise en Place Maestro', minCorrect: 150 },
  { title: 'Certified Sauce Custodian', minCorrect: 300 },
  { title: 'Grand Duke of Garnish', minCorrect: 500 },
  { title: 'Sommelier of Small Talk', minCorrect: 800 },
  { title: 'Captain of the Pass', minCorrect: 1200 },
  { title: 'Keeper of the Specials', minCorrect: 1800 },
  { title: 'Legend of the Line', minCorrect: 2500 },
];

export interface RankProgress {
  current: Rank;
  next: Rank | null;
  totalCorrect: number;
  /** 0–1 progress from the current rank's threshold to the next one (1 at max rank). */
  fraction: number;
}

export function getRankProgress(totalCorrect: number): RankProgress {
  let idx = 0;
  for (let i = 0; i < RANKS.length; i++) {
    if (totalCorrect >= RANKS[i]!.minCorrect) idx = i;
  }
  const current = RANKS[idx]!;
  const next = RANKS[idx + 1] ?? null;
  const fraction = next
    ? (totalCorrect - current.minCorrect) / (next.minCorrect - current.minCorrect)
    : 1;
  return { current, next, totalCorrect, fraction: Math.max(0, Math.min(1, fraction)) };
}

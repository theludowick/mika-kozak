// Engagement rules for the Train tab — XP, levels, the weekly streak and
// achievements. Pure logic, no I/O, so the training edge function runs it and
// jest tests it (__tests__/engagement.test.ts). Kept apart from learning.ts on
// purpose: XP rewards effort and progress, it never stands in for competence.
//
//   answerXp         the one XP award an answer earns (highest rule only)
//   levelFor         total XP → level, title band and progress to next level
//   weeklyStreak     daily session credits → weeks met, streak, recovery
//   newAchievements  which achievements a finished session unlocks
//   pickChallenges   this week's 2–3 challenges, from the person's gaps
//   challengeProgress  how far along each one is, from this week's XP rows
//   professionalRank Beginner → Expert eligibility from coverage and recall

/** Stored on every XP row, credit and unlock so a rule change can be told apart. */
export const ENGAGEMENT_RULES_VERSION = 1;

// ── XP ───────────────────────────────────────────────────────────────────────

export const XP = {
  new_correct: 10,
  review: 15,
  weak_mastered: 25,
  challenge: 30,
  daily_session: 20,
  weekly_challenge: 40,
  practical_signoff: 50,
} as const;
export type XpRule = keyof typeof XP | 'weak_correct' | 'coins_conversion';

/** A weak spot only counts as mastered when it's recalled after a real gap. */
export const WEAK_MASTERED_GAP_DAYS = 1;

export interface AnswerXpInput {
  correct: boolean;
  /** The planner's role for this item: warmup, review, weak, new, challenge, practice. */
  role: string;
  /** No memory state yet for this fact (first time it's asked). */
  isNew: boolean;
  /** The fact was due for review when it was answered. */
  wasDue: boolean;
  /** Days since this fact was last answered; null when never. */
  daysSinceLast: number | null;
}

/**
 * The single award for one answer — only the highest rule applies. Wrong
 * answers, and re-answering facts that are neither new nor due (an easy
 * warm-up, free practice on something already solid), earn nothing, so XP
 * can't be farmed.
 */
export function answerXp(input: AnswerXpInput): { rule: XpRule; xp: number } | null {
  if (!input.correct) return null;
  if (input.role === 'challenge') return { rule: 'challenge', xp: XP.challenge };
  if (input.role === 'weak') {
    const mastered = input.daysSinceLast !== null && input.daysSinceLast >= WEAK_MASTERED_GAP_DAYS;
    return mastered
      ? { rule: 'weak_mastered', xp: XP.weak_mastered }
      : { rule: 'weak_correct', xp: XP.new_correct };
  }
  if (input.isNew) return { rule: 'new_correct', xp: XP.new_correct };
  if (input.wasDue) return { rule: 'review', xp: XP.review };
  return null;
}

// ── Levels ───────────────────────────────────────────────────────────────────

/** One title per three levels; the last one holds from level 28 up. */
export const LEVEL_TITLES = [
  'Fresh Apron',
  'Prep Cook Apprentice',
  'Napkin Folding Prodigy',
  'Mise en Place Maestro',
  'Certified Sauce Custodian',
  'Grand Duke of Garnish',
  'Sommelier of Small Talk',
  'Captain of the Pass',
  'Keeper of the Specials',
  'Legend of the Line',
] as const;

const XP_PER_LEVEL_STEP = 50;

/** Total XP needed to reach a level: level = floor(sqrt(xp / 50)) + 1. */
export function xpForLevel(level: number): number {
  return XP_PER_LEVEL_STEP * (level - 1) ** 2;
}

export interface LevelInfo {
  xp: number;
  level: number;
  title: string;
  /** XP at the start of this level and at the start of the next. */
  levelXp: number;
  nextLevelXp: number;
}

export function levelFor(xp: number): LevelInfo {
  const total = Math.max(0, Math.floor(xp));
  const level = Math.floor(Math.sqrt(total / XP_PER_LEVEL_STEP)) + 1;
  const band = Math.min(LEVEL_TITLES.length - 1, Math.floor((level - 1) / 3));
  return {
    xp: total,
    level,
    title: LEVEL_TITLES[band]!,
    levelXp: xpForLevel(level),
    nextLevelXp: xpForLevel(level + 1),
  };
}

// ── Weekly streak ────────────────────────────────────────────────────────────

export const WEEKLY_GOAL = 3;
/** One missed week can be recovered (by meeting the next) per this many weeks. */
export const RECOVERY_EVERY_WEEKS = 8;

/** A finished session earns the day's streak credit if it had real work in it. */
export function isSubstantive(summary: { questions: number; answered: number }): boolean {
  return summary.answered > 0 && summary.answered >= Math.min(5, summary.questions);
}

/** Monday of the week containing a YYYY-MM-DD local date. */
export function weekStart(localDate: string): string {
  const d = new Date(`${localDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

function addWeeks(week: string, n: number): string {
  const d = new Date(`${week}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 7 * n);
  return d.toISOString().slice(0, 10);
}

export type WeekState = 'met' | 'missed' | 'recovered' | 'in_progress';

export interface WeeklyStreak {
  /** Consecutive weeks met; a recovered week keeps it alive but doesn't add. */
  current: number;
  best: number;
  goal: number;
  /** Credits so far in the current week. */
  thisWeek: number;
  /** Last week was missed; meeting this week recovers it. */
  atRisk: boolean;
  recoveryAvailable: boolean;
  weeksMet: number;
  history: { week: string; credits: number; state: WeekState }[];
}

/**
 * Rebuilds the streak from the days that earned a credit (local dates, at
 * most one per day). Weeks start on Monday. A missed week stays on record as
 * missed unless the next week was met and no recovery was used in the
 * previous RECOVERY_EVERY_WEEKS weeks — then it's "recovered". Two misses in
 * a row always end the streak.
 */
export function weeklyStreak(
  creditDates: string[],
  today: string,
  goal = WEEKLY_GOAL,
): WeeklyStreak {
  const current = weekStart(today);
  const counts = new Map<string, number>();
  for (const date of new Set(creditDates)) {
    if (date > today) continue;
    const w = weekStart(date);
    counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  const weeks: string[] = [];
  for (let w = [...counts.keys()].sort()[0] ?? current; w <= current; w = addWeeks(w, 1)) {
    weeks.push(w);
  }

  const history: WeeklyStreak['history'] = [];
  let streak = 0;
  let best = 0;
  let weeksMet = 0;
  let lastRecovery: number | null = null;
  let atRisk = false;
  const canRecover = (i: number) =>
    lastRecovery === null || i - lastRecovery >= RECOVERY_EVERY_WEEKS;

  weeks.forEach((week, i) => {
    const credits = counts.get(week) ?? 0;
    const prev = history[i - 1];
    const prevMissed = prev?.state === 'missed';
    if (credits >= goal) {
      weeksMet++;
      if (prevMissed) {
        if (streak > 0 && canRecover(i - 1)) {
          prev.state = 'recovered';
          lastRecovery = i - 1;
        } else {
          streak = 0;
        }
      }
      streak++;
      history.push({ week, credits, state: 'met' });
    } else if (week === current) {
      // Still in progress: the streak lives on unless last week's miss can't
      // be recovered any more.
      if (prevMissed) {
        atRisk = streak > 0 && canRecover(i - 1);
        if (!atRisk) streak = 0;
      }
      history.push({ week, credits, state: 'in_progress' });
    } else {
      if (prevMissed) streak = 0;
      history.push({ week, credits, state: 'missed' });
    }
    best = Math.max(best, streak);
  });

  return {
    current: streak,
    best,
    goal,
    thisWeek: counts.get(current) ?? 0,
    atRisk,
    recoveryAvailable: canRecover(weeks.length - 1),
    weeksMet,
    history,
  };
}

// ── Achievements ─────────────────────────────────────────────────────────────

export interface AchievementDef {
  code: string;
  name: string;
  description: string;
  icon: string;
}

export const ACHIEVEMENTS: readonly AchievementDef[] = [
  {
    code: 'first_week',
    name: 'First Week',
    description: 'Meet your weekly goal for the first time',
    icon: '📅',
  },
  { code: 'on_fire', name: 'On Fire', description: 'Keep a 4-week streak', icon: '🔥' },
  {
    code: 'sharp_memory',
    name: 'Sharp Memory',
    description: 'Get 25 scheduled reviews right',
    icon: '🧠',
  },
  {
    code: 'precision',
    name: 'Precision',
    description: 'Finish a session of 6+ questions without a miss',
    icon: '🎯',
  },
  { code: 'comeback', name: 'Comeback', description: 'Master 5 weak spots', icon: '💪' },
  {
    code: 'product_expert',
    name: 'Product Expert',
    description: 'Meet 80% of the menu with 85% recall',
    icon: '🍽️',
  },
  {
    code: 'safety_master',
    name: 'Safety Master',
    description: 'Meet 80% of safety topics with 85% recall',
    icon: '🛡️',
  },
  { code: 'level_10', name: 'Level 10', description: 'Reach level 10', icon: '⭐' },
];

export const MASTERY_COVERAGE = 0.8;
export const MASTERY_RECALL = 0.85;

type AreaProgress = { coverage: number; recall: number | null };

export interface AchievementContext {
  level: number;
  streak: Pick<WeeklyStreak, 'current' | 'weeksMet'>;
  /** Lifetime counts of XP awards by rule. */
  reviewsCorrect: number;
  weakMastered: number;
  /** The session just finished. */
  session: { questions: number; answered: number; correct: number };
  areas: Partial<Record<'menu' | 'service' | 'safety', AreaProgress>>;
}

const mastered = (a?: AreaProgress) =>
  !!a && a.coverage >= MASTERY_COVERAGE && (a.recall ?? 0) >= MASTERY_RECALL;

/** Codes earned in this context that aren't unlocked yet, in display order. */
export function newAchievements(ctx: AchievementContext, unlocked: Iterable<string>): string[] {
  const have = new Set(unlocked);
  const earned: Record<string, boolean> = {
    first_week: ctx.streak.weeksMet >= 1,
    on_fire: ctx.streak.current >= 4,
    sharp_memory: ctx.reviewsCorrect >= 25,
    precision:
      ctx.session.questions >= 6 &&
      ctx.session.answered === ctx.session.questions &&
      ctx.session.correct === ctx.session.answered,
    comeback: ctx.weakMastered >= 5,
    product_expert: mastered(ctx.areas.menu),
    safety_master: mastered(ctx.areas.safety),
    level_10: ctx.level >= 10,
  };
  return ACHIEVEMENTS.map((a) => a.code).filter((code) => earned[code] && !have.has(code));
}

// ── Weekly challenges ────────────────────────────────────────────────────────

export type ChallengeCode = 'fix_weak' | 'reviews' | 'learn_new' | 'challenge' | 'weekly_goal';

export interface ChallengeDef {
  code: ChallengeCode;
  icon: string;
  /** XP rules whose awards count towards it; the weekly goal counts streak credits. */
  rules: readonly XpRule[];
  title: (target: number) => string;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export const CHALLENGES: Record<ChallengeCode, ChallengeDef> = {
  fix_weak: {
    code: 'fix_weak',
    icon: '💪',
    rules: ['weak_correct', 'weak_mastered'],
    title: (n) => `Fix ${plural(n, 'weak spot', 'weak spots')}`,
  },
  reviews: {
    code: 'reviews',
    icon: '🧠',
    rules: ['review'],
    title: (n) => `Get ${plural(n, 'review', 'reviews')} right`,
  },
  learn_new: {
    code: 'learn_new',
    icon: '📘',
    rules: ['new_correct'],
    title: (n) => `Learn ${plural(n, 'new fact', 'new facts')}`,
  },
  challenge: {
    code: 'challenge',
    icon: '🎯',
    rules: ['challenge'],
    title: (n) => `Solve ${plural(n, 'challenge question', 'challenge questions')}`,
  },
  weekly_goal: {
    code: 'weekly_goal',
    icon: '📅',
    rules: [],
    title: (n) => `Train on ${n} days this week`,
  },
};

export const CHALLENGES_PER_WEEK = 3;

export interface ChallengeGaps {
  /** Units with questions the person hasn't met yet. */
  unassessed: number;
  /** Units the planner treats as weak spots. */
  weak: number;
  /** Assessed units due for review before the week ends. */
  dueThisWeek: number;
  /** The planner gives this person challenge questions. */
  challengeReady: boolean;
}

/**
 * This week's challenges, most useful first: fix weak spots, keep up with
 * reviews, learn something new, then a challenge question. Targets are capped
 * at what's actually available, so every challenge can be finished; the
 * weekly goal fills any slot left over.
 */
export function pickChallenges(gaps: ChallengeGaps): { code: ChallengeCode; target: number }[] {
  const picks: { code: ChallengeCode; target: number }[] = [];
  if (gaps.weak > 0) picks.push({ code: 'fix_weak', target: Math.min(3, gaps.weak) });
  if (gaps.dueThisWeek > 0) picks.push({ code: 'reviews', target: Math.min(5, gaps.dueThisWeek) });
  if (gaps.unassessed > 0) picks.push({ code: 'learn_new', target: Math.min(5, gaps.unassessed) });
  if (gaps.challengeReady) picks.push({ code: 'challenge', target: 1 });
  const chosen = picks.slice(0, CHALLENGES_PER_WEEK);
  if (chosen.length < CHALLENGES_PER_WEEK)
    chosen.push({ code: 'weekly_goal', target: WEEKLY_GOAL });
  return chosen;
}

/** Award key for one challenge in one week, so it can only ever pay once. */
export function challengeAwardKey(
  userId: string,
  companyId: string,
  week: string,
  code: string,
): string {
  return `challenge:${userId}:${companyId}:${week}:${code}`;
}

/**
 * Progress on this week's challenges. awards are XP rows with the local date
 * they were earned; only those in today's week count.
 */
export function challengeProgress(
  chosen: { code: ChallengeCode; target: number }[],
  awards: { rule: string; localDate: string }[],
  creditDates: string[],
  today: string,
): { code: ChallengeCode; target: number; progress: number; done: boolean }[] {
  const week = weekStart(today);
  const inWeek = (date: string) => date <= today && weekStart(date) === week;
  const thisWeek = awards.filter((a) => inWeek(a.localDate));
  const credits = new Set(creditDates.filter(inWeek)).size;
  return chosen.map(({ code, target }) => {
    const rules: readonly string[] = CHALLENGES[code].rules;
    const count =
      code === 'weekly_goal' ? credits : thisWeek.filter((a) => rules.includes(a.rule)).length;
    return { code, target, progress: Math.min(count, target), done: count >= target };
  });
}

// ── Professional ranks ───────────────────────────────────────────────────────
// Competence, not effort: what share of the person's required material
// they've met (coverage) and how well they remember it (recall). Shown as
// eligibility; a manager confirms the rank in Phase 5.

export const PRO_RANKS = [
  { code: 'beginner', name: 'Beginner', coverage: 0, recall: 0 },
  { code: 'developing', name: 'Developing', coverage: 0.3, recall: 0.7 },
  { code: 'proficient', name: 'Proficient', coverage: 0.6, recall: 0.8 },
  { code: 'expert', name: 'Expert', coverage: 0.85, recall: 0.9 },
] as const;

export interface ProRank {
  code: string;
  name: string;
  coverage: number;
  recall: number;
  /** The next rank and what it needs; null at Expert. */
  next: { name: string; coverage: number; recall: number } | null;
}

export function professionalRank(
  areas: { total: number; assessed: number; recall: number | null }[],
): ProRank {
  const total = areas.reduce((s, a) => s + a.total, 0);
  const assessed = areas.reduce((s, a) => s + a.assessed, 0);
  const coverage = total ? assessed / total : 0;
  // Recall over everything assessed, weighted by how much each area has.
  const recall = assessed
    ? areas.reduce((s, a) => s + (a.recall ?? 0) * a.assessed, 0) / assessed
    : 0;
  // Tolerance so a person exactly on a threshold isn't failed by rounding.
  const meets = (value: number, needed: number) => value + 1e-9 >= needed;
  let i = 0;
  while (
    i + 1 < PRO_RANKS.length &&
    meets(coverage, PRO_RANKS[i + 1]!.coverage) &&
    meets(recall, PRO_RANKS[i + 1]!.recall)
  ) {
    i++;
  }
  const rank = PRO_RANKS[i]!;
  const next = PRO_RANKS[i + 1];
  return {
    code: rank.code,
    name: rank.name,
    coverage,
    recall,
    next: next ? { name: next.name, coverage: next.coverage, recall: next.recall } : null,
  };
}

// Engagement rules for the Train tab — XP, levels, the weekly streak and
// achievements. Pure logic, no I/O, so the training edge function runs it and
// jest tests it (__tests__/engagement.test.ts). Kept apart from learning.ts on
// purpose: XP rewards effort and progress, it never stands in for competence.
//
//   answerXp         the one XP award an answer earns (highest rule only)
//   levelFor         total XP → level, title band and progress to next level
//   weeklyStreak     daily session credits → weeks met, streak, recovery
//   newAchievements  which achievements a finished session unlocks

/** Stored on every XP row, credit and unlock so a rule change can be told apart. */
export const ENGAGEMENT_RULES_VERSION = 1;

// ── XP ───────────────────────────────────────────────────────────────────────

export const XP = {
  new_correct: 10,
  review: 15,
  weak_mastered: 25,
  challenge: 30,
  daily_session: 20,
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

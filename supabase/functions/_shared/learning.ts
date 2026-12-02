// The learning engine's pure logic — no I/O, no imports — so the training
// edge function runs it and jest tests it (__tests__/learning.test.ts).
//
//   grade        a response against the answer key, both in delivered terms
//                (option indices after shuffling), so the client never needs
//                to know the stored answer
//   rateAnswer   answer outcome → FSRS rating
//   planSession  which ~8 activities make up today's session
//   areaOf       which knowledge area a unit counts toward

// ── Grading ──────────────────────────────────────────────────────────────────

export type AnswerKey =
  /** single / scenario / image_single / multi: indices into the delivered options. */
  | { kind: 'choice'; correct: number[] }
  | { kind: 'truth'; value: boolean }
  /** order: delivered step indices, in the correct order. */
  | { kind: 'order'; order: number[] };

export type AnswerResponse = { choice: number[] } | { value: boolean } | { order: number[] };

export function grade(key: AnswerKey, response: AnswerResponse): boolean {
  switch (key.kind) {
    case 'choice': {
      if (!('choice' in response) || !Array.isArray(response.choice)) return false;
      const picked = new Set(response.choice);
      return picked.size === key.correct.length && key.correct.every((i) => picked.has(i));
    }
    case 'truth':
      return 'value' in response && response.value === key.value;
    case 'order':
      return (
        'order' in response &&
        Array.isArray(response.order) &&
        response.order.length === key.order.length &&
        key.order.every((step, i) => response.order[i] === step)
      );
  }
}

// ── FSRS rating ──────────────────────────────────────────────────────────────

export const RATING = { again: 1, hard: 2, good: 3, easy: 4 } as const;
export type Rating = (typeof RATING)[keyof typeof RATING];

/** Versioned so a later change to the mapping can be told apart in the data. */
export const RATING_RULES_VERSION = 1;

/**
 * wrong → Again · correct but slow → Hard · correct → Good ·
 * fast and correct on a review → Easy.
 * "Slow"/"fast" scale with how much there is to read.
 */
export function rateAnswer(input: {
  correct: boolean;
  latencyMs: number | null;
  isReview: boolean;
  readingChars: number;
}): Rating {
  if (!input.correct) return RATING.again;
  if (input.latencyMs === null) return RATING.good;
  const slowMs = 15_000 + input.readingChars * 60;
  const fastMs = 3_000 + input.readingChars * 20;
  if (input.latencyMs > slowMs) return RATING.hard;
  if (input.isReview && input.latencyMs < fastMs) return RATING.easy;
  return RATING.good;
}

// ── Areas ────────────────────────────────────────────────────────────────────

export type Area = 'menu' | 'service' | 'safety';

export const AREA_LABELS: Record<Area, string> = {
  menu: 'Menu',
  service: 'Service & SOPs',
  safety: 'Safety & allergens',
};

export function areaOf(unit: { sourceType: string; topic: string; importance: string }): Area {
  if (unit.importance === 'critical' || unit.topic === 'safety' || unit.topic === 'allergens_diet')
    return 'safety';
  return unit.sourceType === 'menu_item' ? 'menu' : 'service';
}

// ── Session planning ─────────────────────────────────────────────────────────

export type Importance = 'critical' | 'core' | 'background';

export interface UnitCandidate {
  unitId: string;
  importance: Importance;
  /** Units from the same dish/SOP share it; new units are taught source by source. */
  sourceKey: string;
  hasLesson: boolean;
  questions: { id: string; type: string; difficulty: number }[];
}

export interface KnowledgeState {
  due: string;
  /** 0 new · 1 learning · 2 review · 3 relearning */
  state: number;
  lapses: number;
  lastRating: number | null;
  lastQuestionId: string | null;
  lastReviewedAt: string | null;
}

export type PlanRole = 'warmup' | 'review' | 'weak' | 'new' | 'challenge' | 'practice';

export interface PlanItem {
  kind: 'lesson' | 'question';
  unitId: string;
  questionId?: string;
  role: PlanRole;
}

export const SESSION_SIZE = 8;

const IMPORTANCE_ORDER: Record<Importance, number> = { critical: 0, core: 1, background: 2 };

/** Deterministic PRNG so a plan is reproducible from its seed (tests, debugging). */
export function seededRandom(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}

export function shuffle<T>(items: T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** A weak spot: last answered wrong, being relearned, or forgotten twice. */
export function isWeak(k: Pick<KnowledgeState, 'lastRating' | 'state' | 'lapses'>): boolean {
  return k.lastRating === 1 || k.state === 3 || k.lapses >= 2;
}

/** Coverage at which the planner starts giving challenge questions. */
export const CHALLENGE_MIN_COVERAGE = 0.3;

/** A solidly known unit with a scenario or a harder question to stretch it. */
export function isChallengeCandidate(
  k: Pick<KnowledgeState, 'state'>,
  questions: { type: string; difficulty: number }[],
): boolean {
  return k.state === 2 && questions.some((q) => q.type === 'scenario' || q.difficulty >= 3);
}

/**
 * Quotas by how much of the material the person has already met: new hires
 * mostly learn, experienced staff mostly review, experts get challenges.
 */
function quotas(coverage: number): {
  review: number;
  weak: number;
  fresh: number;
  challenge: number;
} {
  if (coverage < CHALLENGE_MIN_COVERAGE) return { review: 2, weak: 1, fresh: 3, challenge: 0 };
  if (coverage < 0.8) return { review: 3, weak: 1, fresh: 2, challenge: 1 };
  return { review: 4, weak: 2, fresh: 1, challenge: 1 };
}

/**
 * Picks today's activities. Priority: overdue reviews → weak units → new
 * units (lesson card, then a question on it) → one challenge. Spare slots
 * are filled from the other buckets; if there's nothing left to do the plan
 * is simply shorter — never padded with repeats.
 *
 * Practice mode (a chosen area, outside the daily plan) also allows units
 * that aren't due, least recently reviewed first.
 */
export function planSession(input: {
  units: UnitCandidate[];
  knowledge: Map<string, KnowledgeState>;
  now: Date;
  seed: string;
  mode: 'today' | 'practice';
  size?: number;
  /** Assigned facts not finished yet — they come first, up to half the session. */
  priority?: Set<string>;
}): PlanItem[] {
  const size = input.size ?? SESSION_SIZE;
  const random = seededRandom(input.seed);
  const now = input.now.getTime();
  const units = input.units.filter((u) => u.questions.length > 0);
  if (units.length === 0) return [];

  const known = (u: UnitCandidate) => input.knowledge.get(u.unitId);
  const byImportance = (a: UnitCandidate, b: UnitCandidate) =>
    IMPORTANCE_ORDER[a.importance] - IMPORTANCE_ORDER[b.importance];

  const assessed = units.filter((u) => known(u));
  const due = assessed
    .filter((u) => Date.parse(known(u)!.due) <= now)
    .sort((a, b) => byImportance(a, b) || Date.parse(known(a)!.due) - Date.parse(known(b)!.due));
  const dueIds = new Set(due.map((u) => u.unitId));
  const weak = assessed
    .filter((u) => !dueIds.has(u.unitId))
    .filter((u) => isWeak(known(u)!))
    .sort((a, b) => known(b)!.lapses - known(a)!.lapses || byImportance(a, b));

  // New units, taught a source at a time (in a random source order), most
  // important first within each source.
  const freshBySource = new Map<string, UnitCandidate[]>();
  for (const u of units.filter((x) => !known(x)).sort(byImportance)) {
    freshBySource.set(u.sourceKey, [...(freshBySource.get(u.sourceKey) ?? []), u]);
  }
  const criticalFirst = (list: UnitCandidate[]) => (list[0]!.importance === 'critical' ? 0 : 1);
  const fresh = shuffle([...freshBySource.values()], random)
    .sort((a, b) => criticalFirst(a) - criticalFirst(b))
    .flat();

  const challengePool = assessed.filter((u) => isChallengeCandidate(known(u)!, u.questions));
  const practicePool =
    input.mode === 'practice'
      ? assessed
          .filter((u) => !dueIds.has(u.unitId))
          .sort(
            (a, b) =>
              Date.parse(known(a)!.lastReviewedAt ?? '1970-01-01') -
              Date.parse(known(b)!.lastReviewedAt ?? '1970-01-01'),
          )
      : [];

  const quota = quotas(assessed.length / units.length);
  const chosen = new Set<string>();
  const picks: { unit: UnitCandidate; role: PlanRole }[] = [];
  let slots = size;
  const cost = (u: UnitCandidate, role: PlanRole) => (role === 'new' && u.hasLesson ? 2 : 1);

  const take = (pool: UnitCandidate[], role: PlanRole, limit: number) => {
    let n = 0;
    for (const u of pool) {
      if (n >= limit || slots <= 0) break;
      if (chosen.has(u.unitId) || cost(u, role) > slots) continue;
      chosen.add(u.unitId);
      picks.push({ unit: u, role });
      slots -= cost(u, role);
      n++;
    }
  };

  // Assigned training first (today's session only): facts not met yet as
  // lesson + question, the rest as a review, filling at most half the session.
  if (input.mode === 'today' && input.priority?.size) {
    const assigned = units.filter((u) => input.priority!.has(u.unitId)).sort(byImportance);
    const budget = Math.ceil(size / 2);
    const start = slots;
    const queue: [UnitCandidate, PlanRole][] = [
      ...assigned.filter((u) => !known(u)).map((u): [UnitCandidate, PlanRole] => [u, 'new']),
      ...assigned.filter((u) => known(u)).map((u): [UnitCandidate, PlanRole] => [u, 'review']),
    ];
    for (const [u, role] of queue) {
      if (start - slots + cost(u, role) > budget) continue;
      take([u], role, 1);
    }
  }
  take(due, 'review', quota.review);
  take(weak, 'weak', quota.weak);
  take(fresh, 'new', quota.fresh);
  take(shuffle(challengePool, random), 'challenge', quota.challenge);
  // Spare slots: more of whatever is left, in priority order.
  take(due, 'review', size);
  take(weak, 'weak', size);
  take(fresh, 'new', size);
  take(practicePool, 'practice', size);

  // Order: an easy warm-up review first, then reviews, weak spots, new
  // material (lesson straight before its question) and the challenge last.
  const ROLE_ORDER: Record<PlanRole, number> = {
    warmup: 0,
    review: 1,
    practice: 1,
    weak: 2,
    new: 3,
    challenge: 4,
  };
  picks.sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role]);
  const firstReview = picks.find((p) => p.role === 'review' || p.role === 'practice');
  if (firstReview) {
    const easiest = Math.min(...firstReview.unit.questions.map((q) => q.difficulty));
    if (easiest <= 2) firstReview.role = 'warmup';
  }

  const usedTypes = new Map<string, number>();
  const plan: PlanItem[] = [];
  for (const { unit, role } of picks) {
    const question = pickQuestion(
      unit,
      role,
      known(unit)?.lastQuestionId ?? null,
      usedTypes,
      random,
    );
    usedTypes.set(question.type, (usedTypes.get(question.type) ?? 0) + 1);
    if (role === 'new' && unit.hasLesson) plan.push({ kind: 'lesson', unitId: unit.unitId, role });
    plan.push({ kind: 'question', unitId: unit.unitId, questionId: question.id, role });
  }
  return plan;
}

/**
 * One question for a unit: a different variant from last time, the easiest
 * for new and warm-up items, the hardest (scenarios first) for challenges,
 * otherwise a type the session hasn't used much yet.
 */
function pickQuestion(
  unit: UnitCandidate,
  role: PlanRole,
  lastQuestionId: string | null,
  usedTypes: Map<string, number>,
  random: () => number,
): { id: string; type: string; difficulty: number } {
  const fresh = unit.questions.filter((q) => q.id !== lastQuestionId);
  const pool = shuffle(fresh.length > 0 ? fresh : unit.questions, random);
  if (role === 'new' || role === 'warmup') {
    return pool.reduce((best, q) => (q.difficulty < best.difficulty ? q : best));
  }
  if (role === 'challenge') {
    const score = (q: { type: string; difficulty: number }) =>
      (q.type === 'scenario' ? 10 : 0) + q.difficulty;
    return pool.reduce((best, q) => (score(q) > score(best) ? q : best));
  }
  return pool.reduce((best, q) =>
    (usedTypes.get(q.type) ?? 0) < (usedTypes.get(best.type) ?? 0) ? q : best,
  );
}

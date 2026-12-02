// Team-progress rules for the manager dashboard — readiness buckets and what
// needs a manager's attention. Pure logic, no I/O, so the manager edge
// function runs it and jest tests it (__tests__/progress.test.ts). The
// per-person numbers it works on come from knowledgeStats.ts, the same maths
// staff see on their own Train home.
//
//   readiness        ready / developing / unassessed for one person
//   overallStats     one person's coverage and weighted recall across areas
//   rankAttention    orders the "needs your attention" list

// ── Readiness ────────────────────────────────────────────────────────────────

export interface ReadinessRules {
  /** Share of the person's material met. */
  coverage: number;
  /** Mean recall over what's been met. */
  recall: number;
  /** Share of critical facts met. */
  criticalCoverage: number;
  /** Below this coverage there isn't enough evidence to judge. */
  minEvidence: number;
}

/** Defaults agreed 2026-12-02; companies.settings.readiness can override them. */
export const READINESS_DEFAULTS: ReadinessRules = {
  coverage: 0.6,
  recall: 0.8,
  criticalCoverage: 0.8,
  minEvidence: 0.1,
};

/** A critical fact counts as overdue once its review is this many days late. */
export const CRITICAL_OVERDUE_DAYS = 3;

export type Readiness = 'ready' | 'developing' | 'unassessed';

export interface PersonStats {
  total: number;
  assessed: number;
  /** Mean recall over assessed facts; null when nothing is assessed. */
  recall: number | null;
  critical: { total: number; assessed: number; weak: number; overdue: number };
}

/** Merges per-area numbers into one person's totals. */
export function overallStats(
  areas: { total: number; assessed: number; recall: number | null }[],
  critical: PersonStats['critical'],
): PersonStats {
  const total = areas.reduce((s, a) => s + a.total, 0);
  const assessed = areas.reduce((s, a) => s + a.assessed, 0);
  const recall = assessed
    ? areas.reduce((s, a) => s + (a.recall ?? 0) * a.assessed, 0) / assessed
    : null;
  return { total, assessed, recall, critical };
}

/**
 * Ready needs enough of the material met and remembered, and the critical
 * facts met with none forgotten or overdue. Too little evidence is its own
 * bucket — never scored as failing.
 */
export function readiness(
  stats: PersonStats,
  rules: ReadinessRules = READINESS_DEFAULTS,
): Readiness {
  const coverage = stats.total ? stats.assessed / stats.total : 0;
  if (stats.total === 0 || coverage < rules.minEvidence) return 'unassessed';
  // Tolerance so someone exactly on a threshold isn't failed by rounding.
  const meets = (value: number, needed: number) => value + 1e-9 >= needed;
  const criticalOk =
    stats.critical.total === 0 ||
    (meets(stats.critical.assessed / stats.critical.total, rules.criticalCoverage) &&
      stats.critical.weak === 0 &&
      stats.critical.overdue === 0);
  return meets(coverage, rules.coverage) && meets(stats.recall ?? 0, rules.recall) && criticalOk
    ? 'ready'
    : 'developing';
}

/** Rules from companies.settings.readiness, falling back to the defaults per field. */
export function readinessRules(settings: unknown): ReadinessRules {
  const raw = (settings as { readiness?: Partial<ReadinessRules> } | null)?.readiness ?? {};
  const pick = (key: keyof ReadinessRules) => {
    const value = raw[key];
    return typeof value === 'number' && value >= 0 && value <= 1 ? value : READINESS_DEFAULTS[key];
  };
  return {
    coverage: pick('coverage'),
    recall: pick('recall'),
    criticalCoverage: pick('criticalCoverage'),
    minEvidence: pick('minEvidence'),
  };
}

// ── Needs your attention ─────────────────────────────────────────────────────

export type AttentionKind =
  'critical_gap' | 'topic_gap' | 'unclear_question' | 'reported_issue' | 'pending_review';

export interface AttentionItem {
  kind: AttentionKind;
  /** Stable id for the list (unit, topic, question or issue). */
  key: string;
  title: string;
  detail: string;
  /** How many people (or issues/questions) it affects. */
  count: number;
  /** Where its evidence lives in the app. */
  link: { screen: 'knowledge' | 'issues'; params: Record<string, string> };
}

/** Lower comes first: safety before knowledge gaps before content housekeeping. */
const KIND_ORDER: Record<AttentionKind, number> = {
  critical_gap: 0,
  topic_gap: 1,
  unclear_question: 2,
  reported_issue: 3,
  pending_review: 4,
};

/** A topic counts as a gap when recall over its assessed facts is below this… */
export const TOPIC_GAP_RECALL = 0.7;
/** …and at least this many people have been assessed on it. */
export const TOPIC_GAP_MIN_PEOPLE = 2;
/** A question is possibly unclear below this first-try accuracy… */
export const UNCLEAR_ACCURACY = 0.5;
/** …once at least this many people have tried it. */
export const UNCLEAR_MIN_PEOPLE = 5;
/** A critical fact is flagged once this many people are weak or overdue on it. */
export const CRITICAL_GAP_MIN_PEOPLE = 2;

/**
 * Highest priority first: by kind, then by how many people it affects.
 * Critical gaps always lead, however many other items there are.
 */
export function rankAttention(items: AttentionItem[], limit = 6): AttentionItem[] {
  return [...items]
    .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || b.count - a.count)
    .slice(0, limit);
}

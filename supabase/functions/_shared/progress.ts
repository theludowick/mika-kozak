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
  'critical_gap' | 'topic_gap' | 'unclear_question' | 'reported_issue' | 'pending_review'
  | 'overdue_assignment';

export interface AttentionItem {
  kind: AttentionKind;
  /** Stable id for the list (unit, topic, question or issue). */
  key: string;
  title: string;
  detail: string;
  /** How many people (or issues/questions) it affects. */
  count: number;
  /** Where its evidence lives in the app. */
  link: { screen: 'knowledge' | 'issues' | 'training'; params: Record<string, string> };
  /** Changes when the item does — a dismissal only holds while it matches. */
  fingerprint?: string;
  /** Shown, but a manager snoozed it (critical gaps can't be hidden). */
  snoozed?: boolean;
}

/** Lower comes first: safety before knowledge gaps before content housekeeping. */
const KIND_ORDER: Record<AttentionKind, number> = {
  critical_gap: 0,
  overdue_assignment: 1,
  topic_gap: 2,
  unclear_question: 3,
  reported_issue: 4,
  pending_review: 5,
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

// ── Assignments ──────────────────────────────────────────────────────────────

export type DueState = 'upcoming' | 'due_soon' | 'due_today' | 'overdue';

function dayDiff(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** Where a due date stands relative to today (both YYYY-MM-DD, local). */
export function dueState(dueDate: string, today: string): DueState {
  const days = dayDiff(today, dueDate);
  if (days < 0) return 'overdue';
  if (days === 0) return 'due_today';
  if (days === 1) return 'due_soon';
  return 'upcoming';
}

/**
 * One person's progress on an assignment: the assigned facts they train on,
 * and how many they've answered correctly since it was assigned.
 */
export function assignmentProgress(
  assignedUnits: string[],
  trainable: Set<string>,
  correctSince: Set<string>,
): { done: number; total: number; complete: boolean } {
  const mine = assignedUnits.filter((id) => trainable.has(id));
  const done = mine.filter((id) => correctSince.has(id)).length;
  return { done, total: mine.length, complete: mine.length > 0 && done === mine.length };
}

export type Reminder = 'assigned' | 'due' | 'overdue';

/**
 * Which reminder email is owed now, if any — each goes out once: when
 * assigned, the day before it's due, and the day after it's missed.
 * Nothing once the person has finished.
 */
export function reminderToSend(
  member: {
    complete: boolean;
    remindedAssigned: boolean;
    remindedDue: boolean;
    remindedOverdue: boolean;
  },
  dueDate: string,
  today: string,
): Reminder | null {
  if (member.complete) return null;
  if (!member.remindedAssigned) return 'assigned';
  const days = dayDiff(today, dueDate);
  if (days < 0 && !member.remindedOverdue) return 'overdue';
  if (days >= 0 && days <= 1 && !member.remindedDue) return 'due';
  return null;
}

// ── Rank confirmation ────────────────────────────────────────────────────────

/**
 * A manager can confirm a rank once the person is eligible for it and has
 * passed every practical skill for their role. Beginner is never confirmed.
 */
export function canConfirmRank(input: {
  eligibleRank: string;
  confirmed: string[];
  requiredSkills: string[];
  passedSkills: Set<string>;
}): { ok: boolean; missingSkills: string[] } {
  const missingSkills = input.requiredSkills.filter((id) => !input.passedSkills.has(id));
  const ok =
    input.eligibleRank !== 'beginner' &&
    !input.confirmed.includes(input.eligibleRank) &&
    missingSkills.length === 0;
  return { ok, missingSkills };
}

// ── Dismissed and snoozed attention items ────────────────────────────────────

export interface AttentionState {
  status: 'dismissed' | 'snoozed';
  fingerprint: string;
  until: string | null;
}

/**
 * Whether an attention item is hidden. A dismissal holds until the item
 * changes (its fingerprint); a snooze until its date. Critical gaps are
 * never hidden — at most they show as snoozed.
 */
export function attentionVisibility(
  kind: AttentionKind,
  fingerprint: string,
  state: AttentionState | undefined,
  now: Date,
): 'shown' | 'snoozed' | 'hidden' {
  if (!state) return 'shown';
  const active =
    state.status === 'dismissed'
      ? state.fingerprint === fingerprint
      : !!state.until && Date.parse(state.until) > now.getTime();
  if (!active) return 'shown';
  return kind === 'critical_gap' ? 'snoozed' : 'hidden';
}

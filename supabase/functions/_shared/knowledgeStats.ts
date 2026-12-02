// What a person knows, worked out from their FSRS memory state — shared by
// the training function (a person's own Train home) and the manager function
// (the team dashboard), so both always show the same numbers.
//
//   loadUnits / unitsFor   the company's active facts with questions, and the
//                          ones a location+position trains on
//   loadKnowledge(For)     employee_knowledge rows for one or many people
//   summarize              coverage, recall and gaps per area for one person
//   sourceRefs             the dish or SOP each fact comes from, for labels/links
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { fsrs, generatorParameters, type Card } from 'npm:ts-fsrs@5.4.2';
import {
  AREA_LABELS,
  areaOf,
  CHALLENGE_MIN_COVERAGE,
  isChallengeCandidate,
  isWeak,
  type Area,
  type Importance,
} from './learning.ts';
import { weekStart, type ChallengeGaps } from './engagement.ts';
import { CRITICAL_OVERDUE_DAYS } from './progress.ts';

export const scheduler = fsrs(generatorParameters({ enable_fuzz: true }));

/** Retrievability at or above this counts a unit as "known". */
export const KNOWN_RECALL = 0.85;

const DAY_MS = 24 * 3600 * 1000;

/** Reads past PostgREST's 1,000-row page size. */
export async function fetchAll<T>(
  page: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const out: T[] = [];
  const SIZE = 1000;
  for (let from = 0; ; from += SIZE) {
    const { data, error } = await page(from, from + SIZE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < SIZE) return out;
  }
}

/** ts-fsrs Card from its stored JSON (dates come back as strings). */
export function reviveCard(card: Record<string, unknown>): Card {
  return {
    ...(card as unknown as Card),
    due: new Date(card.due as string),
    last_review: card.last_review ? new Date(card.last_review as string) : undefined,
  };
}

/** How likely the person is to recall this fact right now (0–1). */
export function recallOf(k: KnowledgeRow, now: Date): number {
  return scheduler.get_retrievability(reviveCard(k.card), now, false);
}

export interface UnitRow {
  id: string;
  source_type: string;
  source_id: string;
  topic: string;
  statement: string;
  importance: Importance;
  locations: string[];
  positions: string[];
  kind: string;
}

export interface QuestionRef {
  id: string;
  unit_id: string;
  type: string;
  difficulty: number;
}

export interface KnowledgeRow {
  user_id?: string;
  unit_id: string;
  card: Record<string, unknown>;
  due: string;
  state: number;
  lapses: number;
  last_rating: number | null;
  last_question_id: string | null;
  last_reviewed_at: string | null;
}

export interface CompanyUnits {
  units: UnitRow[];
  byUnit: Map<string, QuestionRef[]>;
  withLesson: Set<string>;
}

/** Every active fact in the company, with its active questions and lessons. */
export async function loadUnits(admin: SupabaseClient, companyId: string): Promise<CompanyUnits> {
  const [units, questions, lessons] = await Promise.all([
    fetchAll<UnitRow>((from, to) =>
      admin
        .from('knowledge_units')
        .select(
          'id, source_type, source_id, topic, statement, importance, locations, positions, kind',
        )
        .eq('company_id', companyId)
        .eq('status', 'active')
        .range(from, to),
    ),
    fetchAll<QuestionRef>((from, to) =>
      admin
        .from('questions')
        .select('id, unit_id, type, difficulty')
        .eq('company_id', companyId)
        .eq('status', 'active')
        .not('current_version_id', 'is', null)
        .range(from, to),
    ),
    fetchAll<{ unit_id: string }>((from, to) =>
      admin
        .from('lessons')
        .select('unit_id')
        .eq('company_id', companyId)
        .eq('status', 'active')
        .range(from, to),
    ),
  ]);
  const byUnit = new Map<string, QuestionRef[]>();
  for (const q of questions) {
    byUnit.set(q.unit_id, [...(byUnit.get(q.unit_id) ?? []), q]);
  }
  return { units, byUnit, withLesson: new Set(lessons.map((l) => l.unit_id)) };
}

/** The facts someone at this location and position trains on. */
export function unitsFor(units: UnitRow[], location: string, position: string): UnitRow[] {
  return units.filter(
    (u) =>
      (u.locations.length === 0 || u.locations.includes(location)) &&
      (position === 'all' || u.positions.length === 0 || u.positions.includes(position)),
  );
}

/** Units this person trains on at this location/position, with their questions. */
export async function loadCandidates(
  admin: SupabaseClient,
  companyId: string,
  location: string,
  position: string,
) {
  const all = await loadUnits(admin, companyId);
  return { ...all, units: unitsFor(all.units, location, position) };
}

const KNOWLEDGE_COLUMNS =
  'user_id, unit_id, card, due, state, lapses, last_rating, last_question_id, last_reviewed_at';

export async function loadKnowledge(
  admin: SupabaseClient,
  userId: string,
): Promise<KnowledgeRow[]> {
  return fetchAll<KnowledgeRow>((from, to) =>
    admin
      .from('employee_knowledge')
      .select(KNOWLEDGE_COLUMNS)
      .eq('user_id', userId)
      .range(from, to),
  );
}

/** Knowledge rows for many people in one company, grouped by person. */
export async function loadKnowledgeFor(
  admin: SupabaseClient,
  companyId: string,
  userIds: string[],
): Promise<Map<string, KnowledgeRow[]>> {
  const out = new Map<string, KnowledgeRow[]>(userIds.map((id) => [id, []]));
  // Chunked so the user-id filter stays well inside URL limits.
  for (let i = 0; i < userIds.length; i += 100) {
    const chunk = userIds.slice(i, i + 100);
    const rows = await fetchAll<KnowledgeRow>((from, to) =>
      admin
        .from('employee_knowledge')
        .select(KNOWLEDGE_COLUMNS)
        .eq('company_id', companyId)
        .in('user_id', chunk)
        .range(from, to),
    );
    for (const r of rows) out.get(r.user_id!)?.push(r);
  }
  return out;
}

export interface AreaStats {
  area: Area;
  label: string;
  total: number;
  assessed: number;
  known: number;
  recall: number | null;
}

export interface Summary {
  areas: AreaStats[];
  dueNow: number;
  /** What this week's challenges are picked from. */
  gaps: ChallengeGaps;
  /** Critical facts: how many there are, met, weak, and overdue past the grace period. */
  critical: { total: number; assessed: number; weak: number; overdue: number };
}

/**
 * Coverage and recall per area over the units a person trains on. Only
 * units with at least one live question count; unassessed units are
 * coverage, never counted as known.
 */
export function summarize(
  units: UnitRow[],
  byUnit: Map<string, QuestionRef[]>,
  knowledge: Map<string, KnowledgeRow>,
  now: Date,
  today: string,
): Summary {
  // Midnight UTC of next Monday is within a day of the local week's end —
  // close enough for sizing a review challenge.
  const weekEnd = Date.parse(`${weekStart(today)}T00:00:00Z`) + 7 * DAY_MS;
  const overdueBefore = now.getTime() - CRITICAL_OVERDUE_DAYS * DAY_MS;

  const areas = new Map<
    Area,
    { total: number; assessed: number; known: number; recallSum: number }
  >();
  let dueNow = 0;
  const gaps: ChallengeGaps = { unassessed: 0, weak: 0, dueThisWeek: 0, challengeReady: false };
  const critical = { total: 0, assessed: 0, weak: 0, overdue: 0 };
  let withQuestions = 0;
  let assessedTotal = 0;
  let challengeUnits = 0;
  for (const u of units) {
    const questions = byUnit.get(u.id);
    if (!questions) continue;
    withQuestions++;
    const isCritical = u.importance === 'critical';
    if (isCritical) critical.total++;
    const area = areaOf({ sourceType: u.source_type, topic: u.topic, importance: u.importance });
    const a = areas.get(area) ?? { total: 0, assessed: 0, known: 0, recallSum: 0 };
    a.total++;
    const k = knowledge.get(u.id);
    if (k) {
      a.assessed++;
      assessedTotal++;
      const recall = recallOf(k, now);
      a.recallSum += recall;
      if (recall >= KNOWN_RECALL && k.state === 2) a.known++;
      const due = Date.parse(k.due);
      if (due <= now.getTime()) dueNow++;
      if (due < weekEnd) gaps.dueThisWeek++;
      const weak = isWeak({ lastRating: k.last_rating, state: k.state, lapses: k.lapses });
      if (weak) gaps.weak++;
      if (isChallengeCandidate(k, questions)) challengeUnits++;
      if (isCritical) {
        critical.assessed++;
        if (weak) critical.weak++;
        else if (due < overdueBefore) critical.overdue++;
      }
    } else {
      gaps.unassessed++;
    }
    areas.set(area, a);
  }
  // Same test the planner uses before it hands out challenge questions.
  gaps.challengeReady =
    challengeUnits > 0 && assessedTotal / withQuestions >= CHALLENGE_MIN_COVERAGE;

  return {
    areas: (Object.keys(AREA_LABELS) as Area[])
      .filter((key) => areas.has(key))
      .map((key) => {
        const a = areas.get(key)!;
        return {
          area: key,
          label: AREA_LABELS[key],
          total: a.total,
          assessed: a.assessed,
          known: a.known,
          recall: a.assessed ? a.recallSum / a.assessed : null,
        };
      }),
    dueNow,
    gaps,
    critical,
  };
}

export interface SourceRef {
  type: 'menu_item' | 'sop' | 'custom';
  /** menu_items.id or sops.id — what the app's detail routes take. */
  id: string | null;
  label: string;
}

/** Reads rows whose id is in a long list, a chunk at a time. */
async function inChunks<T>(
  ids: string[],
  read: (chunk: string[]) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await read(ids.slice(i, i + 100));
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as T[]));
  }
  return out;
}

/** The dish or SOP each unit comes from, keyed by unit id. */
export async function sourceRefs(
  admin: SupabaseClient,
  units: UnitRow[],
): Promise<Map<string, SourceRef>> {
  const menuIds = [
    ...new Set(units.filter((u) => u.source_type === 'menu_item').map((u) => u.source_id)),
  ];
  const sopVersionIds = [
    ...new Set(units.filter((u) => u.source_type === 'sop').map((u) => u.source_id)),
  ];
  const [menu, versions] = await Promise.all([
    inChunks<{ id: string; name: string }>(menuIds, (chunk) =>
      admin.from('menu_items').select('id, name').in('id', chunk),
    ),
    inChunks<{ id: string; sops: { id: string; title: string } }>(sopVersionIds, (chunk) =>
      admin.from('sop_versions').select('id, sops!inner(id, title)').in('id', chunk),
    ),
  ]);
  const menuName = new Map(menu.map((m) => [m.id, m.name]));
  const sopOf = new Map(versions.map((v) => [v.id, v.sops]));
  const refs = new Map<string, SourceRef>();
  for (const u of units) {
    if (u.source_type === 'menu_item') {
      refs.set(u.id, {
        type: 'menu_item',
        id: u.source_id,
        label: menuName.get(u.source_id) ?? 'Menu',
      });
    } else if (u.source_type === 'sop') {
      const sop = sopOf.get(u.source_id);
      refs.set(u.id, { type: 'sop', id: sop?.id ?? null, label: sop?.title ?? 'SOP' });
    } else {
      refs.set(u.id, { type: 'custom', id: null, label: 'Training' });
    }
  }
  return refs;
}

// The manager dashboard's backend — read-only views of how a team is doing,
// built from what the Train tab already records. Company admins see every
// location; managers see the locations they run (manager_locations); anyone
// else gets 403. Every query is limited to the caller's company and those
// locations, and reads with the service role, so no table policies change.
//
//   scope         the locations (and their positions) the caller may view
//   overview      headline cards, what needs attention, readiness spread,
//                 knowledge by topic and an 8-week trend
//   team          one row per person — never ranked
//   person        one person's knowledge, critical facts, missed questions,
//                 weekly history, challenges, rank, XP and achievements
//   knowledge     drill-down: area → dish/SOP → fact → question
//   issues        reported issues and critical questions awaiting review
//   resolveIssue  marks a reported issue done
//
// Per-person numbers come from _shared/knowledgeStats.ts — the same maths a
// person sees on their own Train home — and readiness/attention rules from
// _shared/progress.ts.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { AccessError, resolveCaller, type CallerAccess } from '../_shared/access.ts';
import { AREA_LABELS, areaOf, isWeak, type AnswerKey, type Area } from '../_shared/learning.ts';
import {
  ACHIEVEMENTS,
  challengeProgress,
  CHALLENGES,
  levelFor,
  professionalRank,
  WEEKLY_GOAL,
  weeklyStreak,
  weekStart,
  type ChallengeCode,
} from '../_shared/engagement.ts';
import {
  fetchAll,
  loadKnowledgeFor,
  loadUnits,
  recallOf,
  sourceRefs,
  summarize,
  unitsFor,
  type CompanyUnits,
  type KnowledgeRow,
  type SourceRef,
  type Summary,
  type UnitRow,
} from '../_shared/knowledgeStats.ts';
import {
  CRITICAL_GAP_MIN_PEOPLE,
  CRITICAL_OVERDUE_DAYS,
  overallStats,
  rankAttention,
  readiness,
  readinessRules,
  TOPIC_GAP_MIN_PEOPLE,
  TOPIC_GAP_RECALL,
  UNCLEAR_ACCURACY,
  UNCLEAR_MIN_PEOPLE,
  type AttentionItem,
  type PersonStats,
  type Readiness,
} from '../_shared/progress.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_PUBLISHABLE_KEY = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS')!).default;
const SUPABASE_SECRET_KEY = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')!).default;

const admin = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY);

const DEFAULT_TIMEZONE = 'America/Vancouver';
const DAY_MS = 24 * 3600 * 1000;
/** Above this many people a view asks for a location filter instead. */
const MAX_PEOPLE = 2000;
const TREND_WEEKS = 8;
const MISSED_LIMIT = 20;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, x-company-id',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

type Period = 'week' | '4w' | '12w';
const PERIOD_WEEKS: Record<Period, number> = { week: 1, '4w': 4, '12w': 12 };

interface RequestBody {
  action?: 'scope' | 'overview' | 'team' | 'person' | 'knowledge' | 'issues' | 'resolveIssue';
  companyId?: string;
  /** Location codes to include; empty or absent = every authorized one. */
  locations?: string[];
  /** A position code; absent or 'all' = every position. */
  position?: string;
  period?: Period;
  userId?: string;
  /** knowledge drill-down */
  area?: Area;
  topic?: string;
  source?: string;
  unitId?: string;
  issueId?: string;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/** "allergens_diet" → "Allergens diet". */
function topicLabel(topic: string): string {
  const words = topic.replace(/[_-]+/g, ' ').trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : 'Other';
}

function sourceKey(ref: SourceRef | undefined, unit: UnitRow): string {
  return `${unit.source_type}:${ref?.id ?? unit.source_id}`;
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function mean(sum: number, n: number): number | null {
  return n ? sum / n : null;
}

/** Reads rows whose column is in a long list of ids, a chunk at a time. */
async function inChunks<T>(
  ids: string[],
  read: (
    chunk: string[],
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    out.push(...(await fetchAll<T>((from, to) => read(chunk, from, to))));
  }
  return out;
}

// ── Scope ────────────────────────────────────────────────────────────────────

interface LocationRow {
  id: string;
  code: string;
  name: string;
  timezone: string | null;
}

/** Locations the caller may view: all for admins, their own for managers. */
async function authorizedLocations(caller: CallerAccess): Promise<LocationRow[]> {
  if (!caller.isAdmin && caller.role !== 'manager') {
    throw new AccessError('Only managers and admins can view the team dashboard', 403);
  }
  const { data, error } = await admin
    .from('locations')
    .select('id, code, name, timezone')
    .eq('company_id', caller.companyId)
    .eq('is_active', true)
    .order('sort_order');
  if (error) throw new Error(error.message);
  const locations = (data ?? []) as LocationRow[];
  if (caller.isAdmin) return locations;
  const { data: managed, error: managedError } = await admin
    .from('manager_locations')
    .select('location_id')
    .eq('user_id', caller.userId);
  if (managedError) throw new Error(managedError.message);
  const ids = new Set(((managed ?? []) as { location_id: string }[]).map((m) => m.location_id));
  return locations.filter((l) => ids.has(l.id));
}

interface Scope {
  locations: LocationRow[];
  /** The location codes this request covers. */
  selected: string[];
  /** Position codes matching the role filter; null = every position. */
  positionCodes: Set<string> | null;
  timeZone: string;
  companySettings: unknown;
}

async function resolveScope(caller: CallerAccess, body: RequestBody): Promise<Scope> {
  const locations = await authorizedLocations(caller);
  if (!locations.length) throw new AccessError('You don’t manage any locations yet', 403);
  const allowed = new Set(locations.map((l) => l.code));
  const requested = (body.locations ?? []).filter(Boolean);
  if (requested.some((code) => !allowed.has(code))) {
    throw new AccessError('That location isn’t one you manage', 403);
  }
  const selected = requested.length ? requested : [...allowed];
  const { data: company } = await admin
    .from('companies')
    .select('timezone, settings')
    .eq('id', caller.companyId)
    .maybeSingle();
  // Weeks are counted in the first selected location's calendar.
  const first = locations.find((l) => l.code === selected[0]);
  return {
    locations,
    selected,
    positionCodes: await roleCodes(caller.companyId, selected, body.position),
    timeZone: first?.timezone || (company?.timezone as string) || DEFAULT_TIMEZONE,
    companySettings: company?.settings ?? null,
  };
}

/** Position codes at these locations whose role name (or code) matches. */
async function roleCodes(
  companyId: string,
  locations: string[],
  role: string | undefined,
): Promise<Set<string> | null> {
  if (!role || role === 'all') return null;
  const { data, error } = await admin
    .from('location_positions')
    .select('code, name')
    .eq('company_id', companyId)
    .in('location', locations);
  if (error) throw new Error(error.message);
  const wanted = role.trim().toLowerCase();
  return new Set(
    ((data ?? []) as { code: string; name: string }[])
      .filter((p) => p.name.trim().toLowerCase() === wanted || p.code === role)
      .map((p) => p.code),
  );
}

function calendar(timeZone: string): (d: Date) => string {
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat('en-CA', { timeZone, dateStyle: 'short' });
  } catch {
    format = new Intl.DateTimeFormat('en-CA', { timeZone: DEFAULT_TIMEZONE, dateStyle: 'short' });
  }
  return (d) => format.format(d);
}

async function scope(caller: CallerAccess): Promise<Response> {
  const locations = await authorizedLocations(caller);
  const { data } = await admin
    .from('location_positions')
    .select('location, code, name, sort_order')
    .eq('company_id', caller.companyId)
    .in(
      'location',
      locations.map((l) => l.code),
    )
    .order('sort_order');
  // Each location has its own position codes; the filter works by role name
  // so "Line Cook" means that role everywhere.
  const roles = new Map<string, string>();
  const codeNames: Record<string, string> = {};
  for (const p of (data ?? []) as { code: string; name: string }[]) {
    codeNames[p.code] = p.name;
    const key = p.name.trim().toLowerCase();
    if (!roles.has(key)) roles.set(key, p.name.trim());
  }
  return json({
    role: caller.role,
    isAdmin: caller.isAdmin,
    locations: locations.map((l) => ({ code: l.code, name: l.name })),
    positions: [...roles.values()].map((name) => ({ code: name, name })),
    codeNames,
  });
}

// ── Team roster and per-person numbers ───────────────────────────────────────

interface Member {
  userId: string;
  name: string;
  assignments: { location: string; position: string }[];
  /** No position assigned — counted where they last trained. */
  inferred: boolean;
}

/**
 * People with a location assignment inside the scope. Members with no
 * assignment anywhere are returned separately (never in the totals).
 */
async function loadRoster(companyId: string, s: Scope) {
  const [{ data: members, error }, assignments] = await Promise.all([
    admin.from('company_members').select('user_id').eq('company_id', companyId),
    fetchAll<{ user_id: string; location: string; position: string }>((from, to) =>
      admin
        .from('user_location_assignments')
        .select('user_id, location, position')
        .eq('company_id', companyId)
        .range(from, to),
    ),
  ]);
  if (error) throw new Error(error.message);
  const memberIds = ((members ?? []) as { user_id: string }[]).map((m) => m.user_id);
  const profiles = await inChunks<{ id: string; full_name: string | null }>(
    memberIds,
    (chunk, from, to) =>
      admin.from('profiles').select('id, full_name').in('id', chunk).range(from, to),
  );
  const nameOf = new Map(profiles.map((p) => [p.id, p.full_name?.trim() || 'Unnamed']));
  const selected = new Set(s.selected);
  const inScope = (a: { location: string; position: string }) =>
    selected.has(a.location) && (!s.positionCodes || s.positionCodes.has(a.position));
  // Members without an assignment who train anyway (admins, say) count at
  // the location and position of their latest session.
  const withoutAssignment = memberIds.filter((id) => !assignments.some((a) => a.user_id === id));
  const lastSession = new Map<string, { location: string; position: string }>();
  const sessions = await inChunks<{ user_id: string; location: string; position: string }>(
    withoutAssignment,
    (chunk, from, to) =>
      admin
        .from('training_sessions')
        .select('user_id, location, position')
        .eq('company_id', companyId)
        .in('user_id', chunk)
        .order('started_at', { ascending: false })
        .range(from, to),
  );
  for (const row of sessions) if (!lastSession.has(row.user_id)) lastSession.set(row.user_id, row);

  const people: Member[] = [];
  const unassigned: { userId: string; name: string }[] = [];
  for (const userId of memberIds) {
    const name = nameOf.get(userId) ?? 'Unnamed';
    const mine = assignments.filter((a) => a.user_id === userId);
    if (!mine.length) {
      const last = lastSession.get(userId);
      if (!last) unassigned.push({ userId, name });
      else if (inScope(last)) {
        people.push({ userId, name, assignments: [{ location: last.location, position: last.position }], inferred: true });
      }
      continue;
    }
    const kept = mine.filter(inScope).map((a) => ({ location: a.location, position: a.position }));
    if (kept.length) people.push({ userId, name, assignments: kept, inferred: false });
  }
  people.sort((a, b) => a.name.localeCompare(b.name));
  unassigned.sort((a, b) => a.name.localeCompare(b.name));
  return { people, unassigned };
}

interface PersonCalc {
  member: Member;
  units: UnitRow[];
  knowledge: Map<string, KnowledgeRow>;
  summary: Summary;
  stats: PersonStats;
  readiness: Readiness;
  credits: string[];
  /** Invited but never signed in — shown, but left out of the totals. */
  pending: boolean;
}

/** People who have never signed in (only checked for those with no activity). */
async function neverSignedIn(userIds: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (let i = 0; i < userIds.length; i += 10) {
    const results = await Promise.all(
      userIds.slice(i, i + 10).map((id) => admin.auth.admin.getUserById(id)),
    );
    results.forEach(({ data }, j) => {
      if (data?.user && !data.user.last_sign_in_at) out.add(userIds[i + j]!);
    });
  }
  return out;
}

/** The facts a person trains on across all their in-scope assignments. */
function unitsOfMember(all: CompanyUnits, member: Member): UnitRow[] {
  const seen = new Map<string, UnitRow>();
  for (const a of member.assignments) {
    for (const u of unitsFor(all.units, a.location, a.position)) seen.set(u.id, u);
  }
  return [...seen.values()];
}

async function computeTeam(caller: CallerAccess, s: Scope, now: Date, today: string) {
  const { people, unassigned } = await loadRoster(caller.companyId, s);
  if (people.length > MAX_PEOPLE) {
    return { tooLarge: true as const, people: [] as PersonCalc[], unassigned, all: null };
  }
  const ids = people.map((p) => p.userId);
  const [all, knowledge, credits] = await Promise.all([
    loadUnits(admin, caller.companyId),
    loadKnowledgeFor(admin, caller.companyId, ids),
    inChunks<{ user_id: string; local_date: string }>(ids, (chunk, from, to) =>
      admin
        .from('streak_credits')
        .select('user_id, local_date')
        .eq('company_id', caller.companyId)
        .in('user_id', chunk)
        .range(from, to),
    ),
  ]);
  const creditsOf = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const c of credits) creditsOf.get(c.user_id)?.push(c.local_date);
  const inactive = ids.filter((id) => !knowledge.get(id)?.length && !creditsOf.get(id)?.length);
  const pending = await neverSignedIn(inactive);
  const rules = readinessRules(s.companySettings);

  const calcs: PersonCalc[] = people.map((member) => {
    const units = unitsOfMember(all, member);
    const kmap = new Map((knowledge.get(member.userId) ?? []).map((k) => [k.unit_id, k]));
    const summary = summarize(units, all.byUnit, kmap, now, today);
    const stats = overallStats(summary.areas, summary.critical);
    return {
      member,
      units,
      knowledge: kmap,
      summary,
      stats,
      readiness: readiness(stats, rules),
      credits: creditsOf.get(member.userId) ?? [],
      pending: pending.has(member.userId),
    };
  });
  return { tooLarge: false as const, people: calcs, unassigned, all };
}

/** Is this person weak on, or overdue past the grace period for, this fact? */
function struggling(k: KnowledgeRow | undefined, now: Date): 'weak' | 'overdue' | null {
  if (!k) return null;
  if (isWeak({ lastRating: k.last_rating, state: k.state, lapses: k.lapses })) return 'weak';
  if (Date.parse(k.due) < now.getTime() - CRITICAL_OVERDUE_DAYS * DAY_MS) return 'overdue';
  return null;
}

/** First try per person per question, and when each person first met each fact. */
async function firstTries(companyId: string, userIds: string[]) {
  const attempts = await inChunks<{
    user_id: string;
    question_id: string;
    unit_id: string;
    is_correct: boolean;
    created_at: string;
  }>(userIds, (chunk, from, to) =>
    admin
      .from('answer_attempts')
      .select('user_id, question_id, unit_id, is_correct, created_at')
      .eq('company_id', companyId)
      .in('user_id', chunk)
      .order('created_at')
      .range(from, to),
  );
  const firstByQuestion = new Map<string, { people: number; correct: number }>();
  const seenQuestion = new Set<string>();
  const firstMet = new Map<string, string>(); // `${user}:${unit}` → first attempt time
  for (const a of attempts) {
    const qKey = `${a.user_id}:${a.question_id}`;
    if (!seenQuestion.has(qKey)) {
      seenQuestion.add(qKey);
      const q = firstByQuestion.get(a.question_id) ?? { people: 0, correct: 0 };
      q.people++;
      if (a.is_correct) q.correct++;
      firstByQuestion.set(a.question_id, q);
    }
    const uKey = `${a.user_id}:${a.unit_id}`;
    if (!firstMet.has(uKey)) firstMet.set(uKey, a.created_at);
  }
  return { firstByQuestion, firstMet };
}

/** Each question's current prompt. */
async function questionPrompts(questionIds: string[]): Promise<Map<string, string>> {
  const rows = await inChunks<{ id: string; current_version_id: string }>(
    questionIds,
    (chunk, from, to) =>
      admin.from('questions').select('id, current_version_id').in('id', chunk).range(from, to),
  );
  const versions = await inChunks<{ id: string; prompt: string }>(
    rows.map((r) => r.current_version_id).filter(Boolean),
    (chunk, from, to) =>
      admin.from('question_versions').select('id, prompt').in('id', chunk).range(from, to),
  );
  const promptOf = new Map(versions.map((v) => [v.id, v.prompt]));
  return new Map(rows.map((r) => [r.id, promptOf.get(r.current_version_id) ?? 'Question']));
}

async function openItemCounts(caller: CallerAccess) {
  const [{ count: issues }, { count: review }] = await Promise.all([
    admin
      .from('reported_issues')
      .select('id', { count: 'exact', head: true })
      .eq('company_id', caller.companyId)
      .eq('resolved', false),
    admin
      .from('questions')
      .select('id', { count: 'exact', head: true })
      .eq('company_id', caller.companyId)
      .eq('status', 'pending_review'),
  ]);
  // Approving questions is an admin job; managers only see reported issues.
  return { issues: issues ?? 0, review: caller.isAdmin ? (review ?? 0) : 0 };
}

// ── overview ─────────────────────────────────────────────────────────────────

async function overview(caller: CallerAccess, body: RequestBody): Promise<Response> {
  const s = await resolveScope(caller, body);
  const now = new Date();
  const toLocal = calendar(s.timeZone);
  const today = toLocal(now);
  const team = await computeTeam(caller, s, now, today);
  if (team.tooLarge) return json({ tooLarge: true });
  const people = team.people.filter((p) => !p.pending);
  const all = team.all!;
  const periodKey: Period = body.period && body.period in PERIOD_WEEKS ? body.period : 'week';
  const period = PERIOD_WEEKS[periodKey];
  const thisWeek = weekStart(today);
  const windowStart = addDays(thisWeek, -7 * (period - 1));
  const creditsIn = (p: PersonCalc, week: string) =>
    p.credits.filter((d) => weekStart(d) === week).length;

  // Cards
  const distribution = { ready: 0, developing: 0, unassessed: 0 };
  for (const p of people) distribution[p.readiness]++;
  const active = people.filter((p) => p.credits.some((d) => d >= windowStart && d <= today));
  // Weekly goal: this week so far, or over the period's completed weeks.
  let goalMet = 0;
  let goalTotal = 0;
  if (period === 1) {
    goalTotal = people.length;
    goalMet = people.filter((p) => creditsIn(p, thisWeek) >= WEEKLY_GOAL).length;
  } else {
    for (let w = 1; w <= period; w++) {
      const week = addDays(thisWeek, -7 * w);
      for (const p of people) {
        goalTotal++;
        if (creditsIn(p, week) >= WEEKLY_GOAL) goalMet++;
      }
    }
  }
  const open = await openItemCounts(caller);
  const ids = people.map((p) => p.member.userId);
  const { firstByQuestion, firstMet } = await firstTries(caller.companyId, ids);

  // Knowledge by topic, and the critical facts people are struggling with.
  const topics = new Map<
    string,
    { applicable: number; assessed: number; recallSum: number; people: Set<string> }
  >();
  const criticalStruggles = new Map<string, { unit: UnitRow; people: number }>();
  for (const p of people) {
    for (const u of p.units) {
      if (!all.byUnit.has(u.id)) continue;
      const t = topics.get(u.topic) ?? {
        applicable: 0,
        assessed: 0,
        recallSum: 0,
        people: new Set<string>(),
      };
      t.applicable++;
      const k = p.knowledge.get(u.id);
      if (k) {
        t.assessed++;
        t.recallSum += recallOf(k, now);
        t.people.add(p.member.userId);
      }
      topics.set(u.topic, t);
      if (u.importance === 'critical' && struggling(k, now)) {
        const c = criticalStruggles.get(u.id) ?? { unit: u, people: 0 };
        c.people++;
        criticalStruggles.set(u.id, c);
      }
    }
  }
  const topicRows = [...topics].map(([topic, t]) => ({
    topic,
    label: topicLabel(topic),
    recall: mean(t.recallSum, t.assessed),
    coverage: t.applicable ? t.assessed / t.applicable : 0,
    people: t.people.size,
  }));
  // Weakest recall first; topics nobody has met yet go last.
  topicRows.sort((a, b) => (a.recall ?? 2) - (b.recall ?? 2) || a.label.localeCompare(b.label));

  // Needs your attention
  const items: AttentionItem[] = [];
  for (const [unitId, c] of criticalStruggles) {
    if (c.people < CRITICAL_GAP_MIN_PEOPLE) continue;
    items.push({
      kind: 'critical_gap',
      key: unitId,
      title: c.unit.statement,
      detail: `Critical — ${c.people} people have forgotten it or are overdue`,
      count: c.people,
      link: { screen: 'knowledge', params: { unitId } },
    });
  }
  for (const t of topicRows) {
    if (t.recall === null || t.recall >= TOPIC_GAP_RECALL || t.people < TOPIC_GAP_MIN_PEOPLE) {
      continue;
    }
    items.push({
      kind: 'topic_gap',
      key: t.topic,
      title: t.label,
      detail: `Recall ${Math.round(t.recall * 100)}% across ${t.people} people`,
      count: t.people,
      link: { screen: 'knowledge', params: { topic: t.topic } },
    });
  }
  const unitOfQuestion = new Map<string, string>();
  for (const [unitId, qs] of all.byUnit) for (const q of qs) unitOfQuestion.set(q.id, unitId);
  const unclear = [...firstByQuestion].filter(
    ([id, q]) =>
      unitOfQuestion.has(id) &&
      q.people >= UNCLEAR_MIN_PEOPLE &&
      q.correct / q.people < UNCLEAR_ACCURACY,
  );
  const prompts = await questionPrompts(unclear.map(([id]) => id));
  for (const [questionId, q] of unclear) {
    items.push({
      kind: 'unclear_question',
      key: questionId,
      title: prompts.get(questionId) ?? 'Question',
      detail: `Possibly unclear — ${Math.round((q.correct / q.people) * 100)}% right first try across ${q.people} people`,
      count: q.people,
      link: { screen: 'knowledge', params: { unitId: unitOfQuestion.get(questionId)! } },
    });
  }
  if (open.issues) {
    items.push({
      kind: 'reported_issue',
      key: 'issues',
      title: `${open.issues} reported issue${open.issues === 1 ? '' : 's'}`,
      detail: 'Staff flagged something wrong or missing',
      count: open.issues,
      link: { screen: 'issues', params: {} },
    });
  }
  if (open.review) {
    items.push({
      kind: 'pending_review',
      key: 'review',
      title: `${open.review} critical question${open.review === 1 ? '' : 's'} awaiting review`,
      detail: 'Not shown to staff until approved',
      count: open.review,
      link: { screen: 'issues', params: {} },
    });
  }

  // Trend: who trained, and how many facts were met for the first time, per week.
  const inScope = new Set(ids);
  const metPerWeek = new Map<string, number>();
  for (const [key, at] of firstMet) {
    if (!inScope.has(key.split(':')[0]!)) continue;
    const week = weekStart(toLocal(new Date(at)));
    metPerWeek.set(week, (metPerWeek.get(week) ?? 0) + 1);
  }
  const trend = Array.from({ length: TREND_WEEKS }, (_, i) => {
    const week = addDays(thisWeek, -7 * (TREND_WEEKS - 1 - i));
    return {
      week,
      participants: people.filter((p) => creditsIn(p, week) > 0).length,
      eligible: people.length,
      newlyMet: metPerWeek.get(week) ?? 0,
    };
  });

  return json({
    asOf: now.toISOString(),
    period: periodKey,
    eligible: people.length,
    pending: team.people.length - people.length,
    unassigned: team.unassigned.length,
    cards: {
      readiness: {
        ready: distribution.ready,
        total: people.length,
        unassessed: distribution.unassessed,
      },
      participation: { active: active.length, total: people.length },
      weeklyGoal: { met: goalMet, total: goalTotal },
      openItems: open.issues + open.review,
    },
    attention: rankAttention(items),
    distribution,
    topics: topicRows,
    trend,
  });
}

// ── team ─────────────────────────────────────────────────────────────────────

async function team(caller: CallerAccess, body: RequestBody): Promise<Response> {
  const s = await resolveScope(caller, body);
  const now = new Date();
  const today = calendar(s.timeZone)(now);
  const t = await computeTeam(caller, s, now, today);
  if (t.tooLarge) return json({ tooLarge: true });
  const thisWeek = weekStart(today);
  return json({
    people: t.people.map((p) => {
      const areas = p.summary.areas;
      const assessed = areas.filter((a) => a.recall !== null);
      // Focus: the weakest-remembered area, or the least-covered if none met yet.
      const focus = assessed.length
        ? assessed.reduce((m, a) => (a.recall! < m.recall! ? a : m))
        : areas.length
          ? areas.reduce((m, a) => (a.assessed / a.total < m.assessed / m.total ? a : m))
          : null;
      return {
        userId: p.member.userId,
        name: p.member.name,
        assignments: p.member.assignments,
        inferred: p.member.inferred,
        coverage: p.stats.total ? p.stats.assessed / p.stats.total : 0,
        recall: p.stats.recall,
        readiness: p.readiness,
        pending: p.pending,
        thisWeek: p.credits.filter((d) => weekStart(d) === thisWeek).length,
        goal: WEEKLY_GOAL,
        streak: weeklyStreak(p.credits, today).current,
        focus: focus?.label ?? null,
        critical: p.stats.critical,
      };
    }),
    unassigned: t.unassigned,
  });
}

// ── person ───────────────────────────────────────────────────────────────────

interface DeliveredOption {
  text?: string;
  image?: string;
}

interface DeliveredQuestion {
  kind: 'question';
  prompt: string;
  options?: DeliveredOption[];
  steps?: string[];
  source: SourceRef;
}

function optionText(options: DeliveredOption[] | undefined, i: number): string {
  const o = options?.[i];
  return o?.text ?? (o?.image ? `Photo ${i + 1}` : `Option ${i + 1}`);
}

function stepsText(item: DeliveredQuestion, order: number[]): string {
  return order.map((i) => item.steps?.[i] ?? `Step ${i + 1}`).join(' → ');
}

/** An answer key in words, in the order the person saw the options. */
function describeKey(item: DeliveredQuestion, key: AnswerKey): string {
  if (key.kind === 'choice') return key.correct.map((i) => optionText(item.options, i)).join(', ');
  if (key.kind === 'truth') return key.value ? 'True' : 'False';
  return stepsText(item, key.order);
}

/** What the person answered, in words. */
function describeResponse(item: DeliveredQuestion, response: unknown): string {
  const r = (response ?? {}) as { choice?: number[]; value?: boolean; order?: number[] };
  if (Array.isArray(r.choice)) return r.choice.map((i) => optionText(item.options, i)).join(', ');
  if (typeof r.value === 'boolean') return r.value ? 'True' : 'False';
  if (Array.isArray(r.order)) return stepsText(item, r.order);
  return '—';
}

/** The person's most recent wrong answers, as they saw them. */
async function missedQuestions(companyId: string, userId: string) {
  const { data: attempts, error } = await admin
    .from('answer_attempts')
    .select('session_id, item_index, response, created_at')
    .eq('company_id', companyId)
    .eq('user_id', userId)
    .eq('is_correct', false)
    .order('created_at', { ascending: false })
    .limit(MISSED_LIMIT);
  if (error) throw new Error(error.message);
  const rows = (attempts ?? []) as {
    session_id: string;
    item_index: number;
    response: unknown;
    created_at: string;
  }[];
  if (!rows.length) return [];
  const { data: sessions } = await admin
    .from('training_sessions')
    .select('id, items, answer_keys')
    .in('id', [...new Set(rows.map((r) => r.session_id))]);
  const byId = new Map(
    (
      (sessions ?? []) as {
        id: string;
        items: unknown[];
        answer_keys: ({ key: AnswerKey; explanation: string } | null)[] | null;
      }[]
    ).map((s) => [s.id, s]),
  );
  return rows.flatMap((r) => {
    const session = byId.get(r.session_id);
    const item = session?.items[r.item_index] as DeliveredQuestion | undefined;
    if (!session || item?.kind !== 'question') return [];
    const stored = session.answer_keys?.[r.item_index];
    return [
      {
        at: r.created_at,
        prompt: item.prompt,
        theirAnswer: describeResponse(item, r.response),
        correctAnswer: stored ? describeKey(item, stored.key) : '—',
        explanation: stored?.explanation ?? '',
        source: item.source,
      },
    ];
  });
}

async function person(caller: CallerAccess, body: RequestBody): Promise<Response> {
  if (!body.userId) return json({ error: 'userId is required' }, 400);
  // A person's page covers all their assignments in the caller's locations.
  const s = await resolveScope(caller, { ...body, locations: [], position: undefined });
  const now = new Date();
  const toLocal = calendar(s.timeZone);
  const today = toLocal(now);
  const { people } = await loadRoster(caller.companyId, s);
  const member = people.find((p) => p.userId === body.userId);
  if (!member) throw new AccessError('That person isn’t in your locations', 403);

  const [all, knowledgeRows, credits, xpRows, unlocks, challengeRows, missed] = await Promise.all([
    loadUnits(admin, caller.companyId),
    loadKnowledgeFor(admin, caller.companyId, [member.userId]),
    fetchAll<{ local_date: string }>((from, to) =>
      admin
        .from('streak_credits')
        .select('local_date')
        .eq('company_id', caller.companyId)
        .eq('user_id', member.userId)
        .range(from, to),
    ),
    fetchAll<{ delta: number; rule_key: string; created_at: string }>((from, to) =>
      admin
        .from('xp_ledger')
        .select('delta, rule_key, created_at')
        .eq('company_id', caller.companyId)
        .eq('user_id', member.userId)
        .range(from, to),
    ),
    fetchAll<{ code: string; unlocked_at: string }>((from, to) =>
      admin
        .from('achievement_unlocks')
        .select('code, unlocked_at')
        .eq('company_id', caller.companyId)
        .eq('user_id', member.userId)
        .range(from, to),
    ),
    admin
      .from('weekly_challenges')
      .select('code, target')
      .eq('company_id', caller.companyId)
      .eq('user_id', member.userId)
      .eq('week_start', weekStart(today)),
    missedQuestions(caller.companyId, member.userId),
  ]);

  const units = unitsOfMember(all, member).filter((u) => all.byUnit.has(u.id));
  const kmap = new Map((knowledgeRows.get(member.userId) ?? []).map((k) => [k.unit_id, k]));
  const summary = summarize(units, all.byUnit, kmap, now, today);
  const stats = overallStats(summary.areas, summary.critical);
  const refs = await sourceRefs(admin, units);

  // By dish/SOP, and the critical facts that need attention.
  const sources = new Map<
    string,
    { ref: SourceRef; area: Area; total: number; assessed: number; recallSum: number }
  >();
  const critical: {
    unitId: string;
    statement: string;
    status: 'weak' | 'overdue' | 'not_met';
    source: SourceRef;
  }[] = [];
  for (const u of units) {
    const ref = refs.get(u.id)!;
    const key = sourceKey(ref, u);
    const area = areaOf({ sourceType: u.source_type, topic: u.topic, importance: u.importance });
    const row = sources.get(key) ?? { ref, area, total: 0, assessed: 0, recallSum: 0 };
    row.total++;
    const k = kmap.get(u.id);
    if (k) {
      row.assessed++;
      row.recallSum += recallOf(k, now);
    }
    sources.set(key, row);
    if (u.importance === 'critical') {
      const status = k ? struggling(k, now) : 'not_met';
      if (status) critical.push({ unitId: u.id, statement: u.statement, status, source: ref });
    }
  }
  const statusOrder = { weak: 0, overdue: 1, not_met: 2 };
  critical.sort((a, b) => statusOrder[a.status] - statusOrder[b.status]);

  const creditDates = credits.map((c) => c.local_date);
  const streak = weeklyStreak(creditDates, today);
  const chosen = ((challengeRows.data ?? []) as { code: string; target: number }[]).filter(
    (c): c is { code: ChallengeCode; target: number } => c.code in CHALLENGES,
  );
  const awards = xpRows.map((r) => ({
    rule: r.rule_key,
    localDate: toLocal(new Date(r.created_at)),
  }));
  const unlocked = new Map(unlocks.map((u) => [u.code, u.unlocked_at]));

  return json({
    userId: member.userId,
    name: member.name,
    assignments: member.assignments,
    inferred: member.inferred,
    readiness: readiness(stats, readinessRules(s.companySettings)),
    coverage: stats.total ? stats.assessed / stats.total : 0,
    recall: stats.recall,
    areas: summary.areas,
    sources: [...sources]
      .map(([key, r]) => ({
        key,
        source: r.ref,
        area: r.area,
        total: r.total,
        assessed: r.assessed,
        recall: mean(r.recallSum, r.assessed),
      }))
      .sort(
        (a, b) =>
          (a.recall ?? 2) - (b.recall ?? 2) || a.source.label.localeCompare(b.source.label),
      ),
    critical: { ...summary.critical, items: critical },
    missed,
    weekly: {
      current: streak.current,
      best: streak.best,
      goal: streak.goal,
      thisWeek: streak.thisWeek,
      history: streak.history.slice(-8),
    },
    challenges: challengeProgress(chosen, awards, creditDates, today).map((c) => ({
      ...c,
      title: CHALLENGES[c.code].title(c.target),
      icon: CHALLENGES[c.code].icon,
    })),
    rank: professionalRank(summary.areas),
    progress: levelFor(xpRows.reduce((sum, r) => sum + r.delta, 0)),
    achievements: ACHIEVEMENTS.map((a) => ({ ...a, unlockedAt: unlocked.get(a.code) ?? null })),
  });
}

// ── knowledge ────────────────────────────────────────────────────────────────

interface Agg {
  applicable: number;
  assessed: number;
  recallSum: number;
  people: Set<string>;
  /** Who is weak on, or overdue for, something in this group. */
  struggling: Map<string, string>;
}

function aggView(a: Agg) {
  return {
    recall: mean(a.recallSum, a.assessed),
    coverage: a.applicable ? a.assessed / a.applicable : 0,
    people: a.people.size,
    struggling: [...a.struggling]
      .map(([userId, name]) => ({ userId, name }))
      .sort((x, y) => x.name.localeCompare(y.name)),
  };
}

/**
 * Drill-down. With nothing set: areas. With area or topic: the dishes/SOPs
 * in it. With source: its facts. With unitId: one fact, its questions and
 * who is struggling with it.
 */
async function knowledge(caller: CallerAccess, body: RequestBody): Promise<Response> {
  const s = await resolveScope(caller, body);
  const now = new Date();
  const today = calendar(s.timeZone)(now);
  const team = await computeTeam(caller, s, now, today);
  if (team.tooLarge) return json({ tooLarge: true });
  const people = team.people.filter((p) => !p.pending);
  const all = team.all!;
  const areaOfUnit = (u: UnitRow) =>
    areaOf({ sourceType: u.source_type, topic: u.topic, importance: u.importance });

  // Every fact anyone in scope trains on (with a live question).
  const scopeUnits = new Map<string, UnitRow>();
  for (const p of people) for (const u of p.units) if (all.byUnit.has(u.id)) scopeUnits.set(u.id, u);
  const refs = await sourceRefs(admin, [...scopeUnits.values()]);

  const inFilter = (u: UnitRow) =>
    (!body.area || areaOfUnit(u) === body.area) &&
    (!body.topic || u.topic === body.topic) &&
    (!body.source || sourceKey(refs.get(u.id), u) === body.source) &&
    (!body.unitId || u.id === body.unitId);

  const level: 'area' | 'source' | 'fact' | 'unit' = body.unitId
    ? 'unit'
    : body.source
      ? 'fact'
      : body.area || body.topic
        ? 'source'
        : 'area';
  const groupOf = (u: UnitRow): string =>
    level === 'area' ? areaOfUnit(u) : level === 'source' ? sourceKey(refs.get(u.id), u) : u.id;

  const groups = new Map<string, { sample: UnitRow; agg: Agg }>();
  for (const p of people) {
    for (const u of p.units) {
      if (!scopeUnits.has(u.id) || !inFilter(u)) continue;
      const key = groupOf(u);
      const g = groups.get(key) ?? {
        sample: u,
        agg: { applicable: 0, assessed: 0, recallSum: 0, people: new Set(), struggling: new Map() },
      };
      g.agg.applicable++;
      const k = p.knowledge.get(u.id);
      if (k) {
        g.agg.assessed++;
        g.agg.recallSum += recallOf(k, now);
        g.agg.people.add(p.member.userId);
        if (struggling(k, now)) g.agg.struggling.set(p.member.userId, p.member.name);
      }
      groups.set(key, g);
    }
  }

  const rows = [...groups].map(([key, { sample, agg }]) => {
    const ref = refs.get(sample.id) ?? null;
    return {
      key,
      label:
        level === 'area'
          ? AREA_LABELS[key as Area]
          : level === 'source'
            ? (ref?.label ?? 'Training')
            : sample.statement,
      source: level === 'area' ? null : ref,
      importance: level === 'fact' || level === 'unit' ? sample.importance : null,
      ...aggView(agg),
    };
  });
  rows.sort((a, b) => (a.recall ?? 2) - (b.recall ?? 2) || a.label.localeCompare(b.label));

  // One fact: its questions with first-try accuracy.
  let questions: {
    questionId: string;
    type: string;
    prompt: string;
    people: number;
    accuracy: number | null;
    possiblyUnclear: boolean;
  }[] = [];
  if (level === 'unit' && body.unitId && scopeUnits.has(body.unitId)) {
    const qs = all.byUnit.get(body.unitId) ?? [];
    const [{ firstByQuestion }, prompts] = await Promise.all([
      firstTries(
        caller.companyId,
        people.map((p) => p.member.userId),
      ),
      questionPrompts(qs.map((q) => q.id)),
    ]);
    questions = qs.map((q) => {
      const f = firstByQuestion.get(q.id) ?? { people: 0, correct: 0 };
      const accuracy = f.people ? f.correct / f.people : null;
      return {
        questionId: q.id,
        type: q.type,
        prompt: prompts.get(q.id) ?? 'Question',
        people: f.people,
        accuracy,
        possiblyUnclear:
          accuracy !== null && f.people >= UNCLEAR_MIN_PEOPLE && accuracy < UNCLEAR_ACCURACY,
      };
    });
  }

  const title =
    level === 'area'
      ? 'All knowledge'
      : level === 'unit'
        ? (scopeUnits.get(body.unitId!)?.statement ?? 'Fact')
        : level === 'fact'
          ? (rows[0]?.source?.label ?? 'Dish or SOP')
          : body.topic
            ? topicLabel(body.topic)
            : AREA_LABELS[body.area!];

  return json({ level, title, rows, questions });
}

// ── issues ───────────────────────────────────────────────────────────────────

async function issues(caller: CallerAccess): Promise<Response> {
  await authorizedLocations(caller);
  const [{ data: reported, error }, review] = await Promise.all([
    admin
      .from('reported_issues')
      .select(
        'id, item_id, item_name, message, submitted_by_name, resolved, resolved_by_name, resolved_at, created_at',
      )
      .eq('company_id', caller.companyId)
      .order('resolved')
      .order('created_at', { ascending: false })
      .limit(100),
    caller.isAdmin
      ? admin
          .from('questions')
          .select('id, unit_id')
          .eq('company_id', caller.companyId)
          .eq('status', 'pending_review')
          .limit(50)
      : Promise.resolve({ data: [] as { id: string; unit_id: string }[] }),
  ]);
  if (error) return json({ error: error.message }, 500);
  const pending = (review.data ?? []) as { id: string; unit_id: string }[];
  const [prompts, { data: units }] = await Promise.all([
    questionPrompts(pending.map((q) => q.id)),
    pending.length
      ? admin
          .from('knowledge_units')
          .select('id, statement')
          .in(
            'id',
            pending.map((q) => q.unit_id),
          )
      : Promise.resolve({ data: [] as { id: string; statement: string }[] }),
  ]);
  const statementOf = new Map(
    ((units ?? []) as { id: string; statement: string }[]).map((u) => [u.id, u.statement]),
  );
  return json({
    issues: reported ?? [],
    review: pending.map((q) => ({
      questionId: q.id,
      prompt: prompts.get(q.id) ?? 'Question',
      statement: statementOf.get(q.unit_id) ?? '',
    })),
    canReview: caller.isAdmin,
  });
}

async function resolveIssue(caller: CallerAccess, body: RequestBody): Promise<Response> {
  await authorizedLocations(caller);
  if (!body.issueId) return json({ error: 'issueId is required' }, 400);
  const { data: me } = await admin
    .from('profiles')
    .select('full_name')
    .eq('id', caller.userId)
    .maybeSingle();
  const { data, error } = await admin
    .from('reported_issues')
    .update({
      resolved: true,
      resolved_by: caller.userId,
      resolved_by_name: (me?.full_name as string | null) ?? null,
      resolved_at: new Date().toISOString(),
    })
    .eq('id', body.issueId)
    .eq('company_id', caller.companyId)
    .select('id');
  if (error) return json({ error: error.message }, 500);
  if (!data?.length) return json({ error: 'Issue not found' }, 404);
  return json({ ok: true });
}

// ── Entry ────────────────────────────────────────────────────────────────────

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS_HEADERS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  try {
    const body = (await req.json().catch(() => ({}))) as RequestBody;
    const caller = await resolveCaller(
      req,
      admin,
      SUPABASE_URL,
      SUPABASE_PUBLISHABLE_KEY,
      body.companyId ?? req.headers.get('x-company-id'),
    );
    switch (body.action) {
      case 'scope':
        return await scope(caller);
      case 'overview':
        return await overview(caller, body);
      case 'team':
        return await team(caller, body);
      case 'person':
        return await person(caller, body);
      case 'knowledge':
        return await knowledge(caller, body);
      case 'issues':
        return await issues(caller);
      case 'resolveIssue':
        return await resolveIssue(caller, body);
      default:
        return json({ error: 'Unknown action' }, 400);
    }
  } catch (e) {
    if (e instanceof AccessError) return json({ error: e.message }, e.status);
    return json({ error: (e as Error).message }, 500);
  }
});

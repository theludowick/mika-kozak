// Training sessions for staff — the Train tab's only backend (042, 043, 045).
//
//   home      knowledge by area, what's due, today's session if one is open,
//             plus level, weekly streak, achievements, this week's
//             challenges (picked on the week's first load) and the
//             professional rank the person is eligible for
//   start     resumes today's open session, or plans a new one (~8 activities)
//             and returns its items WITHOUT answers
//   answer    grades one item server-side, updates the unit's FSRS memory
//             state and records the attempt with its XP (apply_answer, one
//             transaction, idempotent), then returns the correct answer +
//             explanation
//   complete  closes the session, awards the daily XP, streak credit, any
//             finished weekly challenges and achievements (finish_session,
//             one transaction) and returns its summary
//
// Answer keys never leave this function before an item is answered: they're
// stored on the session row, which clients can't read. Option order is
// shuffled per session, so keys are kept in delivered terms (indices).
//
// Planning and grading rules live in _shared/learning.ts, XP/levels/streak/
// achievement rules in _shared/engagement.ts (both unit-tested).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { createEmptyCard, fsrs, generatorParameters, type Card } from 'npm:ts-fsrs@5.4.2';
import { AccessError, resolveCaller } from '../_shared/access.ts';
import {
  AREA_LABELS,
  areaOf,
  CHALLENGE_MIN_COVERAGE,
  grade,
  isChallengeCandidate,
  isWeak,
  planSession,
  rateAnswer,
  RATING_RULES_VERSION,
  seededRandom,
  shuffle,
  type AnswerKey,
  type AnswerResponse,
  type Area,
  type Importance,
  type KnowledgeState,
  type PlanItem,
  type UnitCandidate,
} from '../_shared/learning.ts';
import {
  ACHIEVEMENTS,
  answerXp,
  challengeAwardKey,
  challengeProgress,
  CHALLENGES,
  ENGAGEMENT_RULES_VERSION,
  isSubstantive,
  levelFor,
  newAchievements,
  pickChallenges,
  professionalRank,
  weeklyStreak,
  weekStart,
  XP,
  type ChallengeCode,
  type ChallengeGaps,
} from '../_shared/engagement.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_PUBLISHABLE_KEY = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS')!).default;
const SUPABASE_SECRET_KEY = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')!).default;

const admin = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY);
const scheduler = fsrs(generatorParameters({ enable_fuzz: true }));

const DEFAULT_TIMEZONE = 'America/Vancouver';
/** Retrievability at or above this counts a unit as "known" on the home screen. */
const KNOWN_RECALL = 0.85;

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

interface RequestBody {
  action?: 'home' | 'start' | 'answer' | 'complete';
  companyId?: string;
  location?: string;
  position?: string;
  mode?: 'today' | 'practice';
  area?: Area;
  sessionId?: string;
  index?: number;
  response?: AnswerResponse;
  latencyMs?: number | null;
  optionsHidden?: boolean;
  idempotencyKey?: string;
}

// ── Delivered shapes (what the app renders) ──────────────────────────────────

interface SourceRef {
  type: 'menu_item' | 'sop' | 'custom';
  /** menu_items.id or sops.id — what the app's detail routes take. */
  id: string | null;
  label: string;
}

interface DeliveredOption {
  text?: string;
  image?: string;
}

type DeliveredItem =
  | { kind: 'lesson'; unitId: string; role: string; title: string; body: string; source: SourceRef }
  | {
      kind: 'question';
      unitId: string;
      role: string;
      questionId: string;
      type: string;
      prompt: string;
      image?: string;
      options?: DeliveredOption[];
      steps?: string[];
      selectCount?: number;
      source: SourceRef;
    };

interface StoredKey {
  key: AnswerKey;
  explanation: string;
  questionId: string;
  versionId: string;
  unitId: string;
  /** Prompt + options length, so "slow" scales with reading. */
  readingChars: number;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/** Reads past PostgREST's 1,000-row page size. */
async function fetchAll<T>(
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

/** YYYY-MM-DD in the location's calendar (the company's, failing that). */
type DateFormatter = (date: Date) => string;

async function localCalendar(companyId: string, location: string): Promise<DateFormatter> {
  const [{ data: loc }, { data: company }] = await Promise.all([
    admin
      .from('locations')
      .select('timezone')
      .eq('company_id', companyId)
      .eq('code', location)
      .maybeSingle(),
    admin.from('companies').select('timezone').eq('id', companyId).maybeSingle(),
  ]);
  const timeZone = (loc?.timezone as string) || (company?.timezone as string) || DEFAULT_TIMEZONE;
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat('en-CA', { timeZone, dateStyle: 'short' });
  } catch {
    format = new Intl.DateTimeFormat('en-CA', { timeZone: DEFAULT_TIMEZONE, dateStyle: 'short' });
  }
  return (date) => format.format(date);
}

async function localDate(companyId: string, location: string, now: Date): Promise<string> {
  return (await localCalendar(companyId, location))(now);
}

/** ts-fsrs Card from its stored JSON (dates come back as strings). */
function reviveCard(card: Record<string, unknown>): Card {
  return {
    ...(card as unknown as Card),
    due: new Date(card.due as string),
    last_review: card.last_review ? new Date(card.last_review as string) : undefined,
  };
}

interface UnitRow {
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

interface KnowledgeRow {
  unit_id: string;
  card: Record<string, unknown>;
  due: string;
  state: number;
  lapses: number;
  last_rating: number | null;
  last_question_id: string | null;
  last_reviewed_at: string | null;
}

/** Units this person trains on at this location/position, with their questions. */
async function loadCandidates(companyId: string, location: string, position: string) {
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
    fetchAll<{ id: string; unit_id: string; type: string; difficulty: number }>((from, to) =>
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

  const eligible = units.filter(
    (u) =>
      (u.locations.length === 0 || u.locations.includes(location)) &&
      (position === 'all' || u.positions.length === 0 || u.positions.includes(position)),
  );
  const byUnit = new Map<string, { id: string; type: string; difficulty: number }[]>();
  for (const q of questions) {
    byUnit.set(q.unit_id, [...(byUnit.get(q.unit_id) ?? []), q]);
  }
  const withLesson = new Set(lessons.map((l) => l.unit_id));
  return { units: eligible, byUnit, withLesson };
}

async function loadKnowledge(userId: string): Promise<KnowledgeRow[]> {
  return fetchAll<KnowledgeRow>((from, to) =>
    admin
      .from('employee_knowledge')
      .select('unit_id, card, due, state, lapses, last_rating, last_question_id, last_reviewed_at')
      .eq('user_id', userId)
      .range(from, to),
  );
}

// ── home ─────────────────────────────────────────────────────────────────────

interface AreaStats {
  area: Area;
  label: string;
  total: number;
  assessed: number;
  known: number;
  recall: number | null;
}

/**
 * Coverage and recall per area over the units this person trains on, plus
 * the gaps this week's challenges are picked from.
 */
async function areaStats(
  companyId: string,
  userId: string,
  location: string,
  position: string,
  now: Date,
  today: string,
): Promise<{ areas: AreaStats[]; dueNow: number; gaps: ChallengeGaps }> {
  const [{ units, byUnit }, knowledge] = await Promise.all([
    loadCandidates(companyId, location, position),
    loadKnowledge(userId),
  ]);
  const known = new Map(knowledge.map((k) => [k.unit_id, k]));
  // Midnight UTC of next Monday is within a day of the local week's end —
  // close enough for sizing a review challenge.
  const weekEnd = Date.parse(`${weekStart(today)}T00:00:00Z`) + 7 * 24 * 3600 * 1000;

  const areas = new Map<
    Area,
    { total: number; assessed: number; known: number; recallSum: number }
  >();
  let dueNow = 0;
  const gaps: ChallengeGaps = { unassessed: 0, weak: 0, dueThisWeek: 0, challengeReady: false };
  let withQuestions = 0;
  let assessedTotal = 0;
  let challengeUnits = 0;
  for (const u of units) {
    const questions = byUnit.get(u.id);
    if (!questions) continue;
    withQuestions++;
    const area = areaOf({ sourceType: u.source_type, topic: u.topic, importance: u.importance });
    const a = areas.get(area) ?? { total: 0, assessed: 0, known: 0, recallSum: 0 };
    a.total++;
    const k = known.get(u.id);
    if (k) {
      a.assessed++;
      assessedTotal++;
      const recall = scheduler.get_retrievability(reviveCard(k.card), now, false);
      a.recallSum += recall;
      if (recall >= KNOWN_RECALL && k.state === 2) a.known++;
      const due = Date.parse(k.due);
      if (due <= now.getTime()) dueNow++;
      if (due < weekEnd) gaps.dueThisWeek++;
      if (isWeak({ lastRating: k.last_rating, state: k.state, lapses: k.lapses })) gaps.weak++;
      if (isChallengeCandidate(k, questions)) challengeUnits++;
    } else {
      gaps.unassessed++;
    }
    areas.set(area, a);
  }
  // Same test the planner uses before it hands out challenge questions.
  gaps.challengeReady =
    challengeUnits > 0 && assessedTotal / withQuestions >= CHALLENGE_MIN_COVERAGE;

  return {
    gaps,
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
          // Mean recall over what's been assessed; unassessed units are shown
          // as coverage, never counted as known.
          recall: a.assessed ? a.recallSum / a.assessed : null,
        };
      }),
    dueNow,
  };
}

/**
 * XP total, level, weekly streak and unlocked achievements for this company,
 * plus each award's local date and key for the weekly challenges.
 */
async function loadEngagement(
  companyId: string,
  userId: string,
  today: string,
  toLocal: DateFormatter,
) {
  const [xpRows, credits, unlocks] = await Promise.all([
    fetchAll<{ delta: number; rule_key: string; award_key: string; created_at: string }>(
      (from, to) =>
        admin
          .from('xp_ledger')
          .select('delta, rule_key, award_key, created_at')
          .eq('user_id', userId)
          .eq('company_id', companyId)
          .range(from, to),
    ),
    fetchAll<{ local_date: string }>((from, to) =>
      admin
        .from('streak_credits')
        .select('local_date')
        .eq('user_id', userId)
        .eq('company_id', companyId)
        .range(from, to),
    ),
    fetchAll<{ code: string; unlocked_at: string }>((from, to) =>
      admin
        .from('achievement_unlocks')
        .select('code, unlocked_at')
        .eq('user_id', userId)
        .eq('company_id', companyId)
        .range(from, to),
    ),
  ]);
  const ruleCounts = new Map<string, number>();
  for (const r of xpRows) ruleCounts.set(r.rule_key, (ruleCounts.get(r.rule_key) ?? 0) + 1);
  const xp = xpRows.reduce((sum, r) => sum + r.delta, 0);
  const creditDates = credits.map((c) => c.local_date);
  return {
    xp,
    ruleCounts,
    awards: xpRows.map((r) => ({ rule: r.rule_key, localDate: toLocal(new Date(r.created_at)) })),
    awardKeys: new Set(xpRows.map((r) => r.award_key)),
    creditDates,
    creditedToday: creditDates.includes(today),
    streak: weeklyStreak(creditDates, today),
    unlocked: new Map(unlocks.map((u) => [u.code, u.unlocked_at])),
  };
}

/** What the app shows for the streak (history trimmed to recent weeks). */
function streakView(streak: ReturnType<typeof weeklyStreak>, creditedToday: boolean) {
  return {
    current: streak.current,
    best: streak.best,
    goal: streak.goal,
    thisWeek: streak.thisWeek,
    atRisk: streak.atRisk,
    creditedToday,
    recent: streak.history.slice(-6),
  };
}

type Engagement = Awaited<ReturnType<typeof loadEngagement>>;

/** Display order: the order pickChallenges ranks them in. */
const CHALLENGE_ORDER = Object.keys(CHALLENGES) as ChallengeCode[];

/**
 * This week's challenges, picked from the person's gaps the first time
 * they're asked for in a week and then kept for the rest of it.
 */
async function loadChallenges(
  companyId: string,
  userId: string,
  week: string,
  gaps: ChallengeGaps,
): Promise<{ code: ChallengeCode; target: number }[]> {
  const read = async () => {
    const { data, error } = await admin
      .from('weekly_challenges')
      .select('code, target')
      .eq('user_id', userId)
      .eq('company_id', companyId)
      .eq('week_start', week);
    if (error) throw new Error(error.message);
    return ((data ?? []) as { code: string; target: number }[])
      .filter((c): c is { code: ChallengeCode; target: number } => c.code in CHALLENGES)
      .sort((a, b) => CHALLENGE_ORDER.indexOf(a.code) - CHALLENGE_ORDER.indexOf(b.code));
  };
  const existing = await read();
  if (existing.length) return existing;
  const { error } = await admin.from('weekly_challenges').upsert(
    pickChallenges(gaps).map((c) => ({
      user_id: userId,
      company_id: companyId,
      week_start: week,
      code: c.code,
      target: c.target,
      rule_version: ENGAGEMENT_RULES_VERSION,
    })),
    { onConflict: 'user_id,company_id,week_start,code', ignoreDuplicates: true },
  );
  if (error) throw new Error(error.message);
  // Re-read so two first loads racing each other end up showing the same set.
  return read();
}

/** What the app shows for each challenge. */
function challengesView(
  chosen: { code: ChallengeCode; target: number }[],
  engagement: Engagement,
  today: string,
  keyFor: (code: string) => string,
) {
  return challengeProgress(chosen, engagement.awards, engagement.creditDates, today).map((c) => ({
    ...c,
    title: CHALLENGES[c.code].title(c.target),
    icon: CHALLENGES[c.code].icon,
    xp: XP.weekly_challenge,
    paid: engagement.awardKeys.has(keyFor(c.code)),
  }));
}

async function home(companyId: string, userId: string, body: RequestBody): Promise<Response> {
  const location = body.location ?? '';
  const position = body.position ?? 'all';
  const now = new Date();
  const toLocal = await localCalendar(companyId, location);
  const today = toLocal(now);
  const week = weekStart(today);
  const [{ areas, dueNow, gaps }, engagement] = await Promise.all([
    areaStats(companyId, userId, location, position, now, today),
    loadEngagement(companyId, userId, today, toLocal),
  ]);
  const chosen = await loadChallenges(companyId, userId, week, gaps);

  const { data: sessions } = await admin
    .from('training_sessions')
    .select('id, mode, status, items')
    .eq('user_id', userId)
    .eq('company_id', companyId)
    .eq('local_date', today)
    .in('status', ['active', 'completed']);
  const rows = (sessions ?? []) as { id: string; mode: string; status: string; items: unknown[] }[];
  const open = rows.find((s) => s.status === 'active' && s.mode === 'today');
  let openProgress: { answered: number; total: number } | null = null;
  if (open) {
    const { count } = await admin
      .from('answer_attempts')
      .select('id', { count: 'exact', head: true })
      .eq('session_id', open.id);
    const total = open.items.filter((i) => (i as { kind: string }).kind === 'question').length;
    openProgress = { answered: count ?? 0, total };
  }

  return json({
    areas,
    dueNow,
    completedToday: rows.filter((s) => s.status === 'completed').length,
    openSession: open ? { id: open.id, ...openProgress } : null,
    progress: levelFor(engagement.xp),
    streak: streakView(engagement.streak, engagement.creditedToday),
    achievements: ACHIEVEMENTS.map((a) => ({
      ...a,
      unlockedAt: engagement.unlocked.get(a.code) ?? null,
    })),
    challenges: challengesView(chosen, engagement, today, (code) =>
      challengeAwardKey(userId, companyId, week, code),
    ),
    rank: professionalRank(areas),
  });
}

// ── start ────────────────────────────────────────────────────────────────────

async function sourceRefs(units: UnitRow[]): Promise<Map<string, SourceRef>> {
  const menuIds = [
    ...new Set(units.filter((u) => u.source_type === 'menu_item').map((u) => u.source_id)),
  ];
  const sopVersionIds = [
    ...new Set(units.filter((u) => u.source_type === 'sop').map((u) => u.source_id)),
  ];
  const [{ data: menu }, { data: versions }] = await Promise.all([
    menuIds.length
      ? admin.from('menu_items').select('id, name').in('id', menuIds)
      : Promise.resolve({ data: [] }),
    sopVersionIds.length
      ? admin.from('sop_versions').select('id, sops!inner(id, title)').in('id', sopVersionIds)
      : Promise.resolve({ data: [] }),
  ]);
  const menuName = new Map(
    ((menu ?? []) as { id: string; name: string }[]).map((m) => [m.id, m.name]),
  );
  const sopOf = new Map(
    ((versions ?? []) as unknown as { id: string; sops: { id: string; title: string } }[]).map(
      (v) => [v.id, v.sops],
    ),
  );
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

interface MenuRow {
  id: string;
  name: string;
  category: string | null;
  locations: string[] | null;
}
interface PhotoRow {
  menu_item_id: string;
  image_url: string;
  locations: string[] | null;
}

/** Menu + photos, loaded only when the session has photo questions. */
async function loadPhotoContext(companyId: string, location: string) {
  const items = await fetchAll<MenuRow>((from, to) =>
    admin
      .from('menu_items')
      .select('id, name, category, locations')
      .eq('company_id', companyId)
      .neq('category', 'Merch')
      .range(from, to),
  );
  const available = items.filter((m) => !m.locations?.length || m.locations.includes(location));
  const photos = await fetchAll<PhotoRow>((from, to) =>
    admin
      .from('menu_item_photos')
      .select('menu_item_id, image_url, locations, menu_items!inner(company_id)')
      .eq('menu_items.company_id', companyId)
      .order('sort_order')
      .range(from, to),
  );
  const photoOf = new Map<string, string>();
  for (const p of photos) {
    if (photoOf.has(p.menu_item_id)) continue;
    if (p.locations?.length && !p.locations.includes(location)) continue;
    photoOf.set(p.menu_item_id, p.image_url);
  }
  return { available, photoOf, byId: new Map(items.map((m) => [m.id, m])) };
}

type PhotoContext = Awaited<ReturnType<typeof loadPhotoContext>>;

/** "Kompot – FP" (family pack) is the same thing to a guest as "Kompot". */
function baseName(name: string): string {
  return name
    .replace(/\s*[–-]\s*FP$/i, '')
    .trim()
    .toLowerCase();
}

/** Same split as sync_photo_questions (040): its prompt says "dish" or "drink". */
function kindOf(category: string | null): 'dish' | 'drink' {
  return ['Dishes', 'Family packs', 'Bakery'].includes(category ?? '') ? 'dish' : 'drink';
}

/**
 * Three other items for photo distractors: same category first, then the
 * same kind (dish/drink, so "Which drink is this?" never offers a cake),
 * then anything — never a variant of the item itself or of each other.
 */
function distractors(
  ctx: PhotoContext,
  itemId: string,
  needPhoto: boolean,
  random: () => number,
): MenuRow[] {
  const self = ctx.byId.get(itemId);
  const selfBase = baseName(self?.name ?? '');
  const pool = ctx.available.filter(
    (m) =>
      m.id !== itemId && baseName(m.name) !== selfBase && (!needPhoto || ctx.photoOf.has(m.id)),
  );
  const sameCategory = (m: MenuRow) => m.category === self?.category;
  const sameKind = (m: MenuRow) => kindOf(m.category) === kindOf(self?.category ?? null);
  const tiers = [
    pool.filter(sameCategory),
    pool.filter((m) => !sameCategory(m) && sameKind(m)),
    pool.filter((m) => !sameKind(m)),
  ].map((tier) => shuffle(tier, random));
  const names = new Set<string>();
  const out: MenuRow[] = [];
  for (const m of tiers.flat()) {
    if (out.length === 3) break;
    if (names.has(baseName(m.name))) continue;
    names.add(baseName(m.name));
    out.push(m);
  }
  return out;
}

type DeliveredQuestion = Omit<
  Extract<DeliveredItem, { kind: 'question' }>,
  'unitId' | 'role' | 'source'
>;

/**
 * Turns one stored question version into what the player shows plus its key,
 * with options shuffled. null when it can't be delivered here (e.g. a photo
 * question without enough other photographed dishes for distractors).
 */
function deliver(
  q: { id: string; type: string },
  version: { prompt: string; content: Record<string, unknown> },
  stored: { answer: Record<string, unknown> },
  random: () => number,
  photo: PhotoContext | null,
): { item: DeliveredQuestion; key: AnswerKey } | null {
  const base = {
    kind: 'question' as const,
    questionId: q.id,
    type: q.type,
    prompt: version.prompt,
  };
  const content = version.content;
  const answer = stored.answer;

  switch (q.type) {
    case 'single':
    case 'scenario':
    case 'multi': {
      const options = (content.options as string[] | undefined) ?? [];
      const correct = new Set(
        Array.isArray(answer.correct) ? (answer.correct as string[]) : [answer.correct as string],
      );
      if (options.length < 2 || correct.size === 0) return null;
      const order = shuffle(options, random);
      const key = order.map((o, i) => (correct.has(o) ? i : -1)).filter((i) => i >= 0);
      if (key.length !== correct.size) return null;
      return {
        item: {
          ...base,
          options: order.map((text) => ({ text })),
          ...(q.type === 'multi' ? { selectCount: key.length } : {}),
        },
        key: { kind: 'choice', correct: key },
      };
    }
    case 'true_false':
      if (typeof answer.value !== 'boolean') return null;
      return { item: base, key: { kind: 'truth', value: answer.value } };
    case 'order': {
      const correctOrder = (answer.order as string[] | undefined) ?? [];
      if (correctOrder.length < 2) return null;
      let steps = shuffle(correctOrder, random);
      for (let tries = 0; tries < 5 && steps.every((s, i) => s === correctOrder[i]); tries++) {
        steps = shuffle(correctOrder, random);
      }
      return {
        item: { ...base, steps },
        key: { kind: 'order', order: correctOrder.map((s) => steps.indexOf(s)) },
      };
    }
    case 'image_single': {
      // Custom photo question: options are stored; correct_index points into them.
      if (Array.isArray(content.options)) {
        const options = content.options as { label?: string; image?: string | null }[];
        const correctIndex = answer.correct_index as number;
        const order = shuffle(
          options.map((o, i) => ({ o, i })),
          random,
        );
        return {
          item: {
            ...base,
            ...(typeof content.image === 'string' ? { image: content.image } : {}),
            options: order.map(({ o }) => ({
              ...(o.label ? { text: o.label } : {}),
              ...(o.image ? { image: o.image } : {}),
            })),
          },
          key: { kind: 'choice', correct: [order.findIndex(({ i }) => i === correctIndex)] },
        };
      }
      // Photo question from the menu: options are built now, from today's menu.
      if (!photo) return null;
      const itemId = content.menu_item_id as string;
      const self = photo.byId.get(itemId);
      const selfPhoto = photo.photoOf.get(itemId);
      if (!self || !selfPhoto) return null;
      if (content.mode === 'pick') {
        const others = distractors(photo, itemId, true, random);
        if (others.length < 3) return null;
        const order = shuffle([self, ...others], random);
        return {
          item: { ...base, options: order.map((m) => ({ image: photo.photoOf.get(m.id)! })) },
          key: { kind: 'choice', correct: [order.indexOf(self)] },
        };
      }
      const others = distractors(photo, itemId, false, random);
      if (others.length < 3) return null;
      const order = shuffle([self, ...others], random);
      return {
        item: { ...base, image: selfPhoto, options: order.map((m) => ({ text: m.name })) },
        key: { kind: 'choice', correct: [order.indexOf(self)] },
      };
    }
    default:
      // Retired types (open answer, fill in the blank) are never delivered.
      return null;
  }
}

async function sessionProgress(sessionId: string, keys: (StoredKey | null)[]) {
  const { data } = await admin
    .from('answer_attempts')
    .select('item_index, is_correct, response')
    .eq('session_id', sessionId);
  return (
    (data ?? []) as { item_index: number; is_correct: boolean; response: AnswerResponse }[]
  ).map((a) => ({
    index: a.item_index,
    correct: a.is_correct,
    response: a.response,
    answerKey: keys[a.item_index]?.key ?? null,
    explanation: keys[a.item_index]?.explanation ?? '',
  }));
}

async function start(companyId: string, userId: string, body: RequestBody): Promise<Response> {
  const location = body.location;
  const position = body.position ?? 'all';
  const mode = body.mode === 'practice' ? 'practice' : 'today';
  if (!location) return json({ error: 'location is required' }, 400);
  const now = new Date();
  const today = await localDate(companyId, location, now);

  // Resume today's open session; anything older (or a practice round) is abandoned.
  const { data: open } = await admin
    .from('training_sessions')
    .select('id, mode, local_date, items, answer_keys')
    .eq('user_id', userId)
    .eq('company_id', companyId)
    .eq('status', 'active');
  const openRows = (open ?? []) as {
    id: string;
    mode: string;
    local_date: string;
    items: DeliveredItem[];
    answer_keys: (StoredKey | null)[];
  }[];
  const resumable =
    mode === 'today'
      ? openRows.find((s) => s.mode === 'today' && s.local_date === today)
      : undefined;
  const stale = openRows.filter((s) => s !== resumable).map((s) => s.id);
  if (stale.length) {
    await admin.from('training_sessions').update({ status: 'abandoned' }).in('id', stale);
  }
  if (resumable) {
    return json({
      sessionId: resumable.id,
      mode,
      items: resumable.items,
      progress: await sessionProgress(resumable.id, resumable.answer_keys),
    });
  }

  const [{ units, byUnit, withLesson }, knowledge] = await Promise.all([
    loadCandidates(companyId, location, position),
    loadKnowledge(userId),
  ]);
  const scoped = body.area
    ? units.filter(
        (u) =>
          areaOf({ sourceType: u.source_type, topic: u.topic, importance: u.importance }) ===
          body.area,
      )
    : units;
  const candidates: UnitCandidate[] = scoped.map((u) => ({
    unitId: u.id,
    importance: u.importance,
    sourceKey: `${u.source_type}:${u.source_id}`,
    hasLesson: withLesson.has(u.id),
    questions: byUnit.get(u.id) ?? [],
  }));
  const knowledgeMap = new Map<string, KnowledgeState>(
    knowledge.map((k) => [
      k.unit_id,
      {
        due: k.due,
        state: k.state,
        lapses: k.lapses,
        lastRating: k.last_rating,
        lastQuestionId: k.last_question_id,
        lastReviewedAt: k.last_reviewed_at,
      },
    ]),
  );
  const sessionId = crypto.randomUUID();
  const plan = planSession({
    units: candidates,
    knowledge: knowledgeMap,
    now,
    seed: sessionId,
    mode,
  });
  if (plan.length === 0) return json({ sessionId: null, mode, items: [], progress: [] });

  // Load exactly what the plan needs.
  const unitById = new Map(scoped.map((u) => [u.id, u]));
  const planUnits = [...new Set(plan.map((p) => p.unitId))].map((id) => unitById.get(id)!);
  const questionIds = plan.filter((p) => p.questionId).map((p) => p.questionId!);
  const [{ data: qRows }, { data: lessonRows }, refs] = await Promise.all([
    admin.from('questions').select('id, type, current_version_id').in('id', questionIds),
    admin
      .from('lessons')
      .select('unit_id, title, body')
      .in(
        'unit_id',
        planUnits.map((u) => u.id),
      )
      .eq('status', 'active'),
    sourceRefs(planUnits),
  ]);
  const questionRows = (qRows ?? []) as { id: string; type: string; current_version_id: string }[];
  const versionIds = questionRows.map((q) => q.current_version_id);
  const [{ data: versionRows }, { data: keyRows }] = await Promise.all([
    admin.from('question_versions').select('id, prompt, content').in('id', versionIds),
    admin
      .from('question_answer_keys')
      .select('question_version_id, answer, explanation')
      .in('question_version_id', versionIds),
  ]);
  const versionOf = new Map(
    ((versionRows ?? []) as { id: string; prompt: string; content: Record<string, unknown> }[]).map(
      (v) => [v.id, v],
    ),
  );
  const keyOf = new Map(
    (
      (keyRows ?? []) as {
        question_version_id: string;
        answer: Record<string, unknown>;
        explanation: string;
      }[]
    ).map((k) => [k.question_version_id, k]),
  );
  const questionOf = new Map(questionRows.map((q) => [q.id, q]));
  const lessonOf = new Map(
    ((lessonRows ?? []) as { unit_id: string; title: string; body: string }[]).map((l) => [
      l.unit_id,
      l,
    ]),
  );
  const needsPhotos = questionRows.some(
    (q) =>
      q.type === 'image_single' &&
      !Array.isArray(versionOf.get(q.current_version_id)?.content.options),
  );
  const photo = needsPhotos ? await loadPhotoContext(companyId, location) : null;

  const items: DeliveredItem[] = [];
  const keys: (StoredKey | null)[] = [];
  const random = seededRandom(`${sessionId}:options`);
  for (const p of plan as PlanItem[]) {
    const source = refs.get(p.unitId)!;
    if (p.kind === 'lesson') {
      const lesson = lessonOf.get(p.unitId);
      if (!lesson) continue;
      items.push({
        kind: 'lesson',
        unitId: p.unitId,
        role: p.role,
        title: lesson.title,
        body: lesson.body,
        source,
      });
      keys.push(null);
      continue;
    }
    const q = questionOf.get(p.questionId!);
    const version = q ? versionOf.get(q.current_version_id) : undefined;
    const stored = q ? keyOf.get(q.current_version_id) : undefined;
    const delivered = q && version && stored ? deliver(q, version, stored, random, photo) : null;
    if (!q || !stored || !delivered) {
      // Can't deliver it: drop the lesson that would have introduced it too.
      const last = items.at(-1);
      if (last?.kind === 'lesson' && last.unitId === p.unitId) {
        items.pop();
        keys.pop();
      }
      continue;
    }
    const optionText = (delivered.item.options ?? []).map((o) => o.text ?? '').join(' ');
    items.push({ ...delivered.item, unitId: p.unitId, role: p.role, source });
    keys.push({
      key: delivered.key,
      explanation: stored.explanation,
      questionId: q.id,
      versionId: q.current_version_id,
      unitId: p.unitId,
      readingChars:
        delivered.item.prompt.length +
        optionText.length +
        (delivered.item.steps ?? []).join(' ').length,
    });
  }
  if (!items.some((i) => i.kind === 'question')) {
    return json({ sessionId: null, mode, items: [], progress: [] });
  }

  const { error } = await admin.from('training_sessions').insert({
    id: sessionId,
    company_id: companyId,
    user_id: userId,
    mode,
    location,
    position,
    items,
    answer_keys: keys,
    local_date: today,
  });
  if (error) return json({ error: error.message }, 500);
  await admin.from('learning_events').insert({
    company_id: companyId,
    user_id: userId,
    session_id: sessionId,
    type: 'session_start',
    data: { mode, area: body.area ?? null, items: items.length, roles: items.map((i) => i.role) },
  });
  return json({ sessionId, mode, items, progress: [] });
}

// ── answer ───────────────────────────────────────────────────────────────────

async function answer(companyId: string, userId: string, body: RequestBody): Promise<Response> {
  const { sessionId, index, response, idempotencyKey } = body;
  if (!sessionId || typeof index !== 'number' || !response || !idempotencyKey) {
    return json({ error: 'sessionId, index, response and idempotencyKey are required' }, 400);
  }
  const { data: session } = await admin
    .from('training_sessions')
    .select('id, user_id, company_id, items, answer_keys')
    .eq('id', sessionId)
    .maybeSingle();
  if (!session || session.user_id !== userId || session.company_id !== companyId) {
    return json({ error: 'Session not found' }, 404);
  }
  const stored = (session.answer_keys as (StoredKey | null)[])[index];
  const item = (session.items as DeliveredItem[])[index];
  if (!stored || item?.kind !== 'question') return json({ error: 'Not a question' }, 400);

  const result = {
    correct: grade(stored.key, response),
    answerKey: stored.key,
    explanation: stored.explanation,
    source: item.source,
  };

  // An already-answered item returns its result again; the first answer stands.
  const { data: previous } = await admin
    .from('answer_attempts')
    .select('is_correct')
    .eq('session_id', sessionId)
    .eq('item_index', index)
    .maybeSingle();
  if (previous) return json({ ...result, correct: previous.is_correct, duplicate: true });

  const now = new Date();
  const { data: row } = await admin
    .from('employee_knowledge')
    .select('card, state, due, last_reviewed_at')
    .eq('user_id', userId)
    .eq('unit_id', stored.unitId)
    .maybeSingle();
  const card = row ? reviveCard(row.card as Record<string, unknown>) : createEmptyCard(now);
  const latencyMs =
    typeof body.latencyMs === 'number' && body.latencyMs >= 0 ? Math.round(body.latencyMs) : null;
  const rating = rateAnswer({
    correct: result.correct,
    latencyMs,
    isReview: row?.state === 2,
    readingChars: stored.readingChars,
  });
  const next = scheduler.next(card, now, rating).card;
  const award = answerXp({
    correct: result.correct,
    role: item.role,
    isNew: !row,
    wasDue: !!row && Date.parse(row.due as string) <= now.getTime(),
    daysSinceLast: row?.last_reviewed_at
      ? (now.getTime() - Date.parse(row.last_reviewed_at as string)) / 86_400_000
      : null,
  });

  const { data: applied, error } = await admin.rpc('apply_answer', {
    p_attempt: {
      company_id: companyId,
      user_id: userId,
      session_id: sessionId,
      item_index: index,
      unit_id: stored.unitId,
      question_id: stored.questionId,
      question_version_id: stored.versionId,
      response,
      is_correct: result.correct,
      rating,
      latency_ms: latencyMs,
      options_hidden: body.optionsHidden === true,
      idempotency_key: idempotencyKey,
    },
    p_knowledge: {
      card: { ...next, rating_rules: RATING_RULES_VERSION },
      due: next.due.toISOString(),
      state: next.state,
      reps: next.reps,
      lapses: next.lapses,
    },
    p_xp: award
      ? { delta: award.xp, rule_key: award.rule, rule_version: ENGAGEMENT_RULES_VERSION }
      : null,
  });
  if (error) return json({ error: error.message }, 500);
  // false: a concurrent retry recorded this item first (and paid its XP).
  return json({ ...result, xp: applied ? (award?.xp ?? 0) : 0 });
}

// ── complete ─────────────────────────────────────────────────────────────────

/** Mission complete: the summary plus level, streak and what this session unlocked. */
async function completionView(
  companyId: string,
  userId: string,
  location: string,
  summary: SessionSummary,
): Promise<Response> {
  const toLocal = await localCalendar(companyId, location);
  const engagement = await loadEngagement(companyId, userId, toLocal(new Date()), toLocal);
  const rewards = summary.rewards;
  return json({
    summary,
    progress: levelFor(engagement.xp),
    levelBefore: levelFor(rewards?.xpBefore ?? engagement.xp).level,
    streak: streakView(engagement.streak, engagement.creditedToday),
    unlocked: ACHIEVEMENTS.filter((a) => rewards?.unlocked.includes(a.code)),
    challengesDone: rewards?.challenges ?? [],
  });
}

interface SessionSummary {
  questions: number;
  answered: number;
  correct: number;
  lessons: number;
  learned: number;
  reviewed: number;
  weakFixed: number;
  challengeSolved: number;
  missed: { prompt: string; source: SourceRef }[];
  dueSoon: number;
  rewards?: {
    xpEarned: number;
    xpBefore: number;
    /** This session earned today's streak credit. */
    credited: boolean;
    unlocked: string[];
    /** Weekly challenges this session finished (each paid XP.weekly_challenge). */
    challenges?: { code: string; title: string; icon: string; xp: number }[];
  };
}

async function complete(companyId: string, userId: string, body: RequestBody): Promise<Response> {
  if (!body.sessionId) return json({ error: 'sessionId is required' }, 400);
  const { data: session } = await admin
    .from('training_sessions')
    .select('id, user_id, company_id, status, mode, location, position, items, summary')
    .eq('id', body.sessionId)
    .maybeSingle();
  if (!session || session.user_id !== userId || session.company_id !== companyId) {
    return json({ error: 'Session not found' }, 404);
  }
  const location = session.location as string;
  if (session.status === 'completed' && session.summary) {
    return completionView(companyId, userId, location, session.summary as SessionSummary);
  }

  const items = session.items as DeliveredItem[];
  const { data: attempts } = await admin
    .from('answer_attempts')
    .select('item_index, is_correct')
    .eq('session_id', session.id);
  const rows = (attempts ?? []) as { item_index: number; is_correct: boolean }[];
  const byRole = (role: string, ok?: boolean) =>
    rows.filter(
      (a) => items[a.item_index]?.role === role && (ok === undefined || a.is_correct === ok),
    ).length;
  const missed = rows
    .filter((a) => !a.is_correct)
    .map((a) => items[a.item_index])
    .filter((i): i is Extract<DeliveredItem, { kind: 'question' }> => i?.kind === 'question')
    .map((i) => ({ prompt: i.prompt, source: i.source }));

  const now = new Date();
  const toLocal = await localCalendar(companyId, location);
  const today = toLocal(now);
  const week = weekStart(today);
  const dailyKey = `daily:${userId}:${companyId}:${today}`;
  const [{ count: dueSoon }, before, { areas, gaps }, { data: sessionXp }, { data: dailyPaid }] =
    await Promise.all([
      admin
        .from('employee_knowledge')
        .select('unit_id', { count: 'exact', head: true })
        .eq('user_id', userId)
        .lte('due', new Date(now.getTime() + 24 * 3600 * 1000).toISOString()),
      loadEngagement(companyId, userId, today, toLocal),
      areaStats(companyId, userId, location, session.position as string, now, today),
      admin.from('xp_ledger').select('delta').eq('session_id', session.id),
      admin.from('xp_ledger').select('id').eq('award_key', dailyKey).maybeSingle(),
    ]);
  const chosen = await loadChallenges(companyId, userId, week, gaps);

  const base = {
    questions: items.filter((i) => i.kind === 'question').length,
    answered: rows.length,
    correct: rows.filter((a) => a.is_correct).length,
    lessons: items.filter((i) => i.kind === 'lesson').length,
    learned: byRole('new', true),
    reviewed: byRole('review') + byRole('warmup') + byRole('practice'),
    weakFixed: byRole('weak', true),
    challengeSolved: byRole('challenge', true),
    missed,
    dueSoon: dueSoon ?? 0,
  };

  // Today's training pays a once-a-day bonus; any substantive session (free
  // practice too) earns the day's streak credit.
  const substantive = isSubstantive(base);
  const daily = substantive && session.mode === 'today' && !dailyPaid ? XP.daily_session : 0;
  const answerXpTotal = (sessionXp ?? []).reduce((sum, r) => sum + (r.delta as number), 0);
  const creditDatesAfter = substantive ? [...before.creditDates, today] : before.creditDates;
  // This session's answers are already in the ledger; its credit isn't yet.
  const challengeKey = (code: string) => challengeAwardKey(userId, companyId, week, code);
  const challengesDone = challengeProgress(chosen, before.awards, creditDatesAfter, today)
    .filter((c) => c.done && !before.awardKeys.has(challengeKey(c.code)))
    .map((c) => ({
      code: c.code,
      title: CHALLENGES[c.code].title(c.target),
      icon: CHALLENGES[c.code].icon,
      xp: XP.weekly_challenge,
    }));
  const challengeXp = challengesDone.length * XP.weekly_challenge;
  const xpAfter = before.xp + daily + challengeXp;
  const streakAfter = weeklyStreak(creditDatesAfter, today);
  const unlocked = newAchievements(
    {
      level: levelFor(xpAfter).level,
      streak: streakAfter,
      reviewsCorrect: before.ruleCounts.get('review') ?? 0,
      weakMastered: before.ruleCounts.get('weak_mastered') ?? 0,
      session: base,
      areas: Object.fromEntries(
        areas.map((a) => [
          a.area,
          { coverage: a.total ? a.assessed / a.total : 0, recall: a.recall },
        ]),
      ),
    },
    before.unlocked.keys(),
  );
  const summary: SessionSummary = {
    ...base,
    rewards: {
      xpEarned: answerXpTotal + daily + challengeXp,
      xpBefore: before.xp - answerXpTotal,
      credited: substantive && !before.creditedToday,
      unlocked,
      challenges: challengesDone,
    },
  };

  const awards = [
    ...(daily ? [{ delta: daily, rule_key: 'daily_session', award_key: dailyKey }] : []),
    ...challengesDone.map((c) => ({
      delta: c.xp,
      rule_key: 'weekly_challenge',
      award_key: challengeKey(c.code),
    })),
  ].map((a) => ({ ...a, rule_version: ENGAGEMENT_RULES_VERSION }));

  const { data: finished, error } = await admin.rpc('finish_session', {
    p_session_id: session.id,
    p_summary: summary,
    p_awards: awards,
    p_credit: substantive ? { local_date: today, rule_version: ENGAGEMENT_RULES_VERSION } : null,
    p_unlocks: unlocked.map((code) => ({
      code,
      rule_version: ENGAGEMENT_RULES_VERSION,
      evidence: {
        level: levelFor(xpAfter).level,
        streak: streakAfter.current,
        weeksMet: streakAfter.weeksMet,
        session: { questions: base.questions, answered: base.answered, correct: base.correct },
      },
    })),
  });
  if (error) return json({ error: error.message }, 500);
  if (!finished) {
    // Completed by a concurrent request; show what that one recorded.
    const { data: done } = await admin
      .from('training_sessions')
      .select('summary')
      .eq('id', session.id)
      .maybeSingle();
    if (!done?.summary) return json({ error: 'Session is no longer active' }, 409);
    return completionView(companyId, userId, location, done.summary as SessionSummary);
  }
  return completionView(companyId, userId, location, summary);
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
      case 'home':
        return await home(caller.companyId, caller.userId, body);
      case 'start':
        return await start(caller.companyId, caller.userId, body);
      case 'answer':
        return await answer(caller.companyId, caller.userId, body);
      case 'complete':
        return await complete(caller.companyId, caller.userId, body);
      default:
        return json({ error: 'Unknown action' }, 400);
    }
  } catch (e) {
    if (e instanceof AccessError) return json({ error: e.message }, e.status);
    return json({ error: (e as Error).message }, 500);
  }
});

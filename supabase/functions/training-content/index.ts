// Content engine (Training Center Phase 2): turns menu items and SOP versions
// into knowledge units, lessons and validated questions.
//
//   enqueue  { companyId, scope: 'pilot' | 'all' } or { companyId, sources: [{type, id}] }
//            Queues one generation_jobs row per source at its current content
//            hash. Unchanged content is never re-queued; failed jobs are retried.
//   refresh  { companyId, sources?: [{type, id}] }
//            For sources that were generated before: re-queue the ones whose
//            text changed since (rules/guidelines changes don't count) and
//            start a worker. Called by the app after an admin saves a dish or
//            leaves an edited SOP; without sources, checks every generated one.
//   work     { companyId }
//            Claims the oldest queued job and processes it in the background
//            (EdgeRuntime.waitUntil), returning straight away. The admin
//            screen calls this repeatedly — several in parallel — and polls
//            generation_jobs for progress.
//
// Company admins only. All writes go through apply_generation_result() so a
// job lands completely or not at all.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { AccessError, resolveCaller } from '../_shared/access.ts';
import { loadSource, type SourceType, type TrainingSource } from '../_shared/trainingSources.ts';
import { MAX_QUESTIONS_PER_SOURCE, MAX_REVISION_ROUNDS } from '../_shared/questionRules.ts';
import {
  costUsd,
  MAX_TRUE_FALSE_SHARE,
  extractUnits,
  reviseQuestions,
  generateMaterial,
  shapeQuestion,
  validateQuestions,
  type ExtractedUnit,
  type Importance,
  type ShapedQuestion,
  type Usage,
} from '../_shared/trainingGenerator.ts';

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void };

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_PUBLISHABLE_KEY = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS')!).default;
const SUPABASE_SECRET_KEY = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')!).default;

const admin = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY);

const PILOT_MENU_ITEMS = 15;
const PILOT_SOPS = 10;
const MAX_ATTEMPTS = 3;
/** A running job older than this is assumed to have died with its worker. */
const STALE_AFTER_MS = 10 * 60 * 1000;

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
  action?: 'enqueue' | 'refresh' | 'work';
  companyId?: string;
  scope?: 'pilot' | 'all';
  sources?: { type: SourceType; id: string }[];
}

// ── Choosing sources ─────────────────────────────────────────────────────────

/** Takes items round-robin across groups so a sample covers every category. */
function roundRobin<T>(groups: Map<string, T[]>, limit: number): T[] {
  const lists = [...groups.values()];
  const picked: T[] = [];
  for (let i = 0; picked.length < limit && lists.some((l) => i < l.length); i++) {
    for (const list of lists) {
      if (i < list.length && picked.length < limit) picked.push(list[i]!);
    }
  }
  return picked;
}

async function candidateSources(
  companyId: string,
  scope: 'pilot' | 'all',
): Promise<{ type: SourceType; id: string }[]> {
  const { data: menu } = await admin
    .from('menu_items')
    .select('id, category, name')
    .eq('company_id', companyId)
    .is('deleted_at', null)
    .neq('category', 'Merch')
    .order('category')
    .order('name');
  const { data: versions } = await admin
    .from('sop_versions')
    .select('id, sops!inner(title, company_id, sop_categories(name))')
    .eq('sops.company_id', companyId);

  const menuRows = (menu ?? []) as { id: string; category: string | null }[];
  const sopRows = (
    (versions ?? []) as unknown as {
      id: string;
      sops: { title: string; sop_categories: { name: string } | null };
    }[]
  ).sort((a, b) => a.sops.title.localeCompare(b.sops.title));

  if (scope === 'all') {
    return [
      ...menuRows.map((r) => ({ type: 'menu_item' as const, id: r.id })),
      ...sopRows.map((r) => ({ type: 'sop' as const, id: r.id })),
    ];
  }

  const menuByCategory = new Map<string, string[]>();
  for (const r of menuRows) {
    const key = r.category ?? '';
    menuByCategory.set(key, [...(menuByCategory.get(key) ?? []), r.id]);
  }
  const sopByCategory = new Map<string, string[]>();
  for (const r of sopRows) {
    const key = r.sops.sop_categories?.name ?? '';
    sopByCategory.set(key, [...(sopByCategory.get(key) ?? []), r.id]);
  }
  // Over-pick SOPs: some turn out kitchen-only or empty and are skipped.
  return [
    ...roundRobin(menuByCategory, PILOT_MENU_ITEMS).map((id) => ({
      type: 'menu_item' as const,
      id,
    })),
    ...roundRobin(sopByCategory, PILOT_SOPS * 2).map((id) => ({ type: 'sop' as const, id })),
  ];
}

async function enqueue(companyId: string, userId: string, body: RequestBody): Promise<Response> {
  const requested =
    body.sources ?? (body.scope ? await candidateSources(companyId, body.scope) : []);
  if (requested.length === 0) return json({ error: 'Nothing to queue' }, 400);

  let queued = 0;
  let unchanged = 0;
  let sopsQueued = 0;
  const skipped: { label: string; reason: string }[] = [];

  for (const { type, id } of requested) {
    if (body.scope === 'pilot' && type === 'sop' && sopsQueued >= PILOT_SOPS) break;
    const source = await loadSource(admin, type, id);
    if (!source || source.companyId !== companyId) {
      // A SOP source is a sop_versions id, not a sops id — say so rather than drop it.
      skipped.push({ label: `${type} ${id}`, reason: 'not found in this company' });
      continue;
    }
    if (source.skip) {
      skipped.push({ label: source.label, reason: source.skip });
      continue;
    }

    const { data: inserted } = await admin
      .from('generation_jobs')
      .upsert(
        {
          company_id: companyId,
          source_type: type,
          source_id: id,
          source_hash: source.hash,
          content_hash: source.contentHash,
          label: source.label,
          requested_by: userId,
        },
        { onConflict: 'source_type,source_id,source_hash', ignoreDuplicates: true },
      )
      .select('id');
    if (inserted && inserted.length > 0) {
      queued++;
      if (type === 'sop') sopsQueued++;
      continue;
    }
    // Already known at this hash — retry it if it failed, otherwise leave it.
    const { data: retried } = await admin
      .from('generation_jobs')
      .update({ status: 'queued', attempts: 0, error: null })
      .match({ source_type: type, source_id: id, source_hash: source.hash, status: 'failed' })
      .select('id');
    if (retried && retried.length > 0) {
      queued++;
      if (type === 'sop') sopsQueued++;
    } else {
      unchanged++;
    }
  }

  return json({ queued, unchanged, skipped });
}

// ── Processing one job ───────────────────────────────────────────────────────

interface Job {
  id: string;
  company_id: string;
  source_type: SourceType;
  source_id: string;
  attempts: number;
}

async function processJob(job: Job): Promise<void> {
  const usage: Usage = { inputTokens: 0, outputTokens: 0 };
  try {
    const source = await loadSource(admin, job.source_type, job.source_id);
    if (!source) throw new Error('source no longer exists');
    const result = await buildResult(job, source, usage);
    const { error } = await admin.rpc('apply_generation_result', {
      p_job: job.id,
      p_result: result,
    });
    if (error) throw new Error(error.message);
  } catch (e) {
    const message = (e as Error).message.slice(0, 500);
    await admin
      .from('generation_jobs')
      .update({
        status: job.attempts >= MAX_ATTEMPTS ? 'failed' : 'queued',
        error: message,
        finished_at: new Date().toISOString(),
        stats: {
          input_tokens: usage.inputTokens,
          output_tokens: usage.outputTokens,
          cost_usd: costUsd(usage),
        },
      })
      .eq('id', job.id);
  }
}

/** Average live questions per unit — turns the question cap into a unit budget. */
const QUESTIONS_PER_UNIT_ESTIMATE = 2.2;
const IMPORTANCE_RANK: Record<Importance, number> = { critical: 0, core: 1, background: 2 };

async function buildResult(job: Job, source: TrainingSource, usage: Usage) {
  const [{ data: existingRows }, { data: company }, { data: locationRows }] = await Promise.all([
    admin
      .from('knowledge_units')
      .select('id, statement, rules_key')
      .eq('source_type', job.source_type)
      .eq('source_id', job.source_id)
      .eq('status', 'active'),
    admin.from('companies').select('settings').eq('id', job.company_id).single(),
    admin.from('locations').select('code').eq('company_id', job.company_id),
  ]);
  // Only units made under the current rules and guidelines can be kept; the
  // rest are retired and their facts re-extracted under the new rules.
  const existing = (
    (existingRows ?? []) as { id: string; statement: string; rules_key: string | null }[]
  ).filter((u) => u.rules_key === source.rulesKey);
  const existingIds = new Set(existing.map((u) => u.id));
  const knownCodes = new Set((locationRows ?? []).map((l) => l.code as string));
  // Default on: a company must opt out of reviewing critical content.
  const requireReview =
    (company?.settings as { require_critical_review?: boolean } | null)?.require_critical_review !==
    false;

  // ── Extract, chunk by chunk, sharing one unit budget by chunk length ──
  const keepIds = new Set<string>();
  const units: ExtractedUnit[] = [];
  const unitBudget = Math.max(
    1,
    Math.floor(MAX_QUESTIONS_PER_SOURCE / QUESTIONS_PER_UNIT_ESTIMATE) - existing.length,
  );
  const totalChars = source.chunks.reduce((n, c) => n + c.length, 0);
  for (const chunk of source.chunks) {
    const chunkBudget = Math.max(3, Math.round((unitBudget * chunk.length) / totalChars));
    const extracted = await extractUnits(chunk, existing, chunkBudget, source.guidelines, usage);
    for (const id of extracted.keep_ids) if (existingIds.has(id)) keepIds.add(id);
    units.push(...extracted.units);
  }

  // Questions already live on kept units count toward the cap.
  let keptActive = 0;
  if (keepIds.size > 0) {
    const { count } = await admin
      .from('questions')
      .select('id', { count: 'exact', head: true })
      .in('unit_id', [...keepIds])
      .eq('status', 'active');
    keptActive = count ?? 0;
  }

  const items =
    units.length > 0 ? await generateMaterial(source.text, units, source.guidelines, usage) : [];
  const itemByUnit = new Map(items.map((it) => [it.unit_index, it]));

  // Shape every question; only well-formed ones go to the validator.
  const shaped: { unitIndex: number; q: ShapedQuestion }[] = [];
  units.forEach((_, i) => {
    for (const raw of itemByUnit.get(i)?.questions ?? [])
      shaped.push({ unitIndex: i, q: shapeQuestion(raw) });
  });
  // Guardrail: true/false stays at most ~a quarter of the source's questions.
  const maxTrueFalse = Math.max(1, Math.floor(shaped.length * MAX_TRUE_FALSE_SHARE));
  let trueFalseSeen = 0;
  for (const item of shaped) {
    if (item.q.structuralIssue || item.q.type !== 'true_false') continue;
    if (++trueFalseSeen > maxTrueFalse)
      item.q.structuralIssue = 'too many true/false questions for this source';
  }
  type Shaped = (typeof shaped)[number];
  const toInput = (s: Shaped) => ({
    q: s.q,
    locations: units[s.unitIndex]!.locations,
    fact: s.unitIndex,
  });
  const wellFormed = shaped.filter((s) => !s.q.structuralIssue);
  const verdicts = await validateQuestions(
    source.text,
    wellFormed.map(toInput),
    source.guidelines,
    usage,
  );
  const verdictOf = new Map<Shaped, { ok: boolean; issue: string }>();
  for (const s of shaped) {
    verdictOf.set(
      s,
      s.q.structuralIssue
        ? { ok: false, issue: s.q.structuralIssue }
        : verdicts[wellFormed.indexOf(s)]!,
    );
  }

  // Rejected questions go back to the generator with the checker's reason and
  // are re-checked, up to MAX_REVISION_ROUNDS times. Each round re-checks the
  // rewrites against the already-approved questions for duplicates.
  const pastIssues = new Map<Shaped, string[]>();
  let revisionRounds = 0;
  for (let round = 1; round <= MAX_REVISION_ROUNDS; round++) {
    const failing = shaped.filter((s) => !verdictOf.get(s)!.ok);
    if (failing.length === 0) break;
    for (const s of failing)
      pastIssues.set(s, [...(pastIssues.get(s) ?? []), verdictOf.get(s)!.issue]);
    let trueFalseRoom =
      maxTrueFalse - shaped.filter((s) => verdictOf.get(s)!.ok && s.q.type === 'true_false').length;
    let rewrites;
    try {
      rewrites = await reviseQuestions(
        source.text,
        failing.map((s) => ({ unit: units[s.unitIndex]!, q: s.q, issues: pastIssues.get(s)! })),
        trueFalseRoom > 0,
        source.guidelines,
        usage,
      );
    } catch {
      break; // keep what passed so far rather than fail the whole job
    }
    revisionRounds = round;
    const toCheck: Shaped[] = [];
    failing.forEach((s, i) => {
      const raw = rewrites[i];
      if (!raw) return;
      s.q = shapeQuestion(raw);
      if (!s.q.structuralIssue && s.q.type === 'true_false' && --trueFalseRoom < 0)
        s.q.structuralIssue = 'too many true/false questions for this source';
      if (s.q.structuralIssue) verdictOf.set(s, { ok: false, issue: s.q.structuralIssue });
      else toCheck.push(s);
    });
    const approved = shaped.filter((s) => verdictOf.get(s)!.ok);
    let recheck;
    try {
      recheck = await validateQuestions(
        source.text,
        toCheck.map(toInput),
        source.guidelines,
        usage,
        approved.map(toInput),
      );
    } catch {
      for (const s of toCheck)
        verdictOf.set(s, { ok: false, issue: 'quality check failed to run' });
      break;
    }
    toCheck.forEach((s, i) => verdictOf.set(s, recheck[i]!));
  }
  const revisedOk = shaped.filter((s) => pastIssues.has(s) && verdictOf.get(s)!.ok).length;

  // Enforce the cap: passing questions are kept by importance (critical
  // first), then in source order; the overflow isn't stored at all.
  const passing = shaped
    .filter((s) => verdictOf.get(s)!.ok)
    .sort(
      (a, b) =>
        IMPORTANCE_RANK[units[a.unitIndex]!.importance] -
          IMPORTANCE_RANK[units[b.unitIndex]!.importance] || a.unitIndex - b.unitIndex,
    );
  const overflow = new Set(passing.slice(Math.max(0, MAX_QUESTIONS_PER_SOURCE - keptActive)));

  let active = 0;
  let rejected = 0;
  let pending = 0;

  const newUnits = units
    .map((unit, i) => {
      const item = itemByUnit.get(i);
      const questions = shaped
        .filter((s) => s.unitIndex === i && !overflow.has(s))
        .map((s) => {
          const earlier = pastIssues.get(s);
          const verdict = {
            ...verdictOf.get(s)!,
            ...(earlier ? { revisions: earlier.length, earlier_issues: earlier } : {}),
          };
          let status: 'active' | 'rejected' | 'pending_review';
          if (!verdict.ok) status = 'rejected';
          else if (unit.importance === 'critical' && requireReview) status = 'pending_review';
          else status = 'active';
          if (status === 'active') active++;
          else if (status === 'rejected') rejected++;
          else pending++;
          return {
            type: s.q.type,
            difficulty: s.q.difficulty,
            status,
            prompt: s.q.prompt,
            content: s.q.content,
            answer: s.q.answer,
            explanation: s.q.explanation,
            validation: verdict,
          };
        });
      return {
        topic: unit.topic,
        statement: unit.statement,
        source_quote: unit.source_quote,
        locations: unit.locations.filter((code) => knownCodes.has(code)),
        positions: source.positions,
        importance: unit.importance,
        lesson: item ? { title: item.lesson.title, body: item.lesson.body } : null,
        questions,
      };
    })
    // A unit whose every question fell to the cap isn't worth storing.
    .filter(
      (u, i) => u.questions.length > 0 || !shaped.some((s) => s.unitIndex === i && overflow.has(s)),
    );

  return {
    rules_key: source.rulesKey,
    keep_unit_ids: [...keepIds],
    new_units: newUnits,
    stats: {
      units_kept: keepIds.size,
      units_added: newUnits.length,
      questions_active: active,
      questions_rejected: rejected,
      questions_pending: pending,
      questions_capped: overflow.size,
      questions_revised_ok: revisedOk,
      revision_rounds: revisionRounds,
      input_tokens: usage.inputTokens,
      output_tokens: usage.outputTokens,
      cost_usd: costUsd(usage),
    },
  };
}

async function work(companyId: string): Promise<Response> {
  // Requeue (or give up on) jobs whose worker died mid-run.
  const staleBefore = new Date(Date.now() - STALE_AFTER_MS).toISOString();
  await admin
    .from('generation_jobs')
    .update({ status: 'queued', error: 'worker timed out' })
    .eq('company_id', companyId)
    .eq('status', 'running')
    .lt('started_at', staleBefore)
    .lt('attempts', MAX_ATTEMPTS);
  await admin
    .from('generation_jobs')
    .update({ status: 'failed', error: 'worker timed out' })
    .eq('company_id', companyId)
    .eq('status', 'running')
    .lt('started_at', staleBefore);

  const { data, error } = await admin.rpc('claim_generation_job', { p_company: companyId });
  if (error) return json({ error: error.message }, 500);
  const job = data as Job | null;
  if (!job?.id) return json({ claimed: null });

  EdgeRuntime.waitUntil(drain(companyId, job));
  return json({ claimed: job.id });
}

/** Stop claiming new jobs after this long, so a worker finishes inside the edge runtime's wall-clock limit. */
const DRAIN_BUDGET_MS = 150_000; // a job can take ~4 min with revision rounds

// Processes the claimed job, then keeps claiming the next queued one until
// the queue is empty or the time budget is spent — so a refresh drains on
// its own without anyone keeping the admin screen open.
async function drain(companyId: string, first: Job): Promise<void> {
  const started = Date.now();
  let job: Job | null = first;
  while (job) {
    await processJob(job);
    if (Date.now() - started > DRAIN_BUDGET_MS) return;
    const { data } = await admin.rpc('claim_generation_job', { p_company: companyId });
    job = (data as Job | null)?.id ? (data as Job) : null;
  }
}

async function refresh(companyId: string, userId: string, body: RequestBody): Promise<Response> {
  let requested = body.sources;
  if (!requested) {
    const { data } = await admin
      .from('knowledge_units')
      .select('source_type, source_id')
      .eq('company_id', companyId)
      .eq('kind', 'generated')
      .eq('status', 'active');
    const seen = new Set<string>();
    requested = [];
    for (const u of (data ?? []) as { source_type: SourceType; source_id: string }[]) {
      if (seen.has(u.source_id)) continue;
      seen.add(u.source_id);
      requested.push({ type: u.source_type, id: u.source_id });
    }
  }

  let queued = 0;
  for (const { type, id } of requested) {
    const { data: latest } = await admin
      .from('generation_jobs')
      .select('id, content_hash')
      .eq('source_type', type)
      .eq('source_id', id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    // Never generated → not ours to start; that's what Generate is for.
    if (!latest) continue;

    const source = await loadSource(admin, type, id);
    if (!source || source.companyId !== companyId || source.skip) continue;
    if (latest.content_hash === null) {
      // Jobs from before content hashes existed: take today's text as the baseline.
      await admin
        .from('generation_jobs')
        .update({ content_hash: source.contentHash })
        .eq('id', latest.id);
      continue;
    }
    if (latest.content_hash === source.contentHash) continue;

    // Only the newest edit matters — drop older edits still waiting.
    await admin
      .from('generation_jobs')
      .delete()
      .match({ source_type: type, source_id: id, status: 'queued' });
    const { data: inserted } = await admin
      .from('generation_jobs')
      .upsert(
        {
          company_id: companyId,
          source_type: type,
          source_id: id,
          source_hash: source.hash,
          content_hash: source.contentHash,
          label: source.label,
          requested_by: userId,
        },
        { onConflict: 'source_type,source_id,source_hash', ignoreDuplicates: true },
      )
      .select('id');
    if (inserted && inserted.length > 0) queued++;
  }

  if (queued > 0) await work(companyId);
  return json({ queued });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS_HEADERS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  let body: RequestBody;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Invalid JSON body' }, 400);
  }

  let caller;
  try {
    caller = await resolveCaller(
      req,
      admin,
      SUPABASE_URL,
      SUPABASE_PUBLISHABLE_KEY,
      body.companyId,
    );
  } catch (e) {
    if (e instanceof AccessError) return json({ error: e.message }, e.status);
    throw e;
  }
  if (!caller.isAdmin) return json({ error: 'Admin only' }, 403);

  if (body.action === 'enqueue') return enqueue(caller.companyId, caller.userId, body);
  if (body.action === 'refresh') return refresh(caller.companyId, caller.userId, body);
  if (body.action === 'work') return work(caller.companyId);
  return json({ error: "action must be 'enqueue', 'refresh' or 'work'" }, 400);
});

// Admin-triggered AI quiz-question generation for a SOP or a menu item.
// Never auto-publishes — every inserted row lands as status='draft' for an
// admin to review (same convention as caption-image's regenerate action and
// the SOP editor's AI-assisted features).
//
// Menu items: resolves fields per eligible location and buckets locations
// by identical resolved values BEFORE calling the model, so one generation
// call only ever sees one bucket's values — the model physically cannot
// produce a question whose answer is wrong at some other location. One
// insert batch per bucket, tagged with that bucket's locations.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { blocksToText, extractHeaders, type BnBlock } from '../_shared/blocksToText.ts';
import { generateQuestions } from '../_shared/generateQuestions.ts';
import { AccessError, resolveCaller } from '../_shared/access.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_PUBLISHABLE_KEY = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS')!).default;
const SUPABASE_SECRET_KEY = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')!).default;

const admin = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY);

const MENU_FIELDS = [
  'ingredients',
  'description',
  'presentation',
  'takeout',
  'facts',
  'upsell',
] as const;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-company-id',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

// Company admins only. Returns the company to generate within, or an error response.
async function requireAdmin(req: Request, requestedCompanyId?: string): Promise<string | Response> {
  try {
    const caller = await resolveCaller(req, admin, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, requestedCompanyId);
    if (!caller.isAdmin) return json({ error: 'Admin only' }, 403);
    return caller.companyId;
  } catch (e) {
    if (e instanceof AccessError) return json({ error: e.message }, e.status);
    throw e;
  }
}

// ── Shared context: glossary + SOP catalog (for the get_sop_content tool) ───

async function fetchGlossaryContext(companyId: string): Promise<string> {
  const { data } = await admin
    .from('glossary_terms')
    .select('term, definition')
    .eq('company_id', companyId)
    .eq('status', 'active');
  if (!data || data.length === 0) return '';
  return data.map((t) => `${t.term as string}: ${t.definition as string}`).join('\n');
}

interface SopCatalogEntry {
  title: string;
  category: string;
  headers: string[];
}

async function fetchSopCatalog(companyId: string): Promise<SopCatalogEntry[]> {
  const { data } = await admin
    .from('sops')
    .select('title, sop_categories(name), sop_versions(headers, updated_at)')
    .eq('company_id', companyId);
  if (!data) return [];
  return data.map((row) => {
    const cat = row.sop_categories as { name: string } | { name: string }[] | null;
    const category = (Array.isArray(cat) ? cat[0]?.name : cat?.name) ?? 'Uncategorized';
    const versions = (row.sop_versions as { headers: string[]; updated_at: string }[] | null) ?? [];
    const latest = versions.sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1))[0];
    return { title: row.title as string, category, headers: latest?.headers ?? [] };
  });
}

function catalogToText(catalog: SopCatalogEntry[]): string {
  return catalog
    .map(
      (s) =>
        `${s.title} (${s.category})${s.headers.length ? ` - sections: ${s.headers.join(', ')}` : ''}`,
    )
    .join('\n');
}

async function makeGetSopContent(companyId: string): Promise<(title: string) => Promise<string>> {
  return async (requestedTitle: string): Promise<string> => {
    const normalized = requestedTitle.trim().toLowerCase();
    const { data: sops } = await admin.from('sops').select('id, title').eq('company_id', companyId);
    let match = (sops ?? []).find((s) => (s.title as string).trim().toLowerCase() === normalized);
    if (!match) {
      match = (sops ?? []).find((s) => {
        const t = (s.title as string).trim().toLowerCase();
        return t.includes(normalized) || normalized.includes(t);
      });
    }
    if (!match) return `No SOP found matching "${requestedTitle}".`;
    const { data: versions } = await admin
      .from('sop_versions')
      .select('content')
      .eq('sop_id', match.id)
      .order('updated_at', { ascending: false })
      .limit(1);
    const content = versions?.[0]?.content as BnBlock[] | undefined;
    if (!content) return `SOP "${match.title}" has no content yet.`;
    return await blocksToText(content, (url) => resolveImageCaption(url));
  };
}

function makeProposeGlossaryTerm(companyId: string) {
  return async (term: string, definition: string): Promise<void> => {
    await admin
      .from('glossary_terms')
      .upsert(
        { term, definition, status: 'draft', company_id: companyId },
        { onConflict: 'company_id,term', ignoreDuplicates: true },
      );
  };
}

// Shared by SOP content fetches and menu-item field resolution below —
// caption context (which SOP/heading) isn't used by either caller, only the
// cached caption text.
async function resolveImageCaption(url: string): Promise<string> {
  const { data } = await admin
    .from('image_captions')
    .select('caption')
    .eq('image_url', url)
    .maybeSingle();
  return data?.caption ?? '(no description available)';
}

// ── Menu item field resolution + location bucketing ─────────────────────────

interface MenuItemRow {
  id: string;
  name: string;
  locations: string[];
  overrides: Record<string, Record<string, BnBlock[]>> | null;
  content_hash: string | null;
  [key: string]: unknown; // ingredients_blocks/description_blocks/presentation_blocks/takeout_blocks/facts_blocks/upsell_blocks
}

// Fields are jsonb block arrays (028_menu_rich_text_columns.sql) — flattened
// to plain text via blocksToText, same as SOP content, rather than the old
// direct string values.
async function resolveMenuField(
  row: MenuItemRow,
  location: string,
  field: string,
): Promise<string> {
  const override = row.overrides?.[location]?.[field];
  const blocks = override ?? (row[`${field}_blocks`] as BnBlock[] | undefined) ?? [];
  return await blocksToText(blocks, (url) => resolveImageCaption(url), row.name);
}

interface MenuBucket {
  locations: string[];
  fields: Record<string, string>;
}

async function bucketMenuLocations(row: MenuItemRow, companyLocations: string[]): Promise<MenuBucket[]> {
  const eligible = row.locations?.length ? row.locations : companyLocations;
  const fieldsByLoc = new Map(
    await Promise.all(
      eligible.map(async (loc): Promise<[string, Record<string, string>]> => {
        const entries = await Promise.all(
          MENU_FIELDS.map(async (f): Promise<[string, string]> => [
            f,
            await resolveMenuField(row, loc, f),
          ]),
        );
        return [loc, Object.fromEntries(entries)];
      }),
    ),
  );
  const buckets = new Map<string, MenuBucket>();
  for (const loc of eligible) {
    const fields = fieldsByLoc.get(loc)!;
    const key = JSON.stringify(fields);
    const existing = buckets.get(key);
    if (existing) existing.locations.push(loc);
    else buckets.set(key, { locations: [loc], fields });
  }
  return [...buckets.values()];
}

function sameLocationSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const setB = new Set(b);
  return a.every((l) => setB.has(l));
}

// ── Request handling ─────────────────────────────────────────────────────────

interface RequestBody {
  sourceType?: 'sop' | 'menu_item';
  sourceId?: string;
  forceRegenerate?: boolean;
  /** The app's active company; optional for callers in a single company. */
  companyId?: string;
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

  const companyId = await requireAdmin(req, body.companyId);
  if (companyId instanceof Response) return companyId;

  const { sourceType, sourceId, forceRegenerate } = body;
  if (sourceType !== 'sop' && sourceType !== 'menu_item')
    return json({ error: "sourceType must be 'sop' or 'menu_item'" }, 400);
  if (!sourceId) return json({ error: 'sourceId is required' }, 400);

  const glossaryContext = await fetchGlossaryContext(companyId);
  const catalog = await fetchSopCatalog(companyId);
  const sopCatalogContext = catalogToText(catalog);
  const getSopContent = await makeGetSopContent(companyId);
  const proposeGlossaryTerm = makeProposeGlossaryTerm(companyId);

  try {
    if (sourceType === 'sop') {
      const { data: version, error } = await admin
        .from('sop_versions')
        .select('id, sop_id, content, content_hash, sops!inner(title, company_id)')
        .eq('id', sourceId)
        .eq('sops.company_id', companyId)
        .single();
      if (error || !version) return json({ error: 'SOP version not found' }, 404);

      if (!forceRegenerate) {
        const { data: existing } = await admin
          .from('sop_questions')
          .select('id, question, correct_answer, wrong_options, status')
          .eq('sop_version_id', sourceId)
          .in('status', ['draft', 'active'])
          .eq('sop_content_hash', version.content_hash);
        if (existing && existing.length > 0) return json({ questions: existing, cached: true });
      }

      const sopTitle = version.sops as { title: string } | { title: string }[] | null;
      const title = Array.isArray(sopTitle) ? sopTitle[0]?.title : sopTitle?.title;
      const text = await blocksToText(
        version.content as BnBlock[],
        (url) => resolveImageCaption(url),
        title,
      );
      if (!text.trim())
        return json({ error: 'This SOP has no content to generate questions from' }, 400);

      const generated = await generateQuestions({
        sourceText: text,
        sourceLabel: `SOP: ${title ?? 'Untitled'}`,
        glossaryContext,
        sopCatalogContext,
        getSopContent,
        proposeGlossaryTerm,
        // No CM: sop_questions can't store a format (see allowedFormats).
        allowedFormats: ['CS', 'CI', 'OA', 'SM'],
      });

      const rows = generated.map((q) => ({
        sop_version_id: sourceId,
        question: q.question,
        correct_answer: q.correctAnswer,
        wrong_options: q.format === 'OA' ? [] : q.wrongOptions,
        status: 'draft',
        sop_content_hash: version.content_hash,
        source_snippet: q.sourceSnippet,
      }));
      const { data: inserted, error: insertError } = await admin
        .from('sop_questions')
        .insert(rows)
        .select();
      if (insertError) return json({ error: insertError.message }, 500);
      return json({ questions: inserted, cached: false });
    }

    // sourceType === "menu_item"
    const { data: item, error } = await admin
      .from('menu_items')
      .select('*')
      .eq('id', sourceId)
      .eq('company_id', companyId)
      .single();
    if (error || !item) return json({ error: 'Menu item not found' }, 404);

    const { data: locationRows } = await admin
      .from('locations')
      .select('code')
      .eq('company_id', companyId)
      .eq('is_active', true);
    const buckets = await bucketMenuLocations(
      item as MenuItemRow,
      (locationRows ?? []).map((l) => l.code as string),
    );
    const allInserted: unknown[] = [];

    for (const bucket of buckets) {
      if (!forceRegenerate) {
        const { data: existing } = await admin
          .from('menu_item_questions')
          .select('id, question, correct_answer, wrong_options, status, locations')
          .eq('menu_item_id', sourceId)
          .in('status', ['draft', 'active'])
          .eq('menu_item_content_hash', (item as MenuItemRow).content_hash);
        const covered = (existing ?? []).some((q) =>
          sameLocationSet(q.locations as string[], bucket.locations),
        );
        if (covered) continue;
      }

      const fieldLines = Object.entries(bucket.fields)
        .filter(([, v]) => v.trim())
        .map(([k, v]) => `${k}: ${v}`)
        .join('\n');
      if (!fieldLines.trim()) continue;

      const generated = await generateQuestions({
        sourceText: fieldLines,
        sourceLabel: `Menu item: ${(item as MenuItemRow).name} (locations: ${bucket.locations.join(', ')})`,
        glossaryContext,
        sopCatalogContext,
        getSopContent,
        proposeGlossaryTerm,
        targetCount: 4,
      });

      const rows = generated.map((q) => ({
        menu_item_id: sourceId,
        question: q.question,
        format: q.format,
        correct_answer: q.correctAnswer,
        wrong_options: q.format === 'OA' ? [] : q.wrongOptions,
        locations: bucket.locations,
        status: 'draft',
        menu_item_content_hash: (item as MenuItemRow).content_hash,
        source_snippet: q.sourceSnippet,
      }));
      const { data: inserted, error: insertError } = await admin
        .from('menu_item_questions')
        .insert(rows)
        .select();
      if (insertError) return json({ error: insertError.message }, 500);
      allInserted.push(...(inserted ?? []));
    }

    return json({ questions: allInserted, cached: false });
  } catch (e) {
    return json({ error: `Generation failed: ${(e as Error).message}` }, 502);
  }
});

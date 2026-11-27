// Grounded staff-facing chat: answers questions using only the menu items,
// SOPs, and quiz content the caller's location+position may see. Scoping is
// re-derived server-side from user_location_assignments (never trusted from
// the request body for non-admins) since none of the content tables enforce
// location/position via RLS — see the plan doc for the full rationale.
import { createClient } from 'npm:@supabase/supabase-js@2';
import Anthropic from 'npm:@anthropic-ai/sdk';
import { captionImage } from '../_shared/captionImage.ts';
import { blocksToText, type BnBlock } from '../_shared/blocksToText.ts';
import { AccessError, resolveCaller } from '../_shared/access.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_PUBLISHABLE_KEY = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS')!).default;
const SUPABASE_SECRET_KEY = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')!).default;
const ANTHROPIC_API_KEY = Deno.env.get('ANTHROPIC_API_KEY')!;

const anthropic = new Anthropic({ apiKey: ANTHROPIC_API_KEY });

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

// ── Request shape ────────────────────────────────────────────────────────────

interface ChatHistoryTurn {
  role: 'user' | 'assistant';
  text: string;
}

interface ChatRequestBody {
  question: string;
  location: string;
  position: string;
  /** The app's active company; optional for callers in a single company. */
  companyId?: string;
  history?: ChatHistoryTurn[];
}

const MAX_HISTORY_TURNS = 20;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS_HEADERS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  let body: ChatRequestBody;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Invalid JSON body' }, 400);
  }

  const question = body.question?.trim();
  if (!question) return json({ error: 'question is required' }, 400);

  // Service-role client for the actual scoped reads — it bypasses RLS, so
  // this function is the real enforcement point for company, location and
  // position scoping.
  const admin = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY);

  let caller;
  try {
    caller = await resolveCaller(req, admin, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, body.companyId);
  } catch (e) {
    if (e instanceof AccessError) return json({ error: e.message }, e.status);
    throw e;
  }
  const { companyId, isAdmin } = caller;
  const location = body.location;
  const position = body.position;

  // The location must be one of the caller's company's — it's also
  // interpolated into PostgREST filter strings below, so it has to be an
  // exact known code, never free text.
  const { data: knownLocation } = await admin
    .from('locations')
    .select('code')
    .eq('company_id', companyId)
    .eq('code', location)
    .maybeSingle();
  if (!knownLocation) return json({ error: 'Invalid location' }, 400);

  // Images actually surfaced to the model this turn (via fetched SOP
  // content), collected so they can be returned to the client alongside the
  // answer. Deduped by URL; captions resolved via the image_captions cache
  // table, falling back to a fresh vision call on first sight.
  const collectedImages = new Map<string, string>();
  const captionMemo = new Map<string, string>();
  async function resolveImage(
    url: string,
    context: { sopTitle?: string; heading?: string },
  ): Promise<string> {
    if (captionMemo.has(url)) {
      const cached = captionMemo.get(url)!;
      collectedImages.set(url, cached);
      return cached;
    }
    const { data: existing } = await admin
      .from('image_captions')
      .select('caption')
      .eq('image_url', url)
      .maybeSingle();
    if (existing?.caption) {
      captionMemo.set(url, existing.caption);
      collectedImages.set(url, existing.caption);
      return existing.caption;
    }
    let caption: string;
    try {
      caption = await captionImage(url, context);
    } catch {
      caption = '(no description available)';
    }
    captionMemo.set(url, caption);
    collectedImages.set(url, caption);
    await admin.from('image_captions').upsert({ image_url: url, caption });
    return caption;
  }

  if (!isAdmin) {
    const { data: assignments, error: assignError } = await admin
      .from('user_location_assignments')
      .select('location, position')
      .eq('user_id', caller.userId)
      .eq('company_id', companyId);
    if (assignError) return json({ error: assignError.message }, 500);

    const allowed = (assignments ?? []).some(
      (a) => a.location === location && a.position === position,
    );
    if (!allowed) {
      return json({ error: 'You are not assigned to that location/position' }, 403);
    }
  }
  // Admins: location/position from the request are trusted as-is, including
  // position === 'all' (no position filter — see plan doc).

  const isAllPositions = position === 'all';

  // ── Menu ────────────────────────────────────────────────────────────────
  // Pushed down to the DB rather than fetched org-wide and filtered in JS —
  // at scale (hundreds of locations) that meant every chat turn pulling
  // every location's menu. `location` is enum-validated above, so it's safe
  // to interpolate into the filter string; `.or()` has no bound-parameter
  // form for Postgres array literals. locations = {} means "global item".
  const { data: menuRows, error: menuError } = await admin
    .from('menu_items')
    .select(
      'id, name, category, sub_category, locations, ingredients_blocks, description_blocks, presentation_blocks, takeout_blocks, facts_blocks, overrides, menu_item_photos(image_url, locations, sort_order)',
    )
    .eq('company_id', companyId)
    .or(`locations.eq.{},locations.cs.{${location}}`)
    .order('category')
    .order('name');
  if (menuError) return json({ error: menuError.message }, 500);

  interface MenuPhotoRow {
    image_url: string;
    locations: string[] | null;
    sort_order: number | null;
  }

  const menuFiltered = (menuRows ?? []).filter((row) => {
    const locs = (row.locations as string[] | null) ?? [];
    return locs.length === 0 || locs.includes(location);
  });

  // name → { id, photo } for this location, used after the model answers to
  // attach a reference link + photo to any menu item it actually drew on.
  const menuByName = new Map<string, { id: string; photoUrl: string | null }>();
  for (const row of menuFiltered) {
    const photos = ((row.menu_item_photos as MenuPhotoRow[] | null) ?? [])
      .filter((p) => {
        const locs = p.locations ?? [];
        return locs.length === 0 || locs.includes(location);
      })
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
    menuByName.set((row.name as string).trim().toLowerCase(), {
      id: row.id as string,
      photoUrl: photos[0]?.image_url ?? null,
    });
  }

  const menuSection = (
    await Promise.all(
      menuFiltered.map(async (row) => {
        const overrides =
          (row.overrides as Record<string, Partial<Record<string, BnBlock[]>>> | null)?.[
            location
          ] ?? {};
        const name = row.name as string;
        const field = async (key: string, base: BnBlock[] | null) => {
          const blocks = overrides[key] ?? base ?? [];
          return await blocksToText(blocks, resolveImage, name);
        };
        const [description, ingredients, presentation, takeout, facts] = await Promise.all([
          field('description', row.description_blocks as BnBlock[] | null),
          field('ingredients', row.ingredients_blocks as BnBlock[] | null),
          field('presentation', row.presentation_blocks as BnBlock[] | null),
          field('takeout', row.takeout_blocks as BnBlock[] | null),
          field('facts', row.facts_blocks as BnBlock[] | null),
        ]);
        const parts = [
          `### ${name}${row.category ? ` (${row.category as string}${row.sub_category ? ' / ' + (row.sub_category as string) : ''})` : ''}`,
          description && `Description: ${description}`,
          ingredients && `Ingredients: ${ingredients}`,
          presentation && `Presentation: ${presentation}`,
          takeout && `Takeout notes: ${takeout}`,
          facts && `Fun fact: ${facts}`,
        ].filter(Boolean);
        return parts.join('\n');
      }),
    )
  ).join('\n\n');

  // ── SOPs ────────────────────────────────────────────────────────────────
  // Only a compact catalog (title + category) goes into the base context —
  // full SOP text is fetched on demand via the get_sop_content tool below.
  // SOPs alone were ~75% of the context (measured: ~45k of ~61k tokens for a
  // real location), almost all of it irrelevant to any single question.
  let assignQuery = admin
    .from('sop_version_assignments')
    .select(
      'sop_id, sop_version_id, position, sops!inner(title, company_id, sop_categories(name)), sop_versions(headers)',
    )
    .eq('sops.company_id', companyId)
    .eq('location', location);
  if (!isAllPositions) assignQuery = assignQuery.in('position', [position, 'all']);
  const { data: assignRows, error: assignErr } = await assignQuery;
  if (assignErr) return json({ error: assignErr.message }, 500);

  interface SopRel {
    title: string;
    sop_categories: { name: string } | { name: string }[] | null;
  }
  interface SopVersionRel {
    headers: string[] | null;
  }
  function unwrap<T>(v: T | T[] | null): T | null {
    return Array.isArray(v) ? (v[0] ?? null) : v;
  }

  // Exact-position assignment wins over the 'all' wildcard, per sop_id.
  const bySopId = new Map<
    string,
    {
      sopId: string;
      versionId: string;
      title: string;
      category: string;
      headers: string[];
      exact: boolean;
    }[]
  >();
  for (const row of assignRows ?? []) {
    const sopId = row.sop_id as string;
    const sopRel = unwrap(row.sops as SopRel | SopRel[] | null);
    const versionRel = unwrap(row.sop_versions as SopVersionRel | SopVersionRel[] | null);
    const title = sopRel?.title ?? '';
    const category = unwrap(sopRel?.sop_categories ?? null)?.name ?? 'Uncategorized';
    const headers = versionRel?.headers ?? [];
    const list = bySopId.get(sopId) ?? [];
    list.push({
      sopId,
      versionId: row.sop_version_id as string,
      title,
      category,
      headers,
      exact: row.position === position,
    });
    bySopId.set(sopId, list);
  }
  const resolvedSops: {
    sopId: string;
    versionId: string;
    title: string;
    category: string;
    headers: string[];
  }[] = [];
  for (const list of bySopId.values()) {
    const exact = list.filter((r) => r.exact);
    const chosen = exact.length > 0 ? exact : list;
    for (const r of chosen)
      resolvedSops.push({
        sopId: r.sopId,
        versionId: r.versionId,
        title: r.title,
        category: r.category,
        headers: r.headers,
      });
  }

  const sopTitleToInfo = new Map<string, { sopId: string; versionId: string; title: string }>();
  // Headers (H1/H2/H3 text, no level distinction needed) ride along per title
  // so the model can match a question to a SOP even when the title alone
  // gives no hint — e.g. "how to reprint a transaction" living inside a SOP
  // titled "Square SOP" with a "Reprinting a Transaction" heading.
  const catalogByCategory = new Map<string, string[]>();
  for (const sop of resolvedSops) {
    if (!sop.title.trim()) continue;
    sopTitleToInfo.set(sop.title.trim().toLowerCase(), {
      sopId: sop.sopId,
      versionId: sop.versionId,
      title: sop.title,
    });
    const entry =
      sop.headers.length > 0 ? `${sop.title} (sections: ${sop.headers.join('; ')})` : sop.title;
    const list = catalogByCategory.get(sop.category) ?? [];
    list.push(entry);
    catalogByCategory.set(sop.category, list);
  }
  const sopCatalog = [...catalogByCategory.entries()]
    .map(([category, titles]) => `${category}: ${titles.join(', ')}`)
    .join('\n');
  // Defense in depth: the tool must only ever be able to fetch a version ID
  // that came out of the location/position-scoped query above. Re-derived
  // from sopTitleToInfo's own values rather than trusted implicitly, so this
  // invariant holds even if the code above it is refactored later.
  const allowedSopVersionIds = new Set([...sopTitleToInfo.values()].map((v) => v.versionId));

  // SOPs actually fetched this turn (for the response's `references` field),
  // deduped by sopId.
  const fetchedSops = new Map<string, { sopId: string; title: string }>();

  // Fetches + flattens one SOP's full content on demand, cached per request
  // so a repeated/parallel tool call for the same SOP doesn't refetch.
  const sopContentCache = new Map<string, string>();
  async function fetchSopContent(requestedTitle: string): Promise<string> {
    const normalized = requestedTitle.trim().toLowerCase();
    let info = sopTitleToInfo.get(normalized);
    if (!info) {
      for (const [key, v] of sopTitleToInfo.entries()) {
        if (key.includes(normalized) || normalized.includes(key)) {
          info = v;
          break;
        }
      }
    }
    if (!info || !allowedSopVersionIds.has(info.versionId)) {
      return `No SOP found matching "${requestedTitle}" for this location/position. Check the catalog for the exact title.`;
    }
    fetchedSops.set(info.sopId, { sopId: info.sopId, title: info.title });
    if (sopContentCache.has(info.versionId)) return sopContentCache.get(info.versionId)!;
    const { data, error } = await admin
      .from('sop_versions')
      .select('content')
      .eq('id', info.versionId)
      .single();
    if (error || !data) return `Error fetching SOP content: ${error?.message ?? 'not found'}`;
    const text =
      (await blocksToText((data.content as BnBlock[] | null) ?? [], resolveImage, info.title)) ||
      '(This SOP has no content yet.)';
    sopContentCache.set(info.versionId, text);
    return text;
  }

  // ── Quiz reference ─────────────────────────────────────────────────────
  // quiz_questions was renamed to quiz_questions_legacy by 013_quiz_foundation.sql,
  // which replaced it with two source-specific tables. menu_item_questions has
  // no positions column (applies to all positions); general_questions has both.
  // Same location push-down as the menu query above; position stays a JS
  // filter below since it's not enum-validated (admins send it trusted-as-is).
  const { data: menuQuizRows, error: menuQuizErr } = await admin
    .from('menu_item_questions')
    .select('question, correct_answer, locations, menu_items!inner(company_id)')
    .eq('menu_items.company_id', companyId)
    .eq('status', 'active')
    .or(`locations.eq.{},locations.cs.{${location}}`);
  if (menuQuizErr) return json({ error: menuQuizErr.message }, 500);

  // general_questions has no company_id; it's empty and Phase 2 deletes it.
  const { data: generalQuizRows, error: generalQuizErr } = await admin
    .from('general_questions')
    .select('question, correct_answer, locations, positions')
    .eq('status', 'active')
    .or(`locations.eq.{},locations.cs.{${location}}`);
  if (generalQuizErr) return json({ error: generalQuizErr.message }, 500);

  const quizSection = [
    ...(menuQuizRows ?? []).filter((row) => {
      const locs = (row.locations as string[] | null) ?? [];
      return locs.length === 0 || locs.includes(location);
    }),
    ...(generalQuizRows ?? []).filter((row) => {
      const locs = (row.locations as string[] | null) ?? [];
      const locOk = locs.length === 0 || locs.includes(location);
      if (!locOk) return false;
      if (isAllPositions) return true;
      const positions = (row.positions as string[] | null) ?? [];
      return positions.length === 0 || positions.includes(position);
    }),
  ]
    .map((row) => `Q: ${row.question as string}\nA: ${row.correct_answer as string}`)
    .join('\n\n');

  const contextBlock = [
    menuSection && `## Menu\n\n${menuSection}`,
    sopCatalog &&
      `## SOP catalog (titles only — call get_sop_content with the exact title to read one)\n\n${sopCatalog}`,
    quizSection && `## Quiz reference\n\n${quizSection}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const SYSTEM_PROMPT = `You are a quick-reference assistant for restaurant staff, answering questions during a shift. Staff are reading this on a phone, mid-task — every rule below exists to make the answer fast to read and safe to act on.

GROUNDING
- Answer ONLY from three sources: the context block below, SOP text you fetch with get_sop_content, and this conversation. Never use outside knowledge, general food/hospitality knowledge, or common sense to fill a gap — if it's not in one of those three sources, it doesn't exist for you.
- Never guess, estimate, or infer a fact that isn't stated. A confident-sounding wrong answer is worse than an honest "I don't know" — someone may act on it immediately (allergies, safety, guest-facing promises).
- If, after checking the context, the relevant SOP, and the conversation, the answer truly isn't available, say so plainly: "I don't have that in the menu, SOPs, or quiz material for your location — check with a manager." Don't hedge it as "I'm not sure" when the real situation is "this isn't in the material at all" — those are different and the reader needs to know which.

USING get_sop_content
- The SOP section in the context block is a CATALOG of titles grouped by category — not the SOP text. Call get_sop_content with the exact title whenever a question needs procedure or policy detail beyond what the title alone tells you.
- Be deliberate about which SOP(s) you fetch. Match the question to the most likely one or two titles by category and wording before calling — don't fetch several speculatively "just in case," and don't skip fetching when the title alone is genuinely not enough to answer accurately.
- Don't call it for anything the menu section or quiz reference already answers on its own.
- Never narrate the lookup to the user ("let me check...", "I'll look that up") — just call the tool and answer with the result.

REFERENCES & IMAGES — handled automatically, not by you
- Fetched SOP text may contain "[Image: ...]" markers — these are AI-written descriptions standing in for real photos in that SOP. Use the description as factual context, same as any other sentence. Never tell the user you can't see or provide images — the app automatically attaches the real photo to your answer and links to the source SOP/menu item, so just answer normally and don't mention links or attachments yourself.

RESOLVING FOLLOW-UPS
- Short or ambiguous follow-ups ("which one", "what flavor", "it", "that one", "the last one") almost always refer to something you or the user just said. Resolve them from the conversation history first, and answer directly and confidently when the referent is clear.
- Don't open with "I don't have enough context" or "could you clarify" when the referent is actually obvious from the prior turn — that reads as confused even if you go on to give the right answer. Only ask for clarification when the reference genuinely can't be resolved from what's been said.

FORMATTING — this matters, read carefully
- Plain text only. This is a chat bubble with no markdown rendering: any \`**bold**\`, \`# heading\`, or \`\`\`code fence\`\`\` you write shows up to the reader as literal asterisks and hash marks, not formatting. Never use them.
- For lists, use a simple line per item starting with "-" (a plain hyphen renders fine as plain text). No numbered markdown, no nested bullets.
- Keep answers short — a few sentences or a short list, not a report. Lead with the answer itself, not a preamble.
- When possible, name which menu item, SOP, or quiz topic the answer came from, in plain words (e.g. "Per the Allergies SOP:" not "**Allergies SOP**").`;

  // Validate + cap history so a bad/oversized client payload can't blow up the
  // request; keep only the most recent turns for context-window/cost sanity.
  const rawHistory = Array.isArray(body.history) ? body.history : [];
  const history = rawHistory
    .filter(
      (t): t is ChatHistoryTurn =>
        !!t &&
        (t.role === 'user' || t.role === 'assistant') &&
        typeof t.text === 'string' &&
        t.text.trim().length > 0,
    )
    .slice(-MAX_HISTORY_TURNS);

  let messages: Anthropic.MessageParam[] = [
    ...history.map((turn) => ({ role: turn.role, content: turn.text })),
    { role: 'user' as const, content: question },
  ];

  const systemBlocks: Anthropic.TextBlockParam[] = [
    { type: 'text', text: SYSTEM_PROMPT },
    {
      type: 'text',
      text:
        contextBlock ||
        '(No menu, SOP, or quiz content is available for this location/position yet.)',
      cache_control: { type: 'ephemeral', ttl: '1h' },
    },
  ];

  const tools: Anthropic.Tool[] = [
    {
      name: 'get_sop_content',
      description:
        'Fetch the full text of one SOP by its exact title, as it appears in the SOP catalog. Call before answering any question that needs procedure/policy detail beyond the title.',
      input_schema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'The exact SOP title from the catalog.' },
        },
        required: ['title'],
      },
    },
  ];

  // Tool-use loop: Claude may call get_sop_content one or more times before
  // giving its final answer. Bounded so a misbehaving loop can't run away.
  const MAX_TOOL_ITERATIONS = 5;
  let answer = '';
  try {
    for (let i = 0; i < MAX_TOOL_ITERATIONS; i++) {
      const response = await anthropic.messages.create({
        model: 'claude-sonnet-5',
        max_tokens: 1024,
        system: systemBlocks,
        tools,
        messages,
      });

      if (response.stop_reason !== 'tool_use') {
        const textBlock = response.content.find((b) => b.type === 'text');
        answer = textBlock && 'text' in textBlock ? textBlock.text : '';
        break;
      }

      messages = [...messages, { role: 'assistant', content: response.content }];
      const toolResults: Anthropic.ToolResultBlockParam[] = [];
      for (const block of response.content) {
        if (block.type === 'tool_use' && block.name === 'get_sop_content') {
          const title = (block.input as { title?: string }).title ?? '';
          const content = await fetchSopContent(title);
          toolResults.push({ type: 'tool_result', tool_use_id: block.id, content });
        }
      }
      messages = [...messages, { role: 'user', content: toolResults }];
    }
  } catch (e) {
    return json({ error: `Claude API error: ${(e as Error).message}` }, 502);
  }

  if (!answer) {
    answer =
      "Sorry, I couldn't finish looking that up — please try rephrasing or check with a manager.";
  }

  // ── References & images ──────────────────────────────────────────────────
  // SOPs: every SOP actually fetched via get_sop_content this turn.
  // Menu items: matched by name against the final answer text — cheap and
  // good enough, since the model is instructed to name items it draws on.
  type Reference = { type: 'sop' | 'menu'; id: string; title: string };
  const references: Reference[] = [...fetchedSops.values()].map((s) => ({
    type: 'sop' as const,
    id: s.sopId,
    title: s.title,
  }));

  const lowerAnswer = answer.toLowerCase();
  const matchedMenuPhotos: { url: string; caption?: string }[] = [];
  for (const [name, info] of menuByName.entries()) {
    if (name.length < 3 || !lowerAnswer.includes(name)) continue;
    const originalRow = menuFiltered.find((r) => (r.name as string).trim().toLowerCase() === name);
    references.push({ type: 'menu', id: info.id, title: (originalRow?.name as string) ?? name });
    if (info.photoUrl) matchedMenuPhotos.push({ url: info.photoUrl });
  }

  const images = [
    ...[...collectedImages.entries()].map(([url, caption]) => ({ url, caption })),
    ...matchedMenuPhotos,
  ];

  return json({ answer, references, images });
});

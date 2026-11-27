// Admin-triggered: suggests guest-needs tags (vegetarian, contains nuts,
// spicy, …) for menu items from their free-text fields. Writes rows as
// status='suggested' only — an admin confirms each item on the Guest tags
// screen before any quiz question uses it, because these become allergy
// questions. Never overwrites a confirmed row.
//
// Vocabulary must match 032_menu_item_guest_tags.sql and
// src/features/quiz/guestQuestions.ts.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { AccessError, resolveCaller } from '../_shared/access.ts';
import Anthropic from 'npm:@anthropic-ai/sdk';
import { blocksToText, type BnBlock } from '../_shared/blocksToText.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_PUBLISHABLE_KEY = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS')!).default;
const SUPABASE_SECRET_KEY = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')!).default;

const admin = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY);
const anthropic = new Anthropic({ apiKey: Deno.env.get('ANTHROPIC_API_KEY')! });

// Same model the chat function uses — accuracy matters more than cost for a
// one-off tagging pass, and every result is human-reviewed anyway.
const MODEL = 'claude-sonnet-5';
const MAX_ITEMS_PER_CALL = 20;

const GUEST_TAGS = [
  'vegetarian',
  'vegan',
  'contains:gluten',
  'contains:dairy',
  'contains:egg',
  'contains:nuts',
  'contains:pork',
  'contains:fish',
  'spicy',
  'light',
  'hearty',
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

// Company admins only. Returns the company the items must belong to, or an error response.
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

const SYSTEM_PROMPT = `You tag restaurant menu items with guest-needs facts, for a staff training quiz. A manager reviews every tag before it's used, but a wrong allergen tag could still mislead a server, so be careful and conservative.

TAGS (use only these exact strings)
- vegetarian — no meat, poultry, fish or seafood, and no meat-based stock/fat (lard, salo, bacon bits, meat broth).
- vegan — vegetarian AND no dairy, egg, honey or other animal products.
- contains:gluten — wheat, rye, barley, spelt, regular flour, bread, dough, pasta, breadcrumbs, beer batter, or anything made from them (varenyky dough, pastry, etc).
- contains:dairy — milk, butter, cream, sour cream, cheese, tvorog, kefir, yogurt, ghee.
- contains:egg — eggs in any form, including egg dough, egg wash or mayonnaise.
- contains:nuts — tree nuts or peanuts, nut flours, marzipan, nut pastes.
- contains:pork — pork, salo, bacon, ham, pork sausage, lard.
- contains:fish — fish or seafood, including herring, roe, anchovy.
- spicy — clearly spicy/hot as served (chili, horseradish-forward, "spicy" in the description).
- light — a small, light option (salads, small plates, light soups).
- hearty — a filling, substantial plate.

RULES
- Base each tag on what the text says or on what the named dish unmistakably contains by definition (e.g. borsch with meat broth, varenyky dough has flour). Don't guess beyond that.
- For "contains:*" tags, if ANY location variant mentions the ingredient, tag it. For vegetarian/vegan, every variant must qualify.
- If you're unsure whether something contains an allergen, tag it as containing it (safer for an allergic guest) — the manager can remove it.
- light and hearty are mutually exclusive; most items get neither.

Call submit_tags exactly once with every item you were given.`;

interface MenuRow {
  id: string;
  name: string;
  category: string | null;
  sub_category: string | null;
  ingredients_blocks: BnBlock[] | null;
  description_blocks: BnBlock[] | null;
  facts_blocks: BnBlock[] | null;
  overrides: Record<string, { ingredients?: BnBlock[]; description?: BnBlock[] }> | null;
  content_hash: string | null;
}

const noImages = async () => '';

async function describeItem(row: MenuRow): Promise<string> {
  const lines = [
    `id: ${row.id}`,
    `name: ${row.name}`,
    `category: ${row.category ?? ''}${row.sub_category ? ` / ${row.sub_category}` : ''}`,
    `ingredients: ${await blocksToText(row.ingredients_blocks ?? [], noImages)}`,
    `description: ${await blocksToText(row.description_blocks ?? [], noImages)}`,
    `facts: ${await blocksToText(row.facts_blocks ?? [], noImages)}`,
  ];
  for (const [loc, o] of Object.entries(row.overrides ?? {})) {
    if (o.ingredients)
      lines.push(`ingredients at ${loc}: ${await blocksToText(o.ingredients, noImages)}`);
    if (o.description)
      lines.push(`description at ${loc}: ${await blocksToText(o.description, noImages)}`);
  }
  return lines.join('\n');
}

async function suggestForBatch(rows: MenuRow[]): Promise<Map<string, string[]>> {
  const itemsText = (await Promise.all(rows.map(describeItem))).join('\n\n---\n\n');
  const response = await anthropic.messages.create({
    model: MODEL,
    max_tokens: 4096,
    system: SYSTEM_PROMPT,
    tool_choice: { type: 'tool', name: 'submit_tags' },
    tools: [
      {
        name: 'submit_tags',
        description: 'Submit tags for every menu item given.',
        input_schema: {
          type: 'object',
          properties: {
            items: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  tags: { type: 'array', items: { type: 'string', enum: [...GUEST_TAGS] } },
                },
                required: ['id', 'tags'],
              },
            },
          },
          required: ['items'],
        },
      },
    ],
    messages: [{ role: 'user', content: `Tag these menu items:\n\n${itemsText}` }],
  });
  const block = response.content.find(
    (b): b is Anthropic.ToolUseBlock => b.type === 'tool_use' && b.name === 'submit_tags',
  );
  const out = new Map<string, string[]>();
  const items =
    (block?.input as { items?: { id?: string; tags?: unknown }[] } | undefined)?.items ?? [];
  const allowed = new Set<string>(GUEST_TAGS);
  for (const it of items) {
    if (!it.id || !Array.isArray(it.tags)) continue;
    const tags = [
      ...new Set(it.tags.filter((t): t is string => typeof t === 'string' && allowed.has(t))),
    ];
    // Defensive: vegan always implies vegetarian, and light/hearty can't both hold.
    if (tags.includes('vegan') && !tags.includes('vegetarian')) tags.push('vegetarian');
    if (tags.includes('light') && tags.includes('hearty')) tags.splice(tags.indexOf('light'), 1);
    out.set(it.id, tags);
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS_HEADERS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  let ids: string[];
  let requestedCompanyId: string | undefined;
  try {
    const body = (await req.json()) as { menuItemIds?: unknown; companyId?: unknown };
    ids = Array.isArray(body.menuItemIds)
      ? body.menuItemIds.filter((x): x is string => typeof x === 'string')
      : [];
    if (typeof body.companyId === 'string') requestedCompanyId = body.companyId;
  } catch {
    return json({ error: 'Invalid JSON body' }, 400);
  }

  const companyId = await requireAdmin(req, requestedCompanyId);
  if (companyId instanceof Response) return companyId;
  if (ids.length === 0) return json({ error: 'menuItemIds is required' }, 400);
  if (ids.length > MAX_ITEMS_PER_CALL) {
    return json({ error: `At most ${MAX_ITEMS_PER_CALL} items per call` }, 400);
  }

  const { data: confirmed, error: cErr } = await admin
    .from('menu_item_guest_tags')
    .select('menu_item_id')
    .in('menu_item_id', ids)
    .eq('status', 'confirmed');
  if (cErr) return json({ error: cErr.message }, 500);
  const skip = new Set((confirmed ?? []).map((r) => r.menu_item_id as string));
  const todo = ids.filter((id) => !skip.has(id));
  if (todo.length === 0) return json({ suggested: 0 });

  const { data: rows, error } = await admin
    .from('menu_items')
    .select(
      'id, name, category, sub_category, ingredients_blocks, description_blocks, facts_blocks, overrides, content_hash',
    )
    .eq('company_id', companyId)
    .in('id', todo);
  if (error) return json({ error: error.message }, 500);

  let suggestions: Map<string, string[]>;
  try {
    suggestions = await suggestForBatch((rows ?? []) as MenuRow[]);
  } catch (e) {
    return json({ error: `Tagging failed: ${(e as Error).message}` }, 502);
  }

  const now = new Date().toISOString();
  const upserts = ((rows ?? []) as MenuRow[])
    .filter((r) => suggestions.has(r.id))
    .map((r) => ({
      menu_item_id: r.id,
      tags: suggestions.get(r.id),
      suggested_tags: suggestions.get(r.id),
      status: 'suggested',
      confirmed_by: null,
      confirmed_at: null,
      menu_item_content_hash: r.content_hash,
      updated_at: now,
    }));
  if (upserts.length > 0) {
    const { error: upErr } = await admin.from('menu_item_guest_tags').upsert(upserts);
    if (upErr) return json({ error: upErr.message }, 500);
  }
  return json({ suggested: upserts.length });
});

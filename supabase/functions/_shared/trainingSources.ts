// Loads a training source — a menu item or a SOP version — as the plain text
// the content engine reads, plus a hash so the same content is never
// processed twice (generation_jobs is unique per source + hash). The hash
// also covers the rules (RULES_VERSION) and the company's content
// guidelines, so changing either makes every source due for regeneration.
//
// Long SOPs are also split into section chunks (at heading blocks) so each
// part gets the extractor's full attention.
//
// Menu items resolve their per-location overrides and group locations whose
// resolved fields are identical, so the model sees one labelled section per
// distinct variant and can scope a fact to the locations it's true at.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { blocksToText, type BnBlock } from './blocksToText.ts';
import { RULES_VERSION, SECTION_CHUNK_CHARS } from './questionRules.ts';

export type SourceType = 'menu_item' | 'sop';

export interface TrainingSource {
  type: SourceType;
  id: string;
  companyId: string;
  label: string;
  text: string;
  /** The text split for extraction: one entry for short sources, section chunks for long SOPs. */
  chunks: string[];
  hash: string;
  /** Hash of the text alone — what edit-triggered refreshes compare. */
  contentHash: string;
  /** Hash of the rules + company guidelines the source was (or will be) generated under. */
  rulesKey: string;
  /** The company's content guidelines, passed to every generation step. */
  guidelines: string | null;
  /** Locations the source applies to (empty = all of the company's). */
  locations: string[];
  /** Positions the source applies to (empty = all). */
  positions: string[];
  /** Front-of-house only for now — kitchen-only SOPs are skipped. */
  skip?: string;
}

const MENU_FIELDS = [
  'ingredients',
  'description',
  'presentation',
  'takeout',
  'facts',
  'upsell',
] as const;
const FIELD_LABELS: Record<(typeof MENU_FIELDS)[number], string> = {
  ingredients: 'Ingredients',
  description: 'Description',
  presentation: 'Presentation (how it is served)',
  takeout: 'Takeout',
  facts: 'Facts',
  upsell: 'Upsell / pairing',
};

// Recipes and cooking procedures need a different workflow; training is
// front-of-house for now. A SOP assigned only to these positions is skipped.
export const KITCHEN_POSITIONS = new Set([
  'baker',
  'bread',
  'cold',
  'cook',
  'dishwasher',
  'hot',
  'hot_station_cook',
  'line_cook',
]);

/** A menu item with less written about it than this has nothing to teach beyond its name. */
const MIN_MENU_CONTENT_CHARS = 60;

/** Menu categories that aren't training material. */
export const EXCLUDED_MENU_CATEGORIES = new Set(['Merch']);

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

interface CompanyRules {
  rulesKey: string;
  guidelines: string | null;
}

// Read fresh every time (no module cache): edge function instances stay warm
// between requests, and a stale copy would miss a guidelines edit.
export async function loadCompanyRules(
  admin: SupabaseClient,
  companyId: string,
): Promise<CompanyRules> {
  const { data } = await admin.from('companies').select('settings').eq('id', companyId).single();
  const guidelines =
    ((data?.settings as { content_guidelines?: string } | null)?.content_guidelines ?? '').trim() ||
    null;
  return { guidelines, rulesKey: await sha256(`${RULES_VERSION}\n${guidelines ?? ''}`) };
}

/** Groups sections into chunks of about SECTION_CHUNK_CHARS, never splitting a section. */
function chunkSections(sections: string[]): string[] {
  const chunks: string[] = [];
  let current = '';
  for (const section of sections) {
    if (current && current.length + section.length > SECTION_CHUNK_CHARS) {
      chunks.push(current);
      current = '';
    }
    current = current ? `${current}\n\n${section}` : section;
  }
  if (current) chunks.push(current);
  return chunks;
}

// Captions aren't needed to train on — keep images as a marker only, so a
// caption refresh never changes the hash.
const noImages = () => Promise.resolve('(image)');

interface MenuRow {
  id: string;
  company_id: string;
  name: string;
  category: string | null;
  sub_category: string | null;
  locations: string[] | null;
  overrides: Record<string, Record<string, BnBlock[]>> | null;
  [key: string]: unknown;
}

export async function loadMenuSource(
  admin: SupabaseClient,
  id: string,
): Promise<TrainingSource | null> {
  const { data: row } = await admin
    .from('menu_items')
    .select(
      'id, company_id, name, category, sub_category, locations, overrides, ingredients_blocks, description_blocks, presentation_blocks, takeout_blocks, facts_blocks, upsell_blocks',
    )
    .eq('id', id)
    .is('deleted_at', null) // a trashed dish (046) counts as gone
    .maybeSingle();
  if (!row) return null;
  const item = row as MenuRow;

  const { data: locationRows } = await admin
    .from('locations')
    .select('code')
    .eq('company_id', item.company_id)
    .eq('is_active', true)
    .order('sort_order');
  const companyCodes = (locationRows ?? []).map((l) => l.code as string);
  const eligible = item.locations?.length ? item.locations : companyCodes;

  // Group locations by identical resolved content.
  const variants = new Map<string, { locations: string[]; text: string }>();
  for (const loc of eligible) {
    const lines: string[] = [];
    for (const field of MENU_FIELDS) {
      const blocks =
        item.overrides?.[loc]?.[field] ?? (item[`${field}_blocks`] as BnBlock[] | undefined) ?? [];
      const text = (await blocksToText(blocks, noImages, item.name)).trim();
      if (text) lines.push(`${FIELD_LABELS[field]}: ${text}`);
    }
    const text = lines.join('\n');
    const existing = variants.get(text);
    if (existing) existing.locations.push(loc);
    else variants.set(text, { locations: [loc], text });
  }

  const header = [
    `Menu item: ${item.name}`,
    `Category: ${[item.category, item.sub_category].filter(Boolean).join(' › ')}`,
  ].join('\n');
  const groups = [...variants.values()];
  const body =
    groups.length === 1
      ? groups[0]!.text
      : groups.map((g) => `[At locations ${g.locations.join(', ')}]\n${g.text}`).join('\n\n');

  const text = `${header}\n\n${body}`.trim();
  const rules = await loadCompanyRules(admin, item.company_id);
  return {
    type: 'menu_item',
    id: item.id,
    companyId: item.company_id,
    label: item.name,
    text,
    chunks: [text],
    hash: await sha256(`${text}\n${rules.rulesKey}`),
    contentHash: await sha256(text),
    rulesKey: rules.rulesKey,
    guidelines: rules.guidelines,
    locations: item.locations ?? [],
    positions: [],
    skip: EXCLUDED_MENU_CATEGORIES.has(item.category ?? '')
      ? `category ${item.category} is excluded`
      : body.length < MIN_MENU_CONTENT_CHARS
        ? 'not enough content to train on — add a description or facts'
        : undefined,
  };
}

export async function loadSopSource(
  admin: SupabaseClient,
  versionId: string,
): Promise<TrainingSource | null> {
  const { data: version } = await admin
    .from('sop_versions')
    .select('id, name, content, sops!inner(title, company_id, sop_categories(name))')
    .eq('id', versionId)
    .maybeSingle();
  if (!version) return null;
  const sop = version.sops as unknown as {
    title: string;
    company_id: string;
    sop_categories: { name: string } | null;
  };

  const { data: assignments } = await admin
    .from('sop_version_assignments')
    .select('location, position')
    .eq('sop_version_id', versionId);
  const rows = (assignments ?? []) as { location: string; position: string }[];
  const positions = rows.some((a) => a.position === 'all')
    ? []
    : [...new Set(rows.map((a) => a.position))];
  const locations = [...new Set(rows.map((a) => a.location))];

  const label =
    version.name && version.name !== 'All locations' ? `${sop.title} (${version.name})` : sop.title;
  // Top-level blocks grouped into sections, a new one at each heading.
  const blocks = (version.content as BnBlock[] | null) ?? [];
  const sectionBlocks: BnBlock[][] = [];
  for (const block of blocks) {
    if (block.type === 'heading' || sectionBlocks.length === 0) sectionBlocks.push([]);
    sectionBlocks[sectionBlocks.length - 1]!.push(block);
  }
  const sections = (
    await Promise.all(sectionBlocks.map((b) => blocksToText(b, noImages, sop.title)))
  )
    .map((t) => t.trim())
    .filter(Boolean);
  const content = sections.join('\n\n');
  const header = `SOP: ${sop.title}\nCategory: ${sop.sop_categories?.name ?? 'Uncategorized'}`;
  const text = `${header}\n\n${content}`.trim();
  const sectionChunks = chunkSections(sections);
  const chunks =
    sectionChunks.length <= 1
      ? [text]
      : sectionChunks.map((c, i) => `${header}\n(Part ${i + 1} of ${sectionChunks.length})\n\n${c}`);

  const rules = await loadCompanyRules(admin, sop.company_id);

  let skip: string | undefined;
  if (rows.length === 0) skip = 'not assigned to any location';
  else if (positions.length > 0 && positions.every((p) => KITCHEN_POSITIONS.has(p)))
    skip = 'kitchen-only';
  else if (!content) skip = 'empty';

  return {
    type: 'sop',
    id: versionId,
    companyId: sop.company_id,
    label,
    text,
    chunks,
    hash: await sha256(`${text}\n${rules.rulesKey}`),
    contentHash: await sha256(text),
    rulesKey: rules.rulesKey,
    guidelines: rules.guidelines,
    locations,
    positions: positions.filter((p) => !KITCHEN_POSITIONS.has(p)),
    skip,
  };
}

export function loadSource(admin: SupabaseClient, type: SourceType, id: string) {
  return type === 'menu_item' ? loadMenuSource(admin, id) : loadSopSource(admin, id);
}

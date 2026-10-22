/**
 * backfill-menu-rich-text.mjs
 *
 * Phase 7 (menu rich text): 028_menu_rich_text_columns.sql added
 * `{field}_blocks` (jsonb, default '[]') and `{field}_text` (text, default
 * '') columns for all 6 menu_items fields, additive-only. This script
 * derives those new columns from the still-live plain-text columns —
 * re-parsing the `*bold*`/`_italic_` markdown-lite markers that
 * MenuItemDetailScreen.tsx's old FormattedText hack rendered specially, so
 * existing formatting survives instead of showing literal asterisks after
 * migration 029 cuts over.
 *
 * Idempotent by construction: every run derives `_blocks`/`_text` fresh
 * from the untouched plain columns (never from `_blocks` itself), so
 * re-running always produces the same result — safe to run again.
 *
 * Prerequisites:
 *   - supabase/migrations/028_menu_rich_text_columns.sql applied
 *   - .env must include SUPABASE_URL, SUPABASE_SECRET_KEY
 *
 * Run:
 *   node scripts/backfill-menu-rich-text.mjs
 *
 * Dry run (no writes, just prints a summary):
 *   DRY_RUN=1 node scripts/backfill-menu-rich-text.mjs
 */

import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

function loadEnv() {
  try {
    const content = readFileSync(resolve(ROOT, '.env'), 'utf-8');
    for (const line of content.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      if (!process.env[key]) process.env[key] = val;
    }
  } catch { /* rely on real env vars */ }
}
loadEnv();

const DRY_RUN = process.env.DRY_RUN === '1';
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY;

if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
  console.error('SUPABASE_URL or SUPABASE_SECRET_KEY not set');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY);

const MENU_FIELDS = ['ingredients', 'description', 'presentation', 'takeout', 'facts', 'upsell'];

// Mirrors src/components/editor/BlockEditor.tsx's newId() — reimplemented
// here since this plain-JS script can't import the TS module directly.
let idCounter = 0;
function newId() {
  idCounter++;
  return `b-${Date.now()}-${idCounter}-${Math.random().toString(36).slice(2, 7)}`;
}

// Mirrors BlockEditor.tsx's parseMdInner (*bold*/_italic_ markdown-lite).
function parseMdInner(text, base) {
  const out = [];
  let j = 0;
  let cur = '';
  while (j < text.length) {
    const ch = text[j];
    if (ch === '*') {
      const end = text.indexOf('*', j + 1);
      if (end === -1) { cur += ch; j++; continue; }
      if (cur) out.push({ type: 'text', text: cur, styles: { ...base } });
      cur = '';
      out.push(...parseMdInner(text.slice(j + 1, end), { ...base, bold: true }));
      j = end + 1;
    } else if (ch === '_') {
      const end = text.indexOf('_', j + 1);
      if (end === -1) { cur += ch; j++; continue; }
      if (cur) out.push({ type: 'text', text: cur, styles: { ...base } });
      cur = '';
      out.push(...parseMdInner(text.slice(j + 1, end), { ...base, italic: true }));
      j = end + 1;
    } else {
      cur += ch;
      j++;
    }
  }
  if (cur) out.push({ type: 'text', text: cur, styles: { ...base } });
  return out;
}

function parseMdNodes(mdText) {
  const parsed = parseMdInner(mdText, {});
  return parsed.length ? parsed : [{ type: 'text', text: '', styles: {} }];
}

// Plain text -> block array. Each source newline becomes its own paragraph
// block (mirrors BlockEditor.tsx's native markdown-change path, where a
// newline in typed text splits into a new block) — a blank line (\n\n)
// therefore becomes an empty paragraph, preserving the visual gap.
function textToBlocks(text) {
  if (!text || !text.trim()) return [];
  return text.split('\n').map((line) => ({
    id: newId(),
    type: 'paragraph',
    props: {},
    content: parseMdNodes(line),
    children: [],
  }));
}

// Mirrors src/utils/blocksToText.ts's blocksToPlainText (client-side text
// mirror for the `_text` columns).
function inlineToText(nodes) {
  return nodes.map((n) => (n.type === 'text' ? n.text : inlineToText(n.content))).join('');
}
function blocksToPlainText(blocks) {
  const lines = [];
  for (const block of blocks) {
    if (Array.isArray(block.content)) {
      const text = inlineToText(block.content).trim();
      if (text) lines.push(text);
    }
    if (block.children?.length) {
      const childText = blocksToPlainText(block.children);
      if (childText) lines.push(childText);
    }
  }
  return lines.join('\n');
}

function transformOverrides(overrides) {
  if (!overrides || typeof overrides !== 'object') return overrides ?? {};
  const result = {};
  for (const [loc, fieldMap] of Object.entries(overrides)) {
    const newFieldMap = { ...fieldMap };
    for (const field of MENU_FIELDS) {
      if (typeof newFieldMap[field] === 'string') {
        newFieldMap[field] = textToBlocks(newFieldMap[field]);
      }
    }
    result[loc] = newFieldMap;
  }
  return result;
}

async function main() {
  const { data: rows, error } = await supabase
    .from('menu_items')
    .select(
      `id, name, overrides, ${MENU_FIELDS.join(', ')}, ${MENU_FIELDS.map((f) => `${f}_blocks`).join(', ')}`,
    );
  if (error) {
    console.error('Fetch failed:', error.message);
    process.exit(1);
  }

  console.log(`Found ${rows.length} menu items.`);

  let updated = 0;
  let skipped = 0;

  for (const row of rows) {
    const alreadyBackfilled = MENU_FIELDS.some((f) => (row[`${f}_blocks`] ?? []).length > 0);
    if (alreadyBackfilled) {
      skipped++;
      continue;
    }

    const patch = {};
    for (const field of MENU_FIELDS) {
      const blocks = textToBlocks(row[field] ?? '');
      patch[`${field}_blocks`] = blocks;
      patch[`${field}_text`] = blocksToPlainText(blocks);
    }
    patch.overrides = transformOverrides(row.overrides);

    if (DRY_RUN) {
      console.log(`[dry-run] would update "${row.name}" (${row.id})`);
      updated++;
      continue;
    }

    const { error: updateError } = await supabase.from('menu_items').update(patch).eq('id', row.id);
    if (updateError) {
      console.error(`Failed to update "${row.name}" (${row.id}):`, updateError.message);
      continue;
    }
    updated++;
  }

  console.log(`${DRY_RUN ? 'Would update' : 'Updated'}: ${updated}. Skipped (already backfilled): ${skipped}.`);
}

main();

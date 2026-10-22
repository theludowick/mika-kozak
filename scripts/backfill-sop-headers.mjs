/**
 * backfill-sop-headers.mjs
 *
 * 014_quiz_context_and_glossary.sql added sop_versions.headers, and
 * 025_sop_full_text_search.sql added content_text + a search_vector trigger
 * that derives from both. Both columns are only computed client-side, in
 * useUpdateSopContent (sopService.ts's extractHeaders/extractBodyText), when
 * an admin edits and saves a SOP through the app. The Notion migration
 * (notion-migrate.mjs) inserted all sop_versions rows directly and never
 * computed either field, so every migrated SOP has headers: [] and
 * content_text: '' — meaning chat's SOP catalog is titles-only (no H1/H2/H3
 * section hints) and SOP full-text search (025) has nothing to rank on,
 * for any SOP that hasn't been individually re-saved since migration.
 *
 * This script ports extractHeaders/extractBodyText from sopService.ts
 * (the exact client-side logic, so a backfilled row looks identical to one
 * saved through a real edit) and backfills every row. Updating headers/
 * content_text is enough — the BEFORE UPDATE trigger from 025 recomputes
 * search_vector automatically.
 *
 * Idempotent: only processes rows where headers is still empty AND
 * content_text is still empty (the state every migrated row starts in).
 *
 * Prerequisites:
 *   - supabase/migrations/014_quiz_context_and_glossary.sql and
 *     025_sop_full_text_search.sql applied
 *   - .env must include SUPABASE_URL, SUPABASE_SECRET_KEY
 *
 * Run:
 *   node scripts/backfill-sop-headers.mjs
 *
 * Dry run (no writes, just prints what would happen):
 *   DRY_RUN=1 node scripts/backfill-sop-headers.mjs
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

// Mirrors sopService.ts's inlineToText/extractHeaders/extractBodyText exactly.
function inlineToText(nodes) {
  if (!Array.isArray(nodes)) return '';
  return nodes.map((n) => (n.type === 'text' ? n.text : inlineToText(n.content))).join('');
}

function extractHeaders(blocks) {
  const headers = [];
  for (const block of blocks ?? []) {
    if (block.type === 'heading' && Array.isArray(block.content)) {
      const text = inlineToText(block.content).trim();
      if (text) headers.push(text);
    }
    if (block.children?.length) headers.push(...extractHeaders(block.children));
  }
  return headers;
}

function extractBodyText(blocks) {
  const lines = [];
  for (const block of blocks ?? []) {
    if (Array.isArray(block.content)) {
      const text = inlineToText(block.content).trim();
      if (text) lines.push(text);
    }
    if (block.children?.length) {
      const childText = extractBodyText(block.children);
      if (childText) lines.push(childText);
    }
  }
  return lines.join('\n');
}

async function main() {
  const { data: rows, error } = await supabase
    .from('sop_versions')
    .select('id, content, headers, content_text');
  if (error) {
    console.error('Fetch failed:', error.message);
    process.exit(1);
  }

  console.log(`Found ${rows.length} SOP versions.`);

  let updated = 0;
  let skipped = 0;
  let failed = 0;

  for (const row of rows) {
    const alreadyDone = (row.headers?.length ?? 0) > 0 || (row.content_text?.length ?? 0) > 0;
    if (alreadyDone) {
      skipped++;
      continue;
    }

    const blocks = Array.isArray(row.content) ? row.content : [];
    const headers = extractHeaders(blocks);
    const contentText = extractBodyText(blocks);

    if (DRY_RUN) {
      console.log(
        `[dry-run] would set ${row.id} -> headers: [${headers.join(', ')}], content_text: ${contentText.length} chars`,
      );
      updated++;
      continue;
    }

    const { error: updateError } = await supabase
      .from('sop_versions')
      .update({ headers, content_text: contentText })
      .eq('id', row.id);
    if (updateError) {
      console.error(`Failed to update ${row.id}:`, updateError.message);
      failed++;
      continue;
    }
    updated++;
  }

  console.log(
    `${DRY_RUN ? 'Would update' : 'Updated'}: ${updated}. Skipped (already set): ${skipped}. Failed: ${failed}.`,
  );
}

main();

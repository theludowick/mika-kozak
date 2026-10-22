/**
 * migrate-legacy-quiz.mjs
 *
 * One-off, idempotent, best-effort migration of quiz_questions_legacy (the
 * old CSV-imported menu quiz table, item = free text, not an FK) into the
 * new menu_item_questions table (item = real FK to menu_items).
 *
 * Only auto-migrates a row when its `item` text matches EXACTLY ONE
 * menu_items.name (case-insensitive). Anything else (zero or multiple
 * candidates — e.g. "Borsch" matches 6 different Borsch variants) is left
 * alone and marked 'ambiguous'/'unmatched' with candidate suggestions, for
 * an admin to resolve via the Review Queue's legacy-cleanup list — never
 * silently guessed or dropped.
 *
 * Re-running only processes rows still marked import_status='pending', so
 * it's safe to run again after admins have reviewed some ambiguous rows
 * (once the app gains a way to resolve them manually, this script's job is
 * done — it only handles the confident auto-match case).
 *
 * Prerequisites:
 *   - supabase/migrations/013-015 applied
 *   - .env must include SUPABASE_URL, SUPABASE_SECRET_KEY
 *
 * Run:
 *   node scripts/migrate-legacy-quiz.mjs
 *
 * Dry run (no writes, just prints what would happen):
 *   DRY_RUN=1 node scripts/migrate-legacy-quiz.mjs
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

const ALL_LOCATIONS = ['GT', 'NW', 'VD', 'LG', 'NT'];
const LETTERS = ['A', 'B', 'C', 'D'];

// Mirrors src/utils/quizNormalizer.ts's parseCorrectIndices — reimplemented
// here since this plain-JS script can't import the TS module directly.
function parseCorrectIndices(correctRaw) {
  const val = (correctRaw ?? '').trim();
  if (!val) return [];
  const tokens = val.toUpperCase().split(/[,;]/).map((t) => t.trim()).filter(Boolean);
  const indices = [];
  for (const token of tokens) {
    const idx = LETTERS.indexOf(token);
    if (idx !== -1) indices.push(idx);
  }
  if (indices.length > 0) return [...new Set(indices)].sort();
  if (tokens[0] === 'TRUE') return [0];
  if (tokens[0] === 'FALSE') return [1];
  return [];
}

function normalise(s) {
  return (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function resolveLocations(legacyLocations, itemLocations) {
  const legacyBase = (legacyLocations ?? []).length ? legacyLocations : ALL_LOCATIONS;
  const itemBase = (itemLocations ?? []).length ? itemLocations : ALL_LOCATIONS;
  const intersection = legacyBase.filter((l) => itemBase.includes(l));
  return intersection.length ? intersection : itemBase;
}

function buildQuestionFields(row) {
  const format = ['CS', 'CM', 'CI'].includes((row.format ?? '').toUpperCase())
    ? row.format.toUpperCase()
    : 'OA';

  if (format === 'OA') {
    return { format, correct_answer: (row.model_answer ?? '').trim() || '(no answer recorded)', wrong_options: [] };
  }

  const options = [row.option_a, row.option_b, row.option_c, row.option_d];
  const correctIndices = parseCorrectIndices(row.correct);
  const correctTexts = correctIndices.map((i) => options[i]).filter(Boolean);
  const wrongTexts = options
    .map((opt, i) => ({ opt, i }))
    .filter(({ opt, i }) => opt && !correctIndices.includes(i))
    .map(({ opt }) => opt);

  if (correctTexts.length === 0) {
    // Correct field didn't map to a letter (e.g. full answer text) — fall
    // back to OA so nothing is silently mis-graded.
    return { format: 'OA', correct_answer: (row.correct ?? row.model_answer ?? '').trim() || '(no answer recorded)', wrong_options: [] };
  }

  return { format, correct_answer: correctTexts.join('; '), wrong_options: wrongTexts };
}

async function main() {
  console.log('Fetching pending legacy rows and menu items...');
  const { data: legacyRows, error: legacyError } = await supabase
    .from('quiz_questions_legacy')
    .select('*')
    .eq('import_status', 'pending');
  if (legacyError) throw legacyError;

  const { data: menuItems, error: menuError } = await supabase
    .from('menu_items')
    .select('id, name, locations');
  if (menuError) throw menuError;

  console.log(`${legacyRows.length} pending legacy rows, ${menuItems.length} menu items.`);

  let migrated = 0, ambiguous = 0, unmatched = 0;

  for (const row of legacyRows) {
    const normItem = normalise(row.item);
    const exactMatches = menuItems.filter((m) => normalise(m.name) === normItem);

    if (exactMatches.length === 1) {
      const item = exactMatches[0];
      const { format, correct_answer, wrong_options } = buildQuestionFields(row);
      const locations = resolveLocations(row.locations, item.locations);

      console.log(`[migrate] "${row.item}" -> "${item.name}" (${row.id})`);
      if (!DRY_RUN) {
        const { error: insertError } = await supabase.from('menu_item_questions').insert({
          menu_item_id: item.id,
          question: row.question,
          format,
          correct_answer,
          wrong_options,
          locations,
          status: 'draft',
        });
        if (insertError) {
          console.error(`  FAILED to insert: ${insertError.message}`);
          continue;
        }
        await supabase
          .from('quiz_questions_legacy')
          .update({ import_status: 'migrated' })
          .eq('id', row.id);
      }
      migrated++;
      continue;
    }

    // No confident single match — collect substring-based candidates as a
    // helpful suggestion list, but never auto-pick among them.
    const candidates = menuItems
      .filter((m) => {
        const n = normalise(m.name);
        return n.includes(normItem) || normItem.includes(n);
      })
      .slice(0, 10)
      .map((m) => ({ id: m.id, name: m.name }));

    const status = candidates.length > 0 ? 'ambiguous' : 'unmatched';
    console.log(`[${status}] "${row.item}" (${row.id}) - ${candidates.length} candidate(s)`);
    if (!DRY_RUN) {
      await supabase
        .from('quiz_questions_legacy')
        .update({ import_status: status, import_candidates: candidates })
        .eq('id', row.id);
    }
    if (status === 'ambiguous') ambiguous++; else unmatched++;
  }

  console.log(`\nDone. ${migrated} migrated, ${ambiguous} ambiguous, ${unmatched} unmatched.`);
  if (DRY_RUN) console.log('Dry run — no writes made.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

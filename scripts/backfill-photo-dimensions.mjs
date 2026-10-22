/**
 * backfill-photo-dimensions.mjs
 *
 * 029_menu_photo_dimensions.sql added nullable `width`/`height` columns to
 * menu_item_photos so the menu list grid/list thumbnails can pick
 * contentFit="cover" (landscape — crop left/right, fine) vs "contain"
 * (portrait — never crop top/bottom) per photo, without any runtime
 * guessing. New uploads populate these directly (photoService.ts); this
 * script backfills existing rows by downloading each photo and reading its
 * JPEG SOF0/SOF2 header (every upload goes through uploadMenuPhoto's
 * ImageManipulator.SaveFormat.JPEG step, so every existing photo is a JPEG —
 * no image-decoding dependency needed for a plain dimension read).
 *
 * Idempotent: only processes rows where width/height are still null.
 *
 * Prerequisites:
 *   - supabase/migrations/029_menu_photo_dimensions.sql applied
 *   - .env must include SUPABASE_URL, SUPABASE_SECRET_KEY
 *
 * Run:
 *   node scripts/backfill-photo-dimensions.mjs
 *
 * Dry run (no writes, just prints what would happen):
 *   DRY_RUN=1 node scripts/backfill-photo-dimensions.mjs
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

// Reads width/height from a JPEG's SOF marker. Returns null for anything
// that isn't a well-formed JPEG (caller skips those rather than guessing).
function getJpegDimensions(buffer) {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return null; // no SOI
  let offset = 2;
  while (offset + 4 <= buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset++;
      continue;
    }
    const marker = buffer[offset + 1];
    // Markers with no payload (standalone)
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      offset += 2;
      continue;
    }
    if (offset + 4 > buffer.length) break;
    const segLength = buffer.readUInt16BE(offset + 2);
    const isSof =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc;
    if (isSof) {
      if (offset + 9 > buffer.length) return null;
      const height = buffer.readUInt16BE(offset + 5);
      const width = buffer.readUInt16BE(offset + 7);
      return { width, height };
    }
    offset += 2 + segLength;
  }
  return null;
}

async function main() {
  const { data: rows, error } = await supabase
    .from('menu_item_photos')
    .select('id, image_url, width, height');
  if (error) {
    console.error('Fetch failed:', error.message);
    process.exit(1);
  }

  console.log(`Found ${rows.length} photos.`);

  let updated = 0;
  let skipped = 0;
  let failed = 0;

  for (const row of rows) {
    if (row.width != null && row.height != null) {
      skipped++;
      continue;
    }

    let dims;
    try {
      const res = await fetch(row.image_url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buffer = Buffer.from(await res.arrayBuffer());
      dims = getJpegDimensions(buffer);
      if (!dims) throw new Error('not a readable JPEG');
    } catch (e) {
      console.error(`Failed to read dimensions for ${row.id} (${row.image_url}):`, e.message);
      failed++;
      continue;
    }

    if (DRY_RUN) {
      console.log(`[dry-run] would set ${row.id} -> ${dims.width}x${dims.height}`);
      updated++;
      continue;
    }

    const { error: updateError } = await supabase
      .from('menu_item_photos')
      .update({ width: dims.width, height: dims.height })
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

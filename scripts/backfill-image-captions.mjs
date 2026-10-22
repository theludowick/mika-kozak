/**
 * backfill-image-captions.mjs
 *
 * One-off backfill: finds every image currently in use (menu item photos +
 * images embedded in any SOP version's content) and, for any not already in
 * the `image_captions` cache table, calls the caption-image edge function to
 * generate + cache a description. Safe to re-run — already-cached URLs are
 * skipped, so it can also be used to pick up new images later.
 *
 * Prerequisites:
 *   - supabase/migrations/012_image_captions.sql applied
 *   - caption-image edge function deployed (supabase functions deploy caption-image)
 *   - .env must include:
 *       SUPABASE_URL=...
 *       SUPABASE_SECRET_KEY=...
 *       SUPABASE_ACCESS_TOKEN=...   (a signed-in user's access token; caption-image
 *                                    has verify_jwt on, which rejects sb_secret_ keys)
 *
 * Run:
 *   node scripts/backfill-image-captions.mjs
 *
 * Dry run (no captioning calls, just prints what would be captioned):
 *   DRY_RUN=1 node scripts/backfill-image-captions.mjs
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
const SUPABASE_ACCESS_TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const CAPTION_DELAY_MS = 300; // between caption-image calls, avoids hammering the vision API

if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
  console.error('SUPABASE_URL or SUPABASE_SECRET_KEY not set');
  process.exit(1);
}
if (!DRY_RUN && !SUPABASE_ACCESS_TOKEN) {
  console.error('SUPABASE_ACCESS_TOKEN not set (needed to call caption-image)');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY);

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// Walks a BlockNote block array (same shape used by the SOP editor and the
// chat function) collecting every image block's URL.
function collectImageUrls(blocks, out) {
  if (!Array.isArray(blocks)) return;
  for (const block of blocks) {
    if (block?.type === 'image' && typeof block.props?.url === 'string') {
      out.add(block.props.url);
    }
    if (Array.isArray(block?.children)) collectImageUrls(block.children, out);
  }
}

async function main() {
  const urls = new Set();

  console.log('Collecting menu item photo URLs...');
  const { data: photos, error: photosError } = await supabase
    .from('menu_item_photos')
    .select('image_url');
  if (photosError) throw photosError;
  for (const p of photos ?? []) if (p.image_url) urls.add(p.image_url);

  console.log('Collecting SOP image URLs...');
  const { data: versions, error: versionsError } = await supabase
    .from('sop_versions')
    .select('content');
  if (versionsError) throw versionsError;
  for (const v of versions ?? []) collectImageUrls(v.content, urls);

  console.log(`Found ${urls.size} distinct image URLs.`);

  console.log('Checking existing image_captions cache...');
  const { data: cached, error: cachedError } = await supabase
    .from('image_captions')
    .select('image_url');
  if (cachedError) throw cachedError;
  const cachedUrls = new Set((cached ?? []).map((r) => r.image_url));

  const pending = [...urls].filter((u) => !cachedUrls.has(u));
  console.log(`${cachedUrls.size} already cached, ${pending.length} to caption.`);

  if (DRY_RUN) {
    for (const url of pending) console.log(`  would caption: ${url}`);
    console.log('Dry run — no captioning calls made.');
    return;
  }

  let done = 0;
  let failed = 0;
  for (const url of pending) {
    try {
      const response = await fetch(`${SUPABASE_URL}/functions/v1/caption-image`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${SUPABASE_ACCESS_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ imageUrl: url }),
      });
      if (!response.ok) {
        const body = await response.text().catch(() => '');
        throw new Error(`${response.status} ${body}`);
      }
      done++;
      console.log(`[${done + failed}/${pending.length}] captioned: ${url}`);
    } catch (e) {
      failed++;
      console.error(`[${done + failed}/${pending.length}] FAILED: ${url}\n  ${e.message}`);
    }
    await sleep(CAPTION_DELAY_MS);
  }

  console.log(`Done. ${done} captioned, ${failed} failed, ${cachedUrls.size} already cached.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

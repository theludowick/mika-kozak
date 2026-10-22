/**
 * notion-scan-blocks.mjs
 *
 * Full block-level scan across all 210 pages in notion-scan-titles.json.
 *
 * Two phases:
 *   1. Gap check — verifies each top-level folder has no link_to_page entries
 *      that would have been silently skipped by the title scanner.
 *   2. Block scan — fetches every block on every page, counts types, flags issues.
 *
 * Outputs:
 *   - Console report (block types, images, videos, location headers, sub-pages)
 *   - notion-scan-blocks.json (full per-page data for migration script)
 *
 * Run:
 *   node scripts/notion-scan-blocks.mjs
 */

import { Client } from '@notionhq/client';
import { readFileSync, writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

// ── Load .env ──────────────────────────────────────────────────────────────────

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

const NOTION_TOKEN = process.env.NOTION_TOKEN;
if (!NOTION_TOKEN) {
  console.error('\n❌  NOTION_TOKEN not set. Add to .env or export before running.\n');
  process.exit(1);
}

const SOPS_ROOT = '38c8a918-576d-8001-b8a0-cd25954b4cd4';
const DELAY_MS = 220; // ms between API calls — keeps us well under Notion's ~3 req/s limit

const notion = new Client({ auth: NOTION_TOKEN });

// ── Block type catalogue (Notion type → migration status) ──────────────────────

const BLOCK_MAP = {
  paragraph:          { ok: true  },
  heading_1:          { ok: true  },
  heading_2:          { ok: true  },
  heading_3:          { ok: true  },
  heading_4:          { ok: false, issue: 'H4 not in BlockNote — map to H3' },
  callout:            { ok: true  },
  image:              { ok: false, issue: 'Signed S3 URL expires — download + re-upload to Supabase Storage' },
  bulleted_list_item: { ok: true  },
  numbered_list_item: { ok: true  },
  to_do:              { ok: true  },
  toggle:             { ok: true  },
  table:              { ok: true  },
  table_row:          { ok: true  },
  divider:            { ok: true  },
  quote:              { ok: true  },
  code:               { ok: true  },
  link_to_page:       { ok: false, issue: 'Cross-SOP link — resolve to in-app link in Pass 3' },
  child_page:         { ok: false, issue: 'Sub-page — may need individual SOP or inline embed' },
  embed:              { ok: false, issue: 'Embed URL — render as link or web-only iframe' },
  video:              { ok: false, issue: 'Check if S3 file (upload) or external URL (embed)' },
  audio:              { ok: false, issue: 'Check if S3 file (upload) or external URL' },
  file:               { ok: false, issue: 'File attachment — not in scope' },
  pdf:                { ok: false, issue: 'PDF embed — not in scope' },
  column_list:        { ok: false, issue: 'Columns — children will be flattened into main flow' },
  column:             { ok: false, issue: 'Column — flatten' },
  synced_block:       { ok: false, issue: 'Synced block — pull content, ignore sync metadata' },
  table_of_contents:  { ok: true  }, // will be skipped (app generates its own TOC)
  breadcrumb:         { ok: true  }, // skip
  child_database:     { ok: false, issue: 'Child database — not supported' },
  template:           { ok: false, issue: 'Template block — not supported' },
  unsupported:        { ok: false, issue: 'Notion-unsupported block type' },
};

// Location-section header pattern (heading that marks a location block inside one SOP page)
const LOCATION_HEADER_RE = /^(shared|all locations?|all|(?:(?:gt|nw|vd|lg|nt)(?:\s*[&,]\s*(?:gt|nw|vd|lg|nt))*))\s*:?\s*$/i;

// ── Helpers ────────────────────────────────────────────────────────────────────

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

function richTextToPlain(richText = []) {
  return richText.map(t => t.plain_text).join('').trim();
}

// Fetch one level of children (paginated)
async function fetchChildren(blockId) {
  const results = [];
  let cursor;
  do {
    await sleep(DELAY_MS);
    const res = await notion.blocks.children.list({
      block_id: blockId,
      page_size: 100,
      start_cursor: cursor,
    });
    results.push(...res.results);
    cursor = res.has_more ? res.next_cursor : undefined;
  } while (cursor);
  return results;
}

// Recursively fetch full block tree
async function fetchBlockTree(blockId) {
  const blocks = await fetchChildren(blockId);
  for (const block of blocks) {
    if (block.has_children) {
      block._children = await fetchBlockTree(block.id);
    }
  }
  return blocks;
}

// Walk a block tree and accumulate counts into a result object
function analyzeBlocks(blocks, result) {
  for (const block of blocks) {
    const type = block.type;
    result.totalBlocks++;
    result.typeCounts[type] = (result.typeCounts[type] || 0) + 1;

    if (!BLOCK_MAP[type]) {
      result.unknownTypes.add(type);
    }

    switch (type) {
      case 'image':
        if (block.image?.type === 'file') result.imagesS3++;
        else result.imagesExternal++;
        break;

      case 'video':
        if (block.video?.type === 'file') result.videosS3++;
        else result.videosExternal++;
        break;

      case 'audio':
        if (block.audio?.type === 'file') result.audioS3++;
        else result.audioExternal++;
        break;

      case 'table':
        result.tables++;
        break;

      case 'link_to_page':
        result.crossLinks++;
        break;

      case 'child_page':
        result.subPages.push(block.child_page?.title || '(untitled)');
        break;

      case 'column_list':
        result.columns++;
        break;

      case 'synced_block':
        result.syncedBlocks++;
        break;

      case 'embed':
        result.embeds++;
        break;

      case 'heading_1':
      case 'heading_2':
      case 'heading_3': {
        const text = richTextToPlain(block[type]?.rich_text);
        if (LOCATION_HEADER_RE.test(text)) {
          result.locationHeaders.push(text);
        }
        break;
      }
    }

    if (block._children?.length) {
      analyzeBlocks(block._children, result);
    }
  }
}

function emptyPageResult(page) {
  return {
    id: page.id,
    title: page.title,
    folder: page.folder,
    depth: page.depth ?? 0,
    totalBlocks: 0,
    imagesS3: 0,
    imagesExternal: 0,
    videosS3: 0,
    videosExternal: 0,
    audioS3: 0,
    audioExternal: 0,
    tables: 0,
    crossLinks: 0,
    subPages: [],
    columns: 0,
    syncedBlocks: 0,
    embeds: 0,
    unknownTypes: new Set(),
    locationHeaders: [],
    typeCounts: {},
    error: null,
  };
}

function accumulateGlobal(global, page) {
  global.totalBlocks += page.totalBlocks;
  global.imagesS3     += page.imagesS3;
  global.imagesExternal += page.imagesExternal;
  global.videosS3     += page.videosS3;
  global.videosExternal += page.videosExternal;
  global.audioS3      += page.audioS3;
  global.audioExternal += page.audioExternal;
  global.tables       += page.tables;
  global.crossLinks   += page.crossLinks;
  global.columns      += page.columns;
  global.syncedBlocks += page.syncedBlocks;
  global.embeds       += page.embeds;
  for (const t of page.unknownTypes) global.unknownTypes.add(t);
  for (const [t, c] of Object.entries(page.typeCounts)) {
    global.typeCounts[t] = (global.typeCounts[t] || 0) + c;
  }
}

// ── Main ───────────────────────────────────────────────────────────────────────

async function main() {
  // Load page list from title scan
  const titlesJson = readFileSync(resolve(ROOT, 'notion-scan-titles.json'), 'utf-8');
  const titlesData = JSON.parse(titlesJson);

  // Flatten all pages with folder tag
  const allPages = [];
  const seen = new Set();
  for (const folder of titlesData.folders) {
    for (const page of folder.pages) {
      if (seen.has(page.id)) continue;
      seen.add(page.id);
      allPages.push({ ...page, folder: folder.folder });
    }
  }

  console.log(`\n📋  Loaded ${allPages.length} pages from notion-scan-titles.json\n`);

  // ── Phase 1: Gap check ───────────────────────────────────────────────────────

  console.log('══════════════════════════════════════════════════════════════════════');
  console.log(' PHASE 1 — GAP CHECK (link_to_page in folders = missed pages)');
  console.log('══════════════════════════════════════════════════════════════════════\n');

  let gapFound = false;
  const gapReport = [];

  const rootChildren = await fetchChildren(SOPS_ROOT);
  const topFolders = rootChildren.filter(b => b.type === 'child_page');

  for (const folder of topFolders) {
    const folderTitle = folder.child_page?.title || '(untitled)';
    const children = await fetchChildren(folder.id);

    const linkedPages = children.filter(b => b.type === 'link_to_page');
    const nonChildTypes = [...new Set(children.filter(b => b.type !== 'child_page').map(b => b.type))];

    if (linkedPages.length > 0) {
      gapFound = true;
      console.log(`  ⚠️  "${folderTitle}" — ${linkedPages.length} link_to_page entries (MISSED by title scan)`);
      for (const lp of linkedPages) {
        const t = lp.link_to_page;
        const ref = t.page_id || t.database_id || '?';
        console.log(`       → ${t.type}: ${ref}`);
        gapReport.push({ folder: folderTitle, type: t.type, ref });
      }
    } else {
      process.stdout.write(`  ✓  "${folderTitle}"\n`);
    }

    if (nonChildTypes.filter(t => t !== 'link_to_page').length > 0) {
      console.log(`     ℹ️  also contains: ${nonChildTypes.filter(t => t !== 'link_to_page').join(', ')}`);
    }
  }

  if (!gapFound) {
    console.log('\n  ✅ No link_to_page found in any folder — title scan covers all pages.\n');
  } else {
    console.log('\n  ⚠️  Gaps found above! Resolve before migration.\n');
  }

  // ── Phase 2: Block scan ──────────────────────────────────────────────────────

  console.log('══════════════════════════════════════════════════════════════════════');
  console.log(` PHASE 2 — BLOCK SCAN (${allPages.length} pages, ~${Math.ceil(allPages.length * 0.5 / 60)} min estimate)`);
  console.log('══════════════════════════════════════════════════════════════════════\n');

  const pageResults = [];
  const global = {
    totalBlocks: 0, imagesS3: 0, imagesExternal: 0,
    videosS3: 0, videosExternal: 0, audioS3: 0, audioExternal: 0,
    tables: 0, crossLinks: 0, columns: 0, syncedBlocks: 0, embeds: 0,
    unknownTypes: new Set(), typeCounts: {},
    pagesWithLocationHeaders: [],
    pagesWithSubPages: [],
    accessErrors: [],
    updatePending: [],
  };

  for (let i = 0; i < allPages.length; i++) {
    const page = allPages[i];
    const num = `[${String(i + 1).padStart(3)}/${allPages.length}]`;
    const titleTrunc = page.title.slice(0, 48).padEnd(48);

    if (/\[update pending\]/i.test(page.title)) {
      global.updatePending.push({ title: page.title, folder: page.folder });
    }

    const result = emptyPageResult(page);

    try {
      const blocks = await fetchBlockTree(page.id);
      analyzeBlocks(blocks, result);
      accumulateGlobal(global, result);

      if (result.locationHeaders.length > 0) {
        global.pagesWithLocationHeaders.push({
          title: page.title, folder: page.folder, headers: result.locationHeaders,
        });
      }
      if (result.subPages.length > 0) {
        global.pagesWithSubPages.push({
          title: page.title, folder: page.folder, subPages: result.subPages,
        });
      }

      // Build a compact status line
      const flags = [];
      if (result.imagesS3 > 0)        flags.push(`img×${result.imagesS3}`);
      if (result.imagesExternal > 0)   flags.push(`imgExt×${result.imagesExternal}`);
      if (result.videosS3 > 0)         flags.push(`vid×${result.videosS3}`);
      if (result.videosExternal > 0)   flags.push(`vidExt×${result.videosExternal}`);
      if (result.audioS3 > 0)          flags.push(`aud×${result.audioS3}`);
      if (result.tables > 0)           flags.push(`tbl×${result.tables}`);
      if (result.crossLinks > 0)       flags.push(`link×${result.crossLinks}`);
      if (result.subPages.length > 0)  flags.push(`sub×${result.subPages.length}`);
      if (result.columns > 0)          flags.push(`col×${result.columns}`);
      if (result.syncedBlocks > 0)     flags.push(`sync×${result.syncedBlocks}`);
      if (result.embeds > 0)           flags.push(`embed×${result.embeds}`);
      if (result.unknownTypes.size > 0) flags.push(`❓${[...result.unknownTypes].join(',')}`);
      if (result.locationHeaders.length > 0) flags.push(`📍${result.locationHeaders.join(',')}`);

      const status = flags.length > 0 ? flags.join('  ') : '✓';
      console.log(`${num} ${titleTrunc}  ${status}`);

    } catch (err) {
      result.error = err.message;
      global.accessErrors.push({ title: page.title, folder: page.folder, error: err.message });
      console.log(`${num} ${titleTrunc}  ❌ ERROR: ${err.code || err.message}`);
    }

    result.unknownTypes = [...result.unknownTypes];
    pageResults.push(result);
  }

  // ── Report ───────────────────────────────────────────────────────────────────

  const hr = '─'.repeat(70);

  console.log(`\n${hr}`);
  console.log('BLOCK TYPE TOTALS (all pages)');
  console.log(hr + '\n');

  const sortedTypes = Object.entries(global.typeCounts).sort((a, b) => b[1] - a[1]);
  for (const [type, count] of sortedTypes) {
    const m = BLOCK_MAP[type];
    const flag = !m ? '❓' : m.ok ? '✓ ' : '⚠️';
    const issue = !m ? 'UNKNOWN TYPE' : m.ok ? '' : m.issue;
    const issuePart = issue ? `  ← ${issue}` : '';
    console.log(`  ${flag}  ${type.padEnd(22)} ×${String(count).padStart(4)}${issuePart}`);
  }

  console.log(`\n${hr}`);
  console.log('MIGRATION ESTIMATES');
  console.log(hr + '\n');
  console.log(`  Total blocks            : ${global.totalBlocks}`);
  console.log(`  Images — S3 upload      : ${global.imagesS3}`);
  console.log(`  Images — external embed : ${global.imagesExternal}`);
  console.log(`  Videos — S3 upload      : ${global.videosS3}`);
  console.log(`  Videos — external embed : ${global.videosExternal}`);
  console.log(`  Audio  — S3 upload      : ${global.audioS3}`);
  console.log(`  Audio  — external embed : ${global.audioExternal}`);
  console.log(`  Tables                  : ${global.tables}`);
  console.log(`  Cross-SOP links         : ${global.crossLinks}`);
  console.log(`  Column layouts          : ${global.columns}   (will be flattened)`);
  console.log(`  Synced blocks           : ${global.syncedBlocks}`);
  console.log(`  Embeds                  : ${global.embeds}`);
  console.log(`  Unknown block types     : ${[...global.unknownTypes].join(', ') || 'none'}`);
  console.log(`  Access errors           : ${global.accessErrors.length}`);
  console.log(`  [Update Pending] pages  : ${global.updatePending.length}`);

  if (global.pagesWithLocationHeaders.length > 0) {
    console.log(`\n${hr}`);
    console.log('PAGES WITH LOCATION-SECTION HEADERS (candidate for pre-splitting)');
    console.log(hr + '\n');
    for (const p of global.pagesWithLocationHeaders) {
      console.log(`  · "${p.title}"  [${p.folder}]`);
      console.log(`    headers: ${p.headers.join('  |  ')}`);
    }
  }

  if (global.pagesWithSubPages.length > 0) {
    console.log(`\n${hr}`);
    console.log('PAGES WITH SUB-PAGES (child_page blocks — need decision: nest or separate SOP)');
    console.log(hr + '\n');
    for (const p of global.pagesWithSubPages) {
      const preview = p.subPages.slice(0, 4).join(', ');
      const more = p.subPages.length > 4 ? ` … +${p.subPages.length - 4} more` : '';
      console.log(`  · "${p.title}"  [${p.folder}]  — ${p.subPages.length} sub-pages`);
      console.log(`    ${preview}${more}`);
    }
  }

  if (global.updatePending.length > 0) {
    console.log(`\n${hr}`);
    console.log('[UPDATE PENDING] — confirm these will be skipped or removed before migration');
    console.log(hr + '\n');
    for (const p of global.updatePending) {
      console.log(`  · "${p.title}"  [${p.folder}]`);
    }
  }

  if (global.accessErrors.length > 0) {
    console.log(`\n${hr}`);
    console.log('ACCESS ERRORS — these pages could not be read');
    console.log(hr + '\n');
    for (const e of global.accessErrors) {
      console.log(`  · "${e.title}"  [${e.folder}]`);
      console.log(`    ${e.error}`);
    }
  }

  console.log(`\n${hr}`);
  console.log(`NEXT STEPS`);
  console.log(hr + '\n');
  console.log(`  1. Review any ⚠️  or ❓ block types above — decide handling for each`);
  console.log(`  2. Review location-section pages — pre-split in Notion if needed`);
  console.log(`  3. Decide on sub-page SOPs (House-made preps etc)`);
  console.log(`  4. Remove [Update Pending] pages from Notion`);
  console.log(`  5. Edit notion-category-map.json (run: node scripts/generate-category-map.mjs)`);
  console.log(`  6. Apply supabase/migrations/009_sop_tables.sql to Supabase`);
  console.log(`  7. Run migration: node scripts/notion-migrate.mjs\n`);

  // ── Save JSON ────────────────────────────────────────────────────────────────

  const output = {
    scannedAt: new Date().toISOString(),
    gapCheckPassed: !gapFound,
    gapReport,
    globalStats: {
      ...global,
      unknownTypes: [...global.unknownTypes],
    },
    pages: pageResults,
  };

  const outPath = resolve(ROOT, 'notion-scan-blocks.json');
  writeFileSync(outPath, JSON.stringify(output, null, 2));
  console.log(`  📄 Full data saved to notion-scan-blocks.json\n`);
}

main().catch(err => {
  console.error('\n❌', err.message);
  process.exit(1);
});

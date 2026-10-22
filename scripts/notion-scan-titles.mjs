/**
 * Notion SOP Title Scanner
 *
 * Walks all pages under the SOPS root, collects page titles with their
 * location folder assignment. No block fetching — fast overview only.
 *
 * Output:
 *   - Full title list organized by location folder
 *   - Duplicate / similar title detection (version candidates)
 *   - Page count per folder
 *   - Saves notion-scan-titles.json for further processing
 *
 * Run:
 *   node scripts/notion-scan-titles.mjs
 */

import { Client } from '@notionhq/client';
import { readFileSync, writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ── Load .env ─────────────────────────────────────────────────────────────────

function loadEnv() {
  try {
    const content = readFileSync(resolve(__dirname, '../.env'), 'utf-8');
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
  console.error('\n❌  NOTION_TOKEN not set.\n');
  process.exit(1);
}

const SOPS_ROOT = '38c8a918-576d-8001-b8a0-cd25954b4cd4';
const notion = new Client({ auth: NOTION_TOKEN });

// ── Helpers ───────────────────────────────────────────────────────────────────

function richTextToPlain(richText = []) {
  return richText.map(t => t.plain_text).join('').trim();
}

async function getChildren(blockId) {
  const results = [];
  let cursor;
  do {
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

async function getPageTitle(pageId) {
  try {
    const page = await notion.pages.retrieve({ page_id: pageId });
    for (const prop of Object.values(page.properties || {})) {
      if (prop.type === 'title' && prop.title?.length) {
        return richTextToPlain(prop.title);
      }
    }
    return '(untitled)';
  } catch {
    return '(access error)';
  }
}

// ── Recursive page walker ─────────────────────────────────────────────────────
// Walks child_page blocks recursively. Returns flat array of pages with depth.

async function walkPages(blockId, depth = 0, path = []) {
  const blocks = await getChildren(blockId);
  const pages = [];

  for (const block of blocks) {
    if (block.type !== 'child_page') continue;
    const title = block.child_page?.title || '(untitled)';
    const entry = { id: block.id, title, depth, path: [...path, title] };
    pages.push(entry);

    // Recurse into sub-pages
    const children = await walkPages(block.id, depth + 1, [...path, title]);
    pages.push(...children);
  }

  return pages;
}

// ── Similarity check (strip location suffixes for version detection) ──────────

const LOCATION_CODES = ['GT', 'NW', 'VD', 'LG', 'NT'];

function normalizeTitle(title) {
  // Strip trailing location codes / suffixes like "– GT", "(NW)", "GT Version", etc.
  let t = title
    .replace(/[-–—]\s*(GT|NW|VD|LG|NT)(\s*[&,]\s*(GT|NW|VD|LG|NT))*/gi, '')
    .replace(/\((GT|NW|VD|LG|NT)\)/gi, '')
    .replace(/\b(GT|NW|VD|LG|NT)\s+(version|ver|only)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  return t;
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  console.log('\n🔍  Scanning SOPS root...\n');

  // Step 1: get top-level folders
  const topLevel = await getChildren(SOPS_ROOT);
  const folders = topLevel.filter(b => b.type === 'child_page');

  console.log(`Found ${folders.length} top-level folders:\n`);
  for (const f of folders) {
    console.log(`  📁 ${f.child_page?.title}`);
  }
  console.log();

  // Step 2: walk each folder, collect pages
  const allPages = []; // { id, title, folder, depth, path }
  const folderResults = [];

  for (const folder of folders) {
    const folderName = folder.child_page?.title || '(untitled)';
    process.stdout.write(`  Walking "${folderName}"...`);

    const pages = await walkPages(folder.id, 0, [folderName]);
    // Only leaf pages (no sub-folders that themselves contain pages) — keep all for now
    for (const p of pages) {
      allPages.push({ ...p, folder: folderName });
    }

    folderResults.push({ folder: folderName, count: pages.length, pages });
    console.log(` ${pages.length} pages`);
  }

  // Step 3: group by normalized title for version detection
  const byNorm = {};
  for (const p of allPages) {
    const norm = normalizeTitle(p.title);
    if (!byNorm[norm]) byNorm[norm] = [];
    byNorm[norm].push(p);
  }

  const exactDupes = Object.entries(byNorm).filter(([, pages]) => {
    // Same raw title in multiple folders
    const titles = pages.map(p => p.title);
    return new Set(titles).size === 1 && pages.length > 1;
  });

  const fuzzyDupes = Object.entries(byNorm).filter(([, pages]) => {
    const titles = pages.map(p => p.title);
    return pages.length > 1 && new Set(titles).size > 1;
  });

  const unique = Object.entries(byNorm).filter(([, pages]) => pages.length === 1);

  // ── Print report ──────────────────────────────────────────────────────────

  console.log('\n' + '─'.repeat(70));
  console.log('REPORT BY FOLDER');
  console.log('─'.repeat(70) + '\n');

  for (const { folder, count, pages } of folderResults) {
    console.log(`📁 ${folder}  (${count} pages)`);
    for (const p of pages) {
      const indent = '  '.repeat(p.depth + 1);
      console.log(`${indent}· ${p.title}`);
    }
    console.log();
  }

  console.log('─'.repeat(70));
  console.log('VERSION CANDIDATES — EXACT SAME TITLE IN MULTIPLE FOLDERS');
  console.log('─'.repeat(70) + '\n');

  if (exactDupes.length === 0) {
    console.log('  (none)\n');
  } else {
    for (const [, pages] of exactDupes) {
      console.log(`  "${pages[0].title}"`);
      for (const p of pages) console.log(`    → ${p.folder}`);
    }
    console.log();
  }

  console.log('─'.repeat(70));
  console.log('VERSION CANDIDATES — SIMILAR TITLE (review & confirm)');
  console.log('─'.repeat(70) + '\n');

  if (fuzzyDupes.length === 0) {
    console.log('  (none)\n');
  } else {
    for (const [, pages] of fuzzyDupes) {
      console.log(`  Possible group:`);
      for (const p of pages) console.log(`    · "${p.title}"  [${p.folder}]`);
    }
    console.log();
  }

  console.log('─'.repeat(70));
  console.log('UNIQUE SOPs (no version candidates)');
  console.log('─'.repeat(70) + '\n');

  for (const [, pages] of unique) {
    console.log(`  · "${pages[0].title}"  [${pages[0].folder}]`);
  }

  // ── Totals ────────────────────────────────────────────────────────────────

  console.log('\n' + '─'.repeat(70));
  console.log('TOTALS');
  console.log('─'.repeat(70) + '\n');
  console.log(`  Total pages scanned : ${allPages.length}`);
  console.log(`  Unique SOP titles   : ${Object.keys(byNorm).length}`);
  console.log(`  Auto-group (exact)  : ${exactDupes.length} groups`);
  console.log(`  Review needed (fuzzy): ${fuzzyDupes.length} groups`);
  console.log(`  No match (unique)   : ${unique.length}`);

  // ── Save JSON ─────────────────────────────────────────────────────────────

  const output = {
    scannedAt: new Date().toISOString(),
    totalPages: allPages.length,
    folders: folderResults.map(f => ({
      folder: f.folder,
      count: f.count,
      pages: f.pages.map(p => ({ id: p.id, title: p.title, depth: p.depth })),
    })),
    versionGroups: {
      exact: exactDupes.map(([norm, pages]) => ({ norm, pages: pages.map(p => ({ id: p.id, title: p.title, folder: p.folder })) })),
      fuzzy: fuzzyDupes.map(([norm, pages]) => ({ norm, pages: pages.map(p => ({ id: p.id, title: p.title, folder: p.folder })) })),
    },
  };

  const outPath = resolve(__dirname, '../notion-scan-titles.json');
  writeFileSync(outPath, JSON.stringify(output, null, 2));
  console.log(`\n  📄 Full data saved to notion-scan-titles.json\n`);
}

main().catch(err => {
  console.error('\n❌', err.message, '\n');
  process.exit(1);
});

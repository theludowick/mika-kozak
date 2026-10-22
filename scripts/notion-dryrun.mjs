/**
 * Notion Migration Dry-Run
 *
 * Fetches a Notion page via the API, prints the full block tree with
 * BlockNote mappings, and flags everything that needs special handling
 * during migration.
 *
 * Prerequisites:
 *   1. Create a Notion integration at https://www.notion.so/my-integrations
 *      → "New integration" → Internal → copy the "Internal Integration Secret"
 *   2. Open the target Notion page → "..." menu → "Connect to" → your integration
 *   3. Add to .env:
 *        NOTION_TOKEN=secret_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
 *
 * Run:
 *   node scripts/notion-dryrun.mjs <PAGE_URL_OR_ID>
 *
 * The page ID is the 32-char hex string at the end of any Notion URL:
 *   https://www.notion.so/My-Page-Title-a20b9201c0d44584ae20e2d7ef427602
 *                                        ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
 */

import { Client } from '@notionhq/client';
import { readFileSync } from 'fs';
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
  } catch {
    // .env not found — rely on real env vars
  }
}

loadEnv();

const NOTION_TOKEN = process.env.NOTION_TOKEN;
if (!NOTION_TOKEN) {
  console.error('\n❌  NOTION_TOKEN is not set. Add it to .env or export it before running.\n');
  process.exit(1);
}

const notion = new Client({ auth: NOTION_TOKEN });

// ── Block → BlockNote mapping ─────────────────────────────────────────────────

const BLOCK_MAP = {
  paragraph:            { target: 'paragraph',           ok: true  },
  heading_1:            { target: 'heading (H1)',         ok: true  },
  heading_2:            { target: 'heading (H2)',         ok: true  },
  heading_3:            { target: 'heading (H3)',         ok: true  },
  heading_4:            { target: 'heading (H4)',         ok: false, issue: 'H4 not natively in BlockNote — map to H3 or add custom block' },
  callout:              { target: 'callout',              ok: true  },
  image:                { target: 'image',                ok: false, issue: 'Signed S3 URL expires ~1h — must download and re-upload to Supabase Storage' },
  bulleted_list_item:   { target: 'bulletListItem',       ok: true  },
  numbered_list_item:   { target: 'numberedListItem',     ok: true  },
  to_do:                { target: 'checkListItem',        ok: true  },
  toggle:               { target: 'toggle (collapsible)', ok: true  },
  table:                { target: 'table',                ok: true  },
  table_row:            { target: 'tableRow',             ok: true  },
  divider:              { target: 'divider',              ok: true  },
  quote:                { target: 'quote',                ok: true  },
  code:                 { target: 'codeBlock',            ok: true  },
  link_to_page:         { target: '(internal Notion link)',ok: false, issue: 'References another Notion page — must resolve to in-app link or strip' },
  child_page:           { target: '(sub-page)',           ok: false, issue: 'Embedded child page — recurse into it or link to migrated version' },
  embed:                { target: '(embed)',              ok: false, issue: 'Embedded URL — render as link or iframe on web only' },
  video:                { target: '(video)',              ok: false, issue: 'Check if external URL (YouTube etc) or hosted file (Supabase upload needed)' },
  audio:                { target: '(audio)',              ok: false, issue: 'Needs expo-av on mobile; check if file URL (Supabase upload needed)' },
  file:                 { target: '(file attachment)',    ok: false, issue: 'File download link — not planned in scope' },
  pdf:                  { target: '(pdf)',                ok: false, issue: 'PDF embed — not planned in scope' },
  column_list:          { target: '(columns)',            ok: false, issue: 'Columns dropped from scope — children will be flattened' },
  column:               { target: '(column)',             ok: false, issue: 'Column block — flatten children into main flow' },
  synced_block:         { target: '(synced block)',       ok: false, issue: 'Synced block — pull in and flatten content, ignore sync metadata' },
  table_of_contents:    { target: '(skip)',               ok: true,  issue: null },
  breadcrumb:           { target: '(skip)',               ok: true,  issue: null },
  child_database:       { target: '(child database)',     ok: false, issue: 'Embedded database — not supported' },
  template:             { target: '(template)',           ok: false, issue: 'Template block — not supported' },
  unsupported:          { target: '(unsupported)',        ok: false, issue: 'Notion marks this block as unsupported via API' },
};

// ── Helpers ───────────────────────────────────────────────────────────────────

function richTextToPlain(richText = []) {
  return richText.map(t => t.plain_text).join('');
}

function blockText(block) {
  const data = block[block.type];
  if (!data) return '';
  if (data.rich_text) return richTextToPlain(data.rich_text);
  if (data.cells) return data.cells.map(c => richTextToPlain(c)).join(' | ');
  return '';
}

function truncate(str, n = 70) {
  return str.length > n ? str.slice(0, n) + '…' : str;
}

// ── Recursive block fetcher ───────────────────────────────────────────────────

async function fetchBlocks(blockId) {
  const blocks = [];
  let cursor;
  do {
    const res = await notion.blocks.children.list({
      block_id: blockId,
      page_size: 100,
      start_cursor: cursor,
    });
    blocks.push(...res.results);
    cursor = res.has_more ? res.next_cursor : undefined;
  } while (cursor);

  for (const block of blocks) {
    if (block.has_children) {
      block._children = await fetchBlocks(block.id);
    }
  }
  return blocks;
}

// ── Tree printer ──────────────────────────────────────────────────────────────

const issues = [];
const typeCounts = {};

function printBlock(block, depth = 0) {
  const pad = '  '.repeat(depth);
  const type = block.type;
  const mapping = BLOCK_MAP[type];

  typeCounts[type] = (typeCounts[type] || 0) + 1;

  const text = truncate(blockText(block));
  const textPart = text ? `  "${text}"` : '';

  if (!mapping) {
    console.log(`${pad}⚠️  [${type}] → UNKNOWN${textPart}`);
    issues.push({ type: 'unknown_block', detail: type });
    return;
  }

  const icon = mapping.ok ? '✓' : '⚠';
  console.log(`${pad}${icon}  [${type}] → ${mapping.target}${textPart}`);

  // Per-block detail
  if (type === 'image') {
    const img = block.image;
    const urlType = img.type; // 'file' or 'external'
    const url = urlType === 'file' ? img.file?.url : img.external?.url;
    const expires = img.file?.expiry_time;
    console.log(`${pad}     📎 type: ${urlType}`);
    if (url) console.log(`${pad}     📎 url: ${truncate(url, 90)}`);
    if (expires) console.log(`${pad}     ⏱  expires: ${expires}`);
    issues.push({ type: 'image', detail: urlType === 'file' ? 'signed S3' : `external: ${url}` });
  }

  if (type === 'video' || type === 'embed' || type === 'audio') {
    const data = block[type];
    const url = data.type === 'external' ? data.external?.url : data.file?.url;
    console.log(`${pad}     📎 url: ${truncate(url || 'none', 90)}`);
    if (data.type === 'file') issues.push({ type, detail: 'hosted file — needs Supabase upload' });
    else issues.push({ type, detail: `external URL: ${url}` });
  }

  if (type === 'link_to_page') {
    const target = block.link_to_page;
    console.log(`${pad}     🔗 → ${target.type}: ${target[target.type]}`);
    issues.push({ type: 'link_to_page', detail: `${target.type}: ${target[target.type]}` });
  }

  if (type === 'child_page') {
    const title = block.child_page?.title || '(untitled)';
    console.log(`${pad}     📄 title: ${title}`);
    issues.push({ type: 'child_page', detail: title });
  }

  if (type === 'heading_4') {
    issues.push({ type: 'heading_4', detail: truncate(text) });
  }

  if (type === 'callout') {
    const icon2 = block.callout?.icon;
    const emoji = icon2?.type === 'emoji' ? icon2.emoji : '(no icon)';
    console.log(`${pad}     💬 icon: ${emoji}`);
    // Check if any direct children are headings
    const headingChild = block._children?.find(c => c.type.startsWith('heading'));
    if (headingChild) {
      console.log(`${pad}     ⚠️  contains heading child [${headingChild.type}] — nested block type`);
      issues.push({ type: 'callout_with_heading_child', detail: `"${truncate(blockText(headingChild))}"` });
    }
  }

  if (type === 'column_list') {
    const colCount = block._children?.length || 0;
    console.log(`${pad}     📐 ${colCount} columns — will be flattened`);
    issues.push({ type: 'column_list', detail: `${colCount} columns` });
  }

  if (block._children?.length) {
    for (const child of block._children) {
      printBlock(child, depth + 1);
    }
  }
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  let input = process.argv[2];
  if (!input) {
    console.error('\nUsage: node scripts/notion-dryrun.mjs <PAGE_URL_OR_ID>\n');
    console.error('Example:');
    console.error('  node scripts/notion-dryrun.mjs https://www.notion.so/Shift-2-a20b9201c0d44584ae20e2d7ef427602');
    console.error('  node scripts/notion-dryrun.mjs a20b9201c0d44584ae20e2d7ef427602\n');
    process.exit(1);
  }

  // Extract 32-char hex ID from URL if needed (with or without dashes)
  const match = input.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i)
    || input.match(/([0-9a-f]{32})/i);
  const pageId = match ? match[1] : input;

  console.log(`\n🔍  Fetching page: ${pageId}`);

  try {
    const page = await notion.pages.retrieve({ page_id: pageId });

    // Extract title from any title-type property
    let title = '(untitled)';
    for (const prop of Object.values(page.properties || {})) {
      if (prop.type === 'title' && prop.title?.length) {
        title = richTextToPlain(prop.title);
        break;
      }
    }

    console.log(`📄  Title: "${title}"`);
    console.log(`    Last edited: ${page.last_edited_time}`);
    console.log(`    Notion URL:  ${page.url}\n`);

    console.log('─── Block Tree ───────────────────────────────────────────────────────\n');
    const blocks = await fetchBlocks(pageId);
    for (const block of blocks) {
      printBlock(block, 0);
    }

    // ── Summary ──────────────────────────────────────────────────────────────
    const totalBlocks = Object.values(typeCounts).reduce((a, b) => a + b, 0);

    console.log('\n─── Block Type Summary ───────────────────────────────────────────────\n');
    const sorted = Object.entries(typeCounts).sort((a, b) => b[1] - a[1]);
    for (const [type, count] of sorted) {
      const mapping = BLOCK_MAP[type];
      const flag = !mapping ? '❓' : mapping.ok ? '✓ ' : '⚠️';
      const target = mapping ? mapping.target : 'UNKNOWN';
      console.log(`  ${flag}  ${type.padEnd(22)} ×${String(count).padStart(3)}   →  ${target}`);
    }

    console.log('\n─── Migration Issues ─────────────────────────────────────────────────\n');

    const byType = {};
    for (const issue of issues) {
      byType[issue.type] = byType[issue.type] || [];
      byType[issue.type].push(issue.detail);
    }

    if (Object.keys(byType).length === 0) {
      console.log('  ✅  No issues — clean migration');
    } else {
      for (const [type, details] of Object.entries(byType)) {
        const mapping = BLOCK_MAP[type];
        const message = mapping?.issue || `Unknown block type: ${type}`;
        console.log(`\n  ⚠️  ${type} (${details.length})`);
        console.log(`     Action: ${message}`);
        if (details.length <= 5) {
          for (const d of details) console.log(`       · ${d}`);
        } else {
          for (const d of details.slice(0, 3)) console.log(`       · ${d}`);
          console.log(`       · … and ${details.length - 3} more`);
        }
      }
    }

    console.log('\n─── Totals ───────────────────────────────────────────────────────────\n');
    console.log(`  Total blocks   : ${totalBlocks}`);
    console.log(`  Unique types   : ${Object.keys(typeCounts).length}`);
    console.log(`  Images         : ${typeCounts.image || 0}  (each needs a Supabase Storage upload)`);
    console.log(`  Internal links : ${typeCounts.link_to_page || 0}  (each needs resolution to in-app ID)`);
    console.log(`  Child pages    : ${typeCounts.child_page || 0}`);
    console.log(`  Issues total   : ${issues.length}\n`);

  } catch (err) {
    if (err.code === 'object_not_found') {
      console.error('\n❌  Page not found. Two possible reasons:');
      console.error('    1. The page ID is wrong');
      console.error('    2. The Notion integration has not been connected to this page');
      console.error('       → Open the page in Notion → "..." → "Connect to" → your integration\n');
    } else if (err.code === 'unauthorized') {
      console.error('\n❌  Unauthorized. Check your NOTION_TOKEN in .env\n');
    } else {
      console.error('\n❌  Error:', err.message, '\n');
    }
    process.exit(1);
  }
}

main();

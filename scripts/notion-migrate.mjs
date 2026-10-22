/**
 * notion-migrate.mjs
 *
 * Three-phase migration: Notion SOPs → Supabase
 *
 * Phase 1 — Seed categories      (idempotent, safe to re-run)
 * Phase 2 — Content migration    (checkpoint-safe, resumes after crash)
 * Phase 3 — Resolve cross-SOP links (replaces notionPageId placeholders with sopIds)
 *
 * Prerequisites:
 *   - Apply supabase/migrations/009_sop_tables.sql to Supabase
 *   - Create 'sop-media' bucket in Supabase Storage (public)
 *   - Review notion-category-map.json (run generate-category-map.mjs first)
 *   - .env must include:
 *       NOTION_TOKEN=...
 *       SUPABASE_URL=...
 *       SUPABASE_SECRET_KEY=...
 *
 * Run:
 *   node scripts/notion-migrate.mjs
 *
 * To skip a phase:
 *   SKIP_PHASE1=1 node scripts/notion-migrate.mjs
 *   SKIP_PHASE2=1 node scripts/notion-migrate.mjs
 *   SKIP_PHASE3=1 node scripts/notion-migrate.mjs
 *
 * To do a dry run (no Supabase writes, prints what would happen):
 *   DRY_RUN=1 node scripts/notion-migrate.mjs
 */

import { Client as NotionClient } from '@notionhq/client';
import { createClient } from '@supabase/supabase-js';
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createHash, randomUUID } from 'crypto';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

// ── Config ─────────────────────────────────────────────────────────────────────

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

const DRY_RUN     = process.env.DRY_RUN === '1';
const SKIP_PHASE1 = process.env.SKIP_PHASE1 === '1';
const SKIP_PHASE2 = process.env.SKIP_PHASE2 === '1';
const SKIP_PHASE3 = process.env.SKIP_PHASE3 === '1';

const NOTION_TOKEN         = process.env.NOTION_TOKEN;
const SUPABASE_URL         = process.env.SUPABASE_URL;
const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY;
const NOTION_DELAY_MS      = 220; // between Notion API calls

if (!NOTION_TOKEN) { console.error('❌ NOTION_TOKEN not set'); process.exit(1); }
if (!DRY_RUN && (!SUPABASE_URL || !SUPABASE_SECRET_KEY)) {
  console.error('❌ SUPABASE_URL or SUPABASE_SECRET_KEY not set');
  process.exit(1);
}

const notion   = new NotionClient({ auth: NOTION_TOKEN });
const supabase = DRY_RUN ? null : createClient(SUPABASE_URL, SUPABASE_SECRET_KEY);

const STORAGE_BUCKET = 'sop-media';
const CHECKPOINT_FILE = resolve(ROOT, 'migration-checkpoint.json');

// ── Folder → location/position assignments ─────────────────────────────────────

const FOLDER_ASSIGNMENTS = {
  'All locations':               { locations: ['GT', 'NW', 'VD', 'LG', 'NT'], position: 'all' },
  'NW':                          { locations: ['NW'],               position: 'all' },
  'VD':                          { locations: ['VD'],               position: 'all' },
  'GT':                          { locations: ['GT'],               position: 'all' },
  'LG':                          { locations: ['LG'],               position: 'all' },
  'VD & GT':                     { locations: ['VD', 'GT'],         position: 'all' },
  'NW, VD, LG':                  { locations: ['NW', 'VD', 'LG'],   position: 'all' },
  'NW & VD':                     { locations: ['NW', 'VD'],         position: 'all' },
  'GT & NT':                     { locations: ['GT', 'NT'],         position: 'all' },
  'GT, NT,LG,NW':                { locations: ['GT', 'NT', 'LG', 'NW'], position: 'all' },
  'GT, LG, NT':                  { locations: ['GT', 'LG', 'NT'],   position: 'all' },
  'LG, NT, VD, NW':              { locations: ['LG', 'NT', 'VD', 'NW'], position: 'all' },
  'GT & NT BAR Position only':   { locations: ['GT', 'NT'],         position: 'bar' },
};

// ── Checkpoint ─────────────────────────────────────────────────────────────────

function loadCheckpoint() {
  if (!existsSync(CHECKPOINT_FILE)) {
    return { completedPageIds: [], sopIds: {}, categoryIds: {}, versionIds: {} };
  }
  return JSON.parse(readFileSync(CHECKPOINT_FILE, 'utf-8'));
}

function saveCheckpoint(cp) {
  writeFileSync(CHECKPOINT_FILE, JSON.stringify(cp, null, 2));
}

// ── Notion helpers ─────────────────────────────────────────────────────────────

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function fetchChildren(blockId) {
  const results = [];
  let cursor;
  do {
    await sleep(NOTION_DELAY_MS);
    const res = await notion.blocks.children.list({ block_id: blockId, page_size: 100, start_cursor: cursor });
    results.push(...res.results);
    cursor = res.has_more ? res.next_cursor : undefined;
  } while (cursor);
  return results;
}

async function fetchBlockTree(blockId) {
  const blocks = await fetchChildren(blockId);
  for (const block of blocks) {
    if (block.has_children) {
      block._children = await fetchBlockTree(block.id);
    }
  }
  return blocks;
}

async function fetchPageTitle(pageId) {
  try {
    await sleep(NOTION_DELAY_MS);
    const page = await notion.pages.retrieve({ page_id: pageId });
    for (const prop of Object.values(page.properties || {})) {
      if (prop.type === 'title' && prop.title?.length) {
        return prop.title.map(t => t.plain_text).join('').trim();
      }
    }
  } catch { /* ignore */ }
  return null;
}

// ── Media upload ───────────────────────────────────────────────────────────────

async function downloadAndUpload(notionUrl, blockId, ext) {
  if (DRY_RUN) return `https://DRY_RUN/${blockId}.${ext}`;

  const response = await fetch(notionUrl);
  if (!response.ok) throw new Error(`Download failed: ${response.status} ${notionUrl.slice(0, 80)}`);

  const buffer = Buffer.from(await response.arrayBuffer());
  const sizeMB = (buffer.length / 1024 / 1024).toFixed(1);
  const contentType = response.headers.get('content-type') || `application/${ext}`;
  const filename = `${blockId}.${ext}`;

  const { error } = await supabase.storage.from(STORAGE_BUCKET).upload(filename, buffer, {
    contentType,
    upsert: true,
  });

  if (error) {
    if (error.message?.includes('maximum allowed size') || error.statusCode === '413') {
      // Log oversized file and return empty URL — admin can replace manually
      console.warn(`\n     ⚠️  File too large (${sizeMB} MB), skipped: ${blockId}.${ext}`);
      const logPath = resolve(ROOT, 'migration-skipped-files.log');
      const { appendFileSync } = await import('fs');
      appendFileSync(logPath, `OVERSIZED: ${blockId}.${ext}  ${sizeMB}MB  ${notionUrl.slice(0, 120)}\n`);
      return '';
    }
    throw new Error(`Storage upload failed: ${error.message}`);
  }

  const { data: { publicUrl } } = supabase.storage.from(STORAGE_BUCKET).getPublicUrl(filename);
  return publicUrl;
}

function guessExt(url = '', fallback = 'bin') {
  const m = url.match(/\.(jpg|jpeg|png|gif|webp|mp4|mov|webm|mp3|ogg|wav|pdf)(\?|$)/i);
  return m ? m[1].toLowerCase() : fallback;
}

// ── BlockNote transform ────────────────────────────────────────────────────────

const NOTION_COLORS = {
  default: 'default', gray: 'gray', gray_background: 'gray',
  brown: 'brown', brown_background: 'brown',
  orange: 'orange', orange_background: 'orange',
  yellow: 'yellow', yellow_background: 'yellow',
  green: 'green', green_background: 'green',
  blue: 'blue', blue_background: 'blue',
  purple: 'purple', purple_background: 'purple',
  pink: 'pink', pink_background: 'pink',
  red: 'red', red_background: 'red',
};

function mapColor(notionColor) {
  return NOTION_COLORS[notionColor] || 'default';
}

function newId() { return randomUUID(); }

function buildStyles(annotations = {}) {
  const s = {};
  if (annotations.bold)          s.bold = true;
  if (annotations.italic)        s.italic = true;
  if (annotations.underline)     s.underline = true;
  if (annotations.strikethrough) s.strike = true;
  if (annotations.code)          s.code = true;
  return s;
}

function transformRichText(richText = []) {
  return richText.map(seg => {
    const styles = buildStyles(seg.annotations);
    if (seg.href) {
      return { type: 'link', href: seg.href, content: [{ type: 'text', text: seg.plain_text, styles }] };
    }
    return { type: 'text', text: seg.plain_text, styles };
  });
}

// Returns an array of BlockNote blocks (some Notion blocks expand to multiple)
async function transformBlock(block) {
  const type = block.type;

  switch (type) {
    case 'paragraph':
      return [{
        id: newId(), type: 'paragraph',
        props: { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' },
        content: transformRichText(block.paragraph.rich_text),
        children: [],
      }];

    case 'heading_1':
    case 'heading_2':
    case 'heading_3': {
      const level = parseInt(type.slice(-1));
      return [{
        id: newId(), type: 'heading',
        props: { level, textColor: 'default', backgroundColor: 'default', textAlignment: 'left' },
        content: transformRichText(block[type].rich_text),
        children: [],
      }];
    }

    case 'heading_4':
      return [{
        id: newId(), type: 'heading',
        props: { level: 3, textColor: 'default', backgroundColor: 'default', textAlignment: 'left' },
        content: transformRichText(block.heading_4.rich_text),
        children: [],
      }];

    case 'bulleted_list_item':
      return [{
        id: newId(), type: 'bulletListItem',
        props: { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' },
        content: transformRichText(block.bulleted_list_item.rich_text),
        children: block._children ? await transformBlocks(block._children) : [],
      }];

    case 'numbered_list_item':
      return [{
        id: newId(), type: 'numberedListItem',
        props: { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' },
        content: transformRichText(block.numbered_list_item.rich_text),
        children: block._children ? await transformBlocks(block._children) : [],
      }];

    case 'to_do':
      return [{
        id: newId(), type: 'checkListItem',
        props: { checked: block.to_do.checked || false, textColor: 'default', backgroundColor: 'default', textAlignment: 'left' },
        content: transformRichText(block.to_do.rich_text),
        children: block._children ? await transformBlocks(block._children) : [],
      }];

    case 'toggle':
      return [{
        id: newId(), type: 'toggle',
        props: { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' },
        content: transformRichText(block.toggle.rich_text),
        children: block._children ? await transformBlocks(block._children) : [],
      }];

    case 'callout': {
      const icon = block.callout.icon;
      const emoji = icon?.type === 'emoji' ? icon.emoji : '💡';
      return [{
        id: newId(), type: 'callout',
        props: { emoji, backgroundColor: mapColor(block.callout.color || 'default'), textColor: 'default', textAlignment: 'left' },
        content: transformRichText(block.callout.rich_text),
        children: block._children ? await transformBlocks(block._children) : [],
      }];
    }

    case 'quote':
      return [{
        id: newId(), type: 'quote',
        props: { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' },
        content: transformRichText(block.quote.rich_text),
        children: block._children ? await transformBlocks(block._children) : [],
      }];

    case 'divider':
      return [{ id: newId(), type: 'horizontalRule', props: {}, content: [], children: [] }];

    case 'code':
      return [{
        id: newId(), type: 'codeBlock',
        props: { language: block.code.language || 'text' },
        content: [{ type: 'text', text: block.code.rich_text.map(t => t.plain_text).join(''), styles: {} }],
        children: [],
      }];

    case 'image': {
      let url = '';
      if (block.image.type === 'file') {
        const ext = guessExt(block.image.file.url, 'jpg');
        url = await downloadAndUpload(block.image.file.url, block.id, ext);
      } else {
        url = block.image.external?.url || '';
      }
      const caption = (block.image.caption || []).map(t => t.plain_text).join('');
      return [{ id: newId(), type: 'image', props: { url, caption, name: '' }, content: [], children: [] }];
    }

    case 'video': {
      let url = '';
      if (block.video.type === 'file') {
        const ext = guessExt(block.video.file.url, 'mp4');
        url = await downloadAndUpload(block.video.file.url, block.id, ext);
      } else {
        url = block.video.external?.url || '';
      }
      const caption = (block.video.caption || []).map(t => t.plain_text).join('');
      return [{ id: newId(), type: 'video', props: { url, caption, name: '' }, content: [], children: [] }];
    }

    case 'audio': {
      let url = '';
      if (block.audio.type === 'file') {
        const ext = guessExt(block.audio.file.url, 'mp3');
        url = await downloadAndUpload(block.audio.file.url, block.id, ext);
      } else {
        url = block.audio.external?.url || '';
      }
      const caption = (block.audio.caption || []).map(t => t.plain_text).join('');
      return [{ id: newId(), type: 'audio', props: { url, caption, name: '' }, content: [], children: [] }];
    }

    case 'table': {
      if (!block._children?.length) return [];
      const rows = block._children
        .filter(r => r.type === 'table_row')
        .map(row => ({
          cells: (row.table_row.cells || []).map(cell => transformRichText(cell)),
        }));
      return [{ id: newId(), type: 'table', props: {}, content: { type: 'tableContent', rows }, children: [] }];
    }

    case 'table_row':
      // Handled inside 'table' above — skip if encountered standalone
      return [];

    case 'link_to_page': {
      // Placeholder cross-SOP link — sopId resolved in Phase 3
      const target = block.link_to_page;
      const pageId = target.page_id || target.database_id || '';
      return [{
        id: newId(), type: 'paragraph',
        props: { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' },
        content: [{ type: 'sop-link', props: { notionPageId: pageId, sopId: null, title: null } }],
        children: [],
      }];
    }

    case 'child_page': {
      // Embed a cross-SOP link to the sub-page (resolved in Phase 3)
      const title = block.child_page?.title || '';
      return [{
        id: newId(), type: 'paragraph',
        props: { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' },
        content: [{ type: 'sop-link', props: { notionPageId: block.id, sopId: null, title } }],
        children: [],
      }];
    }

    case 'column_list': {
      // Flatten all columns into a sequential block flow
      if (!block._children?.length) return [];
      const flattened = [];
      for (const column of block._children) {
        if (column._children?.length) {
          flattened.push(...await transformBlocks(column._children));
        }
      }
      return flattened;
    }

    case 'column':
      // Handled inside column_list
      return block._children ? await transformBlocks(block._children) : [];

    case 'synced_block':
      // Pull content, discard sync metadata
      return block._children ? await transformBlocks(block._children) : [];

    case 'bookmark': {
      const url = block.bookmark?.url || '';
      const captionText = (block.bookmark?.caption || []).map(t => t.plain_text).join('') || url;
      if (!url) return [];
      return [{
        id: newId(), type: 'paragraph',
        props: { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' },
        content: [{ type: 'link', href: url, content: [{ type: 'text', text: captionText, styles: {} }] }],
        children: [],
      }];
    }

    case 'embed': {
      const url = block.embed?.url || '';
      if (!url) return [];
      return [{
        id: newId(), type: 'paragraph',
        props: { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' },
        content: [{ type: 'link', href: url, content: [{ type: 'text', text: url, styles: {} }] }],
        children: [],
      }];
    }

    case 'pdf': {
      const pdf = block.pdf;
      const url = pdf.type === 'file' ? pdf.file?.url : pdf.external?.url;
      const caption = (pdf.caption || []).map(t => t.plain_text).join('') || 'PDF Document';
      if (!url) return [];
      return [{
        id: newId(), type: 'paragraph',
        props: { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' },
        content: [{ type: 'link', href: url, content: [{ type: 'text', text: caption, styles: {} }] }],
        children: [],
      }];
    }

    case 'file': {
      const url = block.file?.type === 'file' ? block.file.file?.url : block.file?.external?.url;
      const name = (block.file?.caption || []).map(t => t.plain_text).join('') || 'Attachment';
      if (!url) return [];
      return [{
        id: newId(), type: 'paragraph',
        props: { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' },
        content: [{ type: 'link', href: url, content: [{ type: 'text', text: name, styles: {} }] }],
        children: [],
      }];
    }

    case 'table_of_contents':
    case 'breadcrumb':
      // Skip — app generates its own TOC
      return [];

    case 'child_database':
    case 'template':
    case 'unsupported':
      return [];

    default:
      console.warn(`  ⚠️  Unknown block type: ${type} — skipped`);
      return [];
  }
}

async function transformBlocks(blocks) {
  const result = [];
  for (const block of blocks) {
    const transformed = await transformBlock(block);
    result.push(...transformed);
  }
  return result;
}

// ── Title helpers ──────────────────────────────────────────────────────────────

function cleanTitle(raw) {
  return raw.replace(/\s*\(\d+\)\s*$/, '').trim();
}

function hashContent(content) {
  return createHash('sha256').update(JSON.stringify(content)).digest('hex');
}

// ── Walk BlockNote content for sop-link placeholders ──────────────────────────

function collectSopLinks(blocks, links = []) {
  for (const block of blocks) {
    if (block.content && Array.isArray(block.content)) {
      for (const inline of block.content) {
        if (inline.type === 'sop-link' && inline.props?.notionPageId) {
          links.push(inline);
        }
      }
    } else if (block.content?.rows) {
      for (const row of block.content.rows) {
        for (const cell of row.cells) {
          for (const inline of cell) {
            if (inline.type === 'sop-link' && inline.props?.notionPageId) {
              links.push(inline);
            }
          }
        }
      }
    }
    if (block.children?.length) {
      collectSopLinks(block.children, links);
    }
  }
  return links;
}

function resolveSopLinks(blocks, pageToSopId) {
  function resolveInlines(inlines) {
    return inlines.map(inline => {
      if (inline.type === 'sop-link' && inline.props?.notionPageId) {
        const sopId = pageToSopId[inline.props.notionPageId];
        return { ...inline, props: { ...inline.props, sopId: sopId || null } };
      }
      return inline;
    });
  }

  return blocks.map(block => {
    const updated = { ...block };
    if (Array.isArray(block.content)) {
      updated.content = resolveInlines(block.content);
    } else if (block.content?.rows) {
      updated.content = {
        ...block.content,
        rows: block.content.rows.map(row => ({
          cells: row.cells.map(cell => resolveInlines(cell)),
        })),
      };
    }
    if (block.children?.length) {
      updated.children = resolveSopLinks(block.children, pageToSopId);
    }
    return updated;
  });
}

// ── Phase 1: Seed categories ───────────────────────────────────────────────────

async function seedCategories(categoryMap, checkpoint) {
  const CATEGORIES = categoryMap.categories;
  const categoryIds = { ...checkpoint.categoryIds };

  console.log('\n── Phase 1: Seeding sop_categories ──\n');

  for (const name of CATEGORIES) {
    if (DRY_RUN) {
      const id = `dry-run-${randomUUID()}`;
      categoryIds[name] = id;
      console.log(`  [DRY RUN] Would insert: ${name}`);
      continue;
    }

    // Always verify against DB (never trust checkpoint for categories — avoids stale dry-run IDs)
    const { data: existing } = await supabase
      .from('sop_categories')
      .select('id')
      .eq('name', name)
      .maybeSingle();

    if (existing) {
      categoryIds[name] = existing.id;
      console.log(`  ✓ (existing) ${name}`);
      continue;
    }

    const { data, error } = await supabase
      .from('sop_categories')
      .insert({ name, position: CATEGORIES.indexOf(name) })
      .select('id')
      .single();

    if (error) throw new Error(`Category seed failed for "${name}": ${error.message}`);
    categoryIds[name] = data.id;
    console.log(`  ✓ ${name}  (${data.id})`);
  }

  if (!DRY_RUN) {
    checkpoint.categoryIds = categoryIds;
    saveCheckpoint(checkpoint);
  }
  return categoryIds;
}

// ── Phase 2: Content migration ────────────────────────────────────────────────

async function migratePages(categoryMap, titlesData, categoryIds, checkpoint) {
  console.log('\n── Phase 2: Content migration ──\n');

  // Build a lookup of notionPageId → category map entry
  const pageMap = {};
  for (const sop of categoryMap.sops) {
    pageMap[sop.id] = sop;
  }

  // Build version groups: normalize title → pages (from exact version groups + unique pages)
  // Each group becomes one `sops` row with N `sop_versions`
  const groups = [];

  // Exact version groups (same title, different folders)
  for (const group of titlesData.versionGroups.exact) {
    const validPages = group.pages.filter(p => {
      const entry = pageMap[p.id];
      return entry && !entry.skip;
    });
    if (validPages.length === 0) continue;
    groups.push({
      title: cleanTitle(validPages[0].title),
      pages: validPages.map(p => ({ id: p.id, folder: p.folder, rawTitle: p.title })),
    });
  }

  // Collect all IDs in groups
  const groupedIds = new Set(groups.flatMap(g => g.pages.map(p => p.id)));

  // Unique pages (not in any version group)
  for (const folder of titlesData.folders) {
    for (const page of folder.pages) {
      if (groupedIds.has(page.id)) continue;
      const entry = pageMap[page.id];
      if (!entry || entry.skip) continue;
      groups.push({
        title: cleanTitle(page.title),
        pages: [{ id: page.id, folder: folder.folder, rawTitle: page.title }],
      });
    }
  }

  console.log(`  ${groups.length} SOP groups to migrate\n`);
  let migratedCount = 0;
  let skippedCount = 0;

  for (const group of groups) {
    const sopTitle = group.title;

    // Get category from the first non-skipped page's entry
    let categoryId = null;
    for (const p of group.pages) {
      const entry = pageMap[p.id];
      if (entry?.category && categoryIds[entry.category]) {
        categoryId = categoryIds[entry.category];
        break;
      }
    }

    // Create or reuse SOP row
    let sopId = checkpoint.sopIds[sopTitle];

    if (!sopId) {
      if (DRY_RUN) {
        sopId = `dry-run-sop-${randomUUID()}`;
        console.log(`  [DRY RUN] Create SOP: "${sopTitle}"  cat=${group.pages[0] && categoryIds ? 'assigned' : 'none'}`);
      } else {
        const { data, error } = await supabase
          .from('sops')
          .insert({ title: sopTitle, category_id: categoryId })
          .select('id')
          .single();
        if (error) throw new Error(`SOP insert failed for "${sopTitle}": ${error.message}`);
        sopId = data.id;
      }
      if (!DRY_RUN) {
        checkpoint.sopIds[sopTitle] = sopId;
        saveCheckpoint(checkpoint);
      }
    }

    // Migrate each page in the group as a version
    for (const pageRef of group.pages) {
      const { id: pageId, folder, rawTitle } = pageRef;

      if (checkpoint.completedPageIds.includes(pageId)) {
        console.log(`  ⏭  skip (checkpoint) "${rawTitle}"`);
        skippedCount++;
        continue;
      }

      const versionName = group.pages.length === 1 ? folder : folder;
      const titleTrunc = rawTitle.slice(0, 50).padEnd(50);
      process.stdout.write(`  → "${titleTrunc}" `);

      try {
        // Fetch blocks (rate-limited inside fetchBlockTree)
        const blocks = await fetchBlockTree(pageId);

        // Transform to BlockNote JSON (includes media upload)
        const content = await transformBlocks(blocks);
        const contentHash = hashContent(content);

        if (DRY_RUN) {
          console.log(`[DRY RUN] ${content.length} blocks`);
        } else {
          // Create version
          const { data: versionData, error: vErr } = await supabase
            .from('sop_versions')
            .insert({
              sop_id: sopId,
              name: versionName,
              content,
              content_hash: contentHash,
              notion_page_id: pageId,
            })
            .select('id')
            .single();

          if (vErr) throw new Error(`Version insert failed: ${vErr.message}`);
          const versionId = versionData.id;

          // Create location assignments
          const assignment = FOLDER_ASSIGNMENTS[folder];
          if (assignment) {
            const assignmentRows = assignment.locations.map(loc => ({
              sop_id: sopId,
              sop_version_id: versionId,
              location: loc,
              position: assignment.position,
            }));
            const { error: aErr } = await supabase
              .from('sop_version_assignments')
              .upsert(assignmentRows, { onConflict: 'sop_id,location,position', ignoreDuplicates: true });
            if (aErr) console.warn(`  ⚠️  assignment warning: ${aErr.message}`);
          }

          checkpoint.versionIds[pageId] = { versionId, sopId };
          console.log(`✓ (${content.length} blocks)`);
        }

        if (!DRY_RUN) {
          checkpoint.completedPageIds.push(pageId);
          saveCheckpoint(checkpoint);
        }
        migratedCount++;

      } catch (err) {
        console.log(`\n  ❌ FAILED: ${err.message}`);
        console.log('     Checkpoint saved. Re-run to resume from this page.\n');
        saveCheckpoint(checkpoint);
        throw err;
      }
    }
  }

  console.log(`\n  Done: ${migratedCount} migrated, ${skippedCount} skipped (already done)\n`);
}

// ── Phase 3: Resolve cross-SOP links ──────────────────────────────────────────

async function resolveCrossLinks(checkpoint) {
  console.log('── Phase 3: Resolving cross-SOP link placeholders ──\n');

  if (DRY_RUN) {
    console.log('  [DRY RUN] Would resolve sop-link placeholders in all versions\n');
    return;
  }

  // Build notionPageId → sopId map
  const pageToSopId = {};
  for (const [pageId, { sopId }] of Object.entries(checkpoint.versionIds)) {
    pageToSopId[pageId] = sopId;
  }

  if (Object.keys(pageToSopId).length === 0) {
    console.log('  No version IDs in checkpoint — run Phase 2 first\n');
    return;
  }

  // Fetch all versions that contain sop-link placeholders
  const { data: versions, error } = await supabase
    .from('sop_versions')
    .select('id, content');

  if (error) throw new Error(`Failed to fetch versions: ${error.message}`);

  let resolvedCount = 0;
  let updatedVersions = 0;

  for (const version of versions) {
    const links = collectSopLinks(version.content || []);
    const unresolvedLinks = links.filter(l => l.props?.notionPageId && !l.props?.sopId);

    if (unresolvedLinks.length === 0) continue;

    // Resolve titles for links that will have sopId set
    for (const link of unresolvedLinks) {
      const sopId = pageToSopId[link.props.notionPageId];
      if (!sopId) {
        // Fetch title directly from Notion as fallback
        const title = await fetchPageTitle(link.props.notionPageId);
        link.props.title = title || '(deleted page)';
      }
    }

    const resolvedContent = resolveSopLinks(version.content, pageToSopId);
    const newHash = hashContent(resolvedContent);

    const { error: updateErr } = await supabase
      .from('sop_versions')
      .update({ content: resolvedContent, content_hash: newHash })
      .eq('id', version.id);

    if (updateErr) {
      console.warn(`  ⚠️  Failed to update version ${version.id}: ${updateErr.message}`);
    } else {
      resolvedCount += unresolvedLinks.length;
      updatedVersions++;
    }
  }

  console.log(`  Resolved ${resolvedCount} links across ${updatedVersions} versions\n`);
}

// ── Main ───────────────────────────────────────────────────────────────────────

async function main() {
  console.log('\n' + '═'.repeat(60));
  console.log(` Kozak SOP Migration${DRY_RUN ? ' [DRY RUN]' : ''}`);
  console.log('═'.repeat(60) + '\n');

  const categoryMap = JSON.parse(readFileSync(resolve(ROOT, 'notion-category-map.json'), 'utf-8'));
  const titlesData = JSON.parse(readFileSync(resolve(ROOT, 'notion-scan-titles.json'), 'utf-8'));
  const checkpoint = loadCheckpoint();

  console.log(`  Category map : ${categoryMap.sops.length} SOPs  (${categoryMap.skipped.length} skipped)`);
  console.log(`  Checkpoint   : ${checkpoint.completedPageIds.length} pages already done`);
  console.log(`  Dry run      : ${DRY_RUN ? 'YES — no writes' : 'no'}\n`);

  let categoryIds = checkpoint.categoryIds;

  if (!SKIP_PHASE1) {
    categoryIds = await seedCategories(categoryMap, checkpoint);
  } else {
    console.log('── Phase 1: SKIPPED ──\n');
  }

  if (!SKIP_PHASE2) {
    await migratePages(categoryMap, titlesData, categoryIds, checkpoint);
  } else {
    console.log('── Phase 2: SKIPPED ──\n');
  }

  if (!SKIP_PHASE3) {
    await resolveCrossLinks(checkpoint);
  } else {
    console.log('── Phase 3: SKIPPED ──\n');
  }

  console.log('═'.repeat(60));
  console.log(' Migration complete');
  console.log('═'.repeat(60) + '\n');
}

main().catch(err => {
  console.error('\n❌ Fatal error:', err.message);
  console.error('   Checkpoint saved — re-run to resume.\n');
  process.exit(1);
});

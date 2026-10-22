/**
 * generate-category-map.mjs
 *
 * Reads notion-scan-titles.json and generates notion-category-map.json —
 * an editable mapping of every SOP title to a category and optional subcategory.
 *
 * Auto-assigns categories via keyword matching. Review and edit the output JSON
 * before running the migration. The migration script reads this file.
 *
 * Run:
 *   node scripts/generate-category-map.mjs
 */

import { readFileSync, writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

// ── SOP categories (11 top-level) ─────────────────────────────────────────────
//
// Each category can optionally have subcategories (strings).
// The migration script stores category_id from the sop_categories table,
// populated by the seed step that reads this structure.

const CATEGORIES = [
  'Employment & Workplace Basics',
  'Health, Safety & Emergency',
  'Product & Menu Knowledge',
  'Guest Experience & Service Standards',
  'Beverage & Liquor Service',
  'Payments & Cash Handling',
  'Delivery & Takeout',
  'Operations & Equipment',
  'Cleaning & Sanitation',
  'Opening & Closing',
  'Role Duties',        // position-specific core responsibilities
];

// ── Keyword rules (first match wins, order matters) ───────────────────────────

const CATEGORY_RULES = [
  {
    category: 'Opening & Closing',
    terms: ['opening', 'closing', 'open procedure', 'close procedure', 'alarm', 'lock up', 'lock-up', 'end of day', 'start of day', 'morning', 'night shift end'],
  },
  {
    category: 'Health, Safety & Emergency',
    terms: ['fire', 'emergency', 'first aid', 'aed', 'defibrillat', 'safety', 'allerg', 'gluten', 'vegan', 'sick', 'illness', 'injury', 'accident', 'hazard', 'fall', 'spill', 'evacuat', 'mouse trap', 'pest'],
  },
  {
    category: 'Cleaning & Sanitation',
    terms: ['clean', 'sanitiz', 'sanitise', 'dishwash', 'dish wash', 'ice machine', 'hygiene', 'mop', 'scrub', 'wipe', 'degrease', 'blue chair'],
  },
  {
    category: 'Beverage & Liquor Service',
    terms: ['cocktail', 'bartend', 'spirits', 'liquor', 'beer', 'wine', 'keg', 'draft', 'draught', 'mulled', 'infus', 'syrup', 'shrub', 'lemonade', 'soda', 'coffee', 'espresso', 'latte', 'cappuccino', 'milk steam', 'brew', 'bar SOP', 'prep mix', 'prep recipe', 'house-made', 'housemade'],
  },
  {
    category: 'Payments & Cash Handling',
    terms: ['payment', 'cash', 'refund', 'checkout', 'counterfeit', 'tip', 'gift card', 'invoice', 'square', 'POS', 'declined', 'bills', 'receipt', 'salary', 'discount', 'promotion', 'loyalty', 'pre-order', 'preorder', 'split bill', 'void'],
  },
  {
    category: 'Delivery & Takeout',
    terms: ['delivery', 'takeout', 'take out', 'take-out', 'pack', 'deliverect', 'skip the dishes', 'doordash', 'uber eat', 'packaging', 'to-go', 'togo'],
  },
  {
    category: 'Product & Menu Knowledge',
    terms: ['sourdough', 'bread', 'cake', 'borsch', 'borscht', 'menu', 'product knowledge', 'USP', 'selling point', 'ingredient', 'allergen', 'recipe', 'food', 'dish', 'chicken kyiv', 'BB date', 'best before', 'weight', 'portion', 'temp check', 'temperature check', 'probe', 'garnish', 'cookie', 'pastry', 'soup', 'salad', 'sandwich'],
  },
  {
    category: 'Guest Experience & Service Standards',
    terms: ['guest', 'customer', 'first contact', 'last call', 'phone', 'complaint', 'feedback', 'service standard', 'etiquette', 'hand service', 'carry glass', 'carry glasses', 'seating', 'reservation', 'taxi', 'lost', 'dog', 'lost and found', 'lost & found', 'table turn', 'upsell', 'hospitality'],
  },
  {
    category: 'Operations & Equipment',
    terms: ['machine', 'printer', 'price gun', 'dispenser', 'slicer', 'equipment', 'vacuum', 'sealer', 'potato peeler', 'freezer', 'fridge', 'push operation', 'timer', 'inventory', 'order stock', 'stock', 'waste', 'schedule', 'rota', 'comms', 'communication', 'WhatsApp', 'label', 'margin edge', 'prep wizard'],
  },
  {
    category: 'Employment & Workplace Basics',
    terms: ['dress code', 'uniform', 'conduct', 'benefit', 'clock in', 'clock out', 'clocking', 'EI', 'employment insurance', 'performance', 'yellow card', 'history', 'kozak', 'manifesto', 'interview', 'onboarding', 'orientation', 'handbook', 'policy', 'HR', 'contract', 'probation', 'reference', 'break', 'overtime'],
  },
  // Role Duties is manual — can't reliably detect from title alone
];

// ── Title normalizer — strips Notion "(1)" import artifact ─────────────────────

function cleanTitle(raw) {
  return raw.replace(/\s*\(\d+\)\s*$/, '').trim();
}

// ── Auto-assign ────────────────────────────────────────────────────────────────

function suggestCategory(title) {
  const lower = title.toLowerCase();
  for (const rule of CATEGORY_RULES) {
    if (rule.terms.some(t => lower.includes(t.toLowerCase()))) {
      return { category: rule.category, confidence: 'auto' };
    }
  }
  return { category: 'NEEDS_REVIEW', confidence: 'needs_review' };
}

// ── Main ───────────────────────────────────────────────────────────────────────

const titlesData = JSON.parse(readFileSync(resolve(ROOT, 'notion-scan-titles.json'), 'utf-8'));

// Pages to skip (exact raw title patterns or substrings)
const SKIP_PATTERNS = [
  /cocktail/i,
  /house.?made prep/i,
  /\[update pending\]/i,
];

const map = [];
const needsReview = [];
const skipped = [];
const seenIds = new Set();

for (const folder of titlesData.folders) {
  for (const page of folder.pages) {
    if (seenIds.has(page.id)) continue;
    seenIds.add(page.id);

    const rawTitle = page.title;
    const title = cleanTitle(rawTitle);

    // Check skip list
    if (SKIP_PATTERNS.some(p => p.test(rawTitle))) {
      skipped.push({ id: page.id, rawTitle, folder: folder.folder, reason: 'skip pattern' });
      continue;
    }

    const { category, confidence } = suggestCategory(title);

    const entry = {
      id: page.id,
      title,                          // clean title for app display
      rawTitle,                        // original Notion title (for debugging)
      folder: folder.folder,           // location folder from Notion
      category,                        // one of the 11 categories above
      subcategory: null,               // fill in manually if needed
      confidence,                      // 'auto' or 'needs_review'
      skip: false,                     // set true to exclude from migration
    };

    map.push(entry);
    if (confidence === 'needs_review') needsReview.push(entry);
  }
}

// Sort: needs_review first (easier to fix), then alphabetically within groups
map.sort((a, b) => {
  if (a.confidence !== b.confidence) {
    return a.confidence === 'needs_review' ? -1 : 1;
  }
  return a.title.localeCompare(b.title);
});

// ── Print summary ──────────────────────────────────────────────────────────────

const byCat = {};
for (const entry of map) {
  byCat[entry.category] = (byCat[entry.category] || 0) + 1;
}

console.log('\n📂  Category assignment summary:\n');
for (const cat of [...CATEGORIES, 'NEEDS_REVIEW']) {
  if (byCat[cat]) {
    const flag = cat === 'NEEDS_REVIEW' ? '⚠️ ' : '   ';
    console.log(`  ${flag} ${cat.padEnd(40)} ×${byCat[cat]}`);
  }
}

if (needsReview.length > 0) {
  console.log(`\n⚠️   ${needsReview.length} entries need manual category assignment:\n`);
  for (const e of needsReview) {
    console.log(`  · "${e.title}"  [${e.folder}]`);
  }
}

if (skipped.length > 0) {
  console.log(`\n⏭️   ${skipped.length} pages skipped (not included in map):\n`);
  for (const s of skipped) {
    console.log(`  · "${s.rawTitle}"  [${s.folder}]  — ${s.reason}`);
  }
}

// ── Save ───────────────────────────────────────────────────────────────────────

const output = {
  generatedAt: new Date().toISOString(),
  instructions: [
    'Review each entry. Change category, subcategory, or set skip:true as needed.',
    'NEEDS_REVIEW entries must be assigned a category before migration.',
    'The migration script reads this file — do not rename or move it.',
    'Available categories: ' + CATEGORIES.join(' | '),
  ],
  categories: CATEGORIES,
  skipped,
  sops: map,
};

const outPath = resolve(ROOT, 'notion-category-map.json');
writeFileSync(outPath, JSON.stringify(output, null, 2));
console.log(`\n  📄 Saved to notion-category-map.json (${map.length} SOPs, ${needsReview.length} need review)\n`);
console.log('  Next: open notion-category-map.json, fix NEEDS_REVIEW entries, then run the migration.\n');

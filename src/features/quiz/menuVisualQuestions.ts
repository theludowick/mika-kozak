import type { LocationCode, MenuItem, MenuItemPhoto } from '../../types/menu';
import type {
  MatchPairsQuestion,
  MultipleChoiceQuestion,
  ParsedQuestion,
  QuizOption,
} from '../../types/quiz';
import { resizeSupabaseImageUrl } from '../../utils/imageUtils';

// Visual questions built live from the menu — no AI, no admin review queue,
// nothing stored. A new dish (or a new photo) shows up in the quiz as soon as
// it's on the menu, and a removed one disappears with it.
//   • menu_photo       — photo → "Which dish is this?" with 4 names
//   • menu_photo_pick  — name → "Which one is the Borsch?" with 4 photos
//   • menu_match       — 4 photos ↔ 4 names
// question_id is the menu item's id (for a match, the group's first item),
// so answers line up with the same question next time and spaced review
// works the same as for stored questions.
// Pure so it can be unit-tested without Supabase.

/**
 * Categories whose photos give the answer away (bottles and cans with the
 * name on the label) or duplicate other items' photos (family packs reuse
 * the single-dish photo).
 */
const EXCLUDED_CATEGORY = /wine|beer|drink|beverage|family/i;

const OPTION_COUNT = 4;
const MATCH_SIZE = 4;
const MIN_MATCH_SIZE = 3;

const MAIN_IMAGE_WIDTH = 720;
const TILE_IMAGE_WIDTH = 320;

interface Eligible {
  item: MenuItem;
  photo: MenuItemPhoto;
  /** For spotting near-duplicates like `"Grechka" Buckwheat` vs `Grechka Buckwheat – FP`. */
  normName: string;
}

function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/["“”'‘’«»]/g, '')
    .replace(/\s*[–-]\s*fp\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A transform URL only when the true aspect ratio is known — a width-only render request distorts the photo. */
function sizedUrl(photo: MenuItemPhoto, width: number): string {
  if (!photo.width || !photo.height) return photo.imageUrl;
  const height = Math.round(width * (photo.height / photo.width));
  return resizeSupabaseImageUrl(photo.imageUrl, width, height) ?? photo.imageUrl;
}

function nounFor(category: string): string {
  if (/cocktail/i.test(category)) return 'cocktail';
  if (/bak|pastr|dessert|sweet/i.test(category)) return 'bakery item';
  if (/dish|main|food|kitchen|soup|salad/i.test(category)) return 'dish';
  return 'menu item';
}

function shuffle<T>(arr: T[], rand: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = a[i] as T;
    a[i] = a[j] as T;
    a[j] = tmp;
  }
  return a;
}

function eligibleItems(items: MenuItem[], location: LocationCode): Eligible[] {
  const seen = new Set<string>();
  const out: Eligible[] = [];
  // Stable order so the same menu always yields the same match groups.
  for (const item of [...items].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (!item.name.trim() || EXCLUDED_CATEGORY.test(item.category)) continue;
    const photo = item.photos.find((p) => p.locations.includes(location));
    if (!photo) continue;
    const normName = normalizeName(item.name);
    if (seen.has(normName)) continue;
    seen.add(normName);
    out.push({ item, photo, normName });
  }
  return out;
}

/**
 * Three wrong answers that look plausible: same sub-category first, then
 * same category, then anything else eligible.
 */
function pickDistractors(target: Eligible, all: Eligible[], rand: () => number): Eligible[] {
  const others = all.filter((e) => e.item.id !== target.item.id);
  const sameSub = others.filter(
    (e) =>
      e.item.category === target.item.category && e.item.subCategory === target.item.subCategory,
  );
  const sameCat = others.filter(
    (e) =>
      e.item.category === target.item.category && e.item.subCategory !== target.item.subCategory,
  );
  const rest = others.filter((e) => e.item.category !== target.item.category);
  return [...shuffle(sameSub, rand), ...shuffle(sameCat, rand), ...shuffle(rest, rand)].slice(
    0,
    OPTION_COUNT - 1,
  );
}

const base = (e: Eligible) => ({
  topics: e.item.category ? [e.item.category] : [],
  positions: [],
  locations: [],
});

export function buildMenuVisualQuestions(
  items: MenuItem[],
  location: LocationCode,
  rand: () => number = Math.random,
): ParsedQuestion[] {
  const eligible = eligibleItems(items, location);
  if (eligible.length < OPTION_COUNT) return [];
  const questions: ParsedQuestion[] = [];

  for (const target of eligible) {
    const distractors = pickDistractors(target, eligible, rand);
    if (distractors.length < OPTION_COUNT - 1) continue;
    const noun = nounFor(target.item.category);

    const photoQ: MultipleChoiceQuestion = {
      ...base(target),
      id: target.item.id,
      sourceType: 'menu_photo',
      format: 'CS',
      // Left blank on purpose — the meta row shows `item`, which would give the answer away.
      item: '',
      question: `Which ${noun} is this?`,
      imageUrl: sizedUrl(target.photo, MAIN_IMAGE_WIDTH),
      imageWidth: target.photo.width,
      imageHeight: target.photo.height,
      options: shuffle(
        [target, ...distractors].map((e): QuizOption => ({
          text: e.item.name,
          isCorrect: e === target,
        })),
        rand,
      ),
    };

    const pickQ: MultipleChoiceQuestion = {
      ...base(target),
      id: target.item.id,
      sourceType: 'menu_photo_pick',
      format: 'CS',
      item: '',
      question: `Which one is ${target.item.name}?`,
      imageUrl: null,
      options: shuffle(
        [target, ...distractors].map((e): QuizOption => ({
          text: e.item.name,
          isCorrect: e === target,
          imageUrl: sizedUrl(e.photo, TILE_IMAGE_WIDTH),
        })),
        rand,
      ),
    };

    questions.push(photoQ, pickQ);
  }

  // Match groups: fixed chunks per category (stable ids), so "match set 3
  // of the bakery" is the same question every time it comes up.
  const byCategory = new Map<string, Eligible[]>();
  for (const e of eligible) {
    const list = byCategory.get(e.item.category) ?? [];
    list.push(e);
    byCategory.set(e.item.category, list);
  }
  for (const [category, list] of byCategory) {
    for (let i = 0; i < list.length; i += MATCH_SIZE) {
      const group = list.slice(i, i + MATCH_SIZE);
      if (group.length < MIN_MATCH_SIZE) continue;
      const first = group[0] as Eligible;
      const matchQ: MatchPairsQuestion = {
        ...base(first),
        id: first.item.id,
        sourceType: 'menu_match',
        format: 'MP',
        item: '',
        question: `Match each ${nounFor(category)} to its name`,
        imageUrl: null,
        pairs: group.map((e) => ({
          id: e.item.id,
          imageUrl: sizedUrl(e.photo, TILE_IMAGE_WIDTH),
          label: e.item.name,
        })),
      };
      questions.push(matchQ);
    }
  }

  return questions;
}

export function isVisualQuestion(q: Pick<ParsedQuestion, 'sourceType'>): boolean {
  return (
    q.sourceType === 'menu_photo' ||
    q.sourceType === 'menu_photo_pick' ||
    q.sourceType === 'menu_match'
  );
}

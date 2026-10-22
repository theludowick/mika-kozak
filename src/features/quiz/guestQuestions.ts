import type { MenuItem } from '../../types/menu';
import type { MultipleChoiceQuestion, ParsedQuestion, QuizOption } from '../../types/quiz';

// "Recommend for a guest" questions, built live from admin-confirmed guest
// tags (menu_item_guest_tags, 032). A scenario is 1–2 guest needs; the right
// answer meets all of them and every wrong option breaks exactly one, so the
// feedback can say precisely why ("Contains nuts").
// Pure so it can be unit-tested without Supabase.

// ── Vocabulary — keep in sync with 032_menu_item_guest_tags.sql and the
//    suggest-guest-tags edge function. ───────────────────────────────────────

export const DIET_TAGS = ['vegetarian', 'vegan'] as const;
export const ALLERGEN_TAGS = [
  'contains:gluten',
  'contains:dairy',
  'contains:egg',
  'contains:nuts',
  'contains:pork',
  'contains:fish',
] as const;
export const STYLE_TAGS = ['spicy', 'light', 'hearty'] as const;
export const GUEST_TAGS = [...DIET_TAGS, ...ALLERGEN_TAGS, ...STYLE_TAGS] as const;
export type GuestTag = (typeof GUEST_TAGS)[number];

export const GUEST_TAG_LABELS: Record<GuestTag, string> = {
  vegetarian: 'Vegetarian',
  vegan: 'Vegan',
  'contains:gluten': 'Gluten',
  'contains:dairy': 'Dairy',
  'contains:egg': 'Egg',
  'contains:nuts': 'Nuts',
  'contains:pork': 'Pork',
  'contains:fish': 'Fish',
  spicy: 'Spicy',
  light: 'Light',
  hearty: 'Hearty',
};

export function isGuestTag(t: string): t is GuestTag {
  return (GUEST_TAGS as readonly string[]).includes(t);
}

// ── Guest needs ─────────────────────────────────────────────────────────────

interface Need {
  id: string;
  /** Finishes "A guest …" */
  phrase: string;
  meets: (tags: Set<GuestTag>) => boolean;
  /** Why an item that doesn't meet this need is wrong. */
  failReason: string;
}

const allergyNeed = (tag: GuestTag, phrase: string, reason: string): Need => ({
  id: tag,
  phrase,
  meets: (t) => !t.has(tag),
  failReason: reason,
});

const NEEDS: Need[] = [
  {
    id: 'vegetarian',
    phrase: 'is vegetarian',
    // Vegan implies vegetarian, whichever way the admin tagged it.
    meets: (t) => t.has('vegetarian') || t.has('vegan'),
    failReason: 'Not vegetarian',
  },
  { id: 'vegan', phrase: 'is vegan', meets: (t) => t.has('vegan'), failReason: 'Not vegan' },
  allergyNeed('contains:gluten', 'can’t have gluten', 'Contains gluten'),
  allergyNeed('contains:dairy', 'is avoiding dairy', 'Contains dairy'),
  allergyNeed('contains:egg', 'is allergic to eggs', 'Contains egg'),
  allergyNeed('contains:nuts', 'has a nut allergy', 'Contains nuts'),
  allergyNeed('contains:pork', 'doesn’t eat pork', 'Contains pork'),
  allergyNeed('contains:fish', 'doesn’t eat fish', 'Contains fish'),
  {
    id: 'spicy',
    phrase: 'wants something spicy',
    meets: (t) => t.has('spicy'),
    failReason: 'Not spicy',
  },
  {
    id: 'light',
    phrase: 'wants something light',
    meets: (t) => t.has('light'),
    failReason: 'Not a light option',
  },
  {
    id: 'hearty',
    phrase: 'is starving and wants something hearty',
    meets: (t) => t.has('hearty'),
    failReason: 'Not very filling',
  },
];

/** Pairs that say the same thing twice ("vegan and avoiding dairy") or contradict ("light and hearty"). */
const REDUNDANT = new Set([
  'vegan|vegetarian',
  'contains:dairy|vegan',
  'contains:egg|vegan',
  'hearty|light',
]);
const pairKey = (a: Need, b: Need) => [a.id, b.id].sort().join('|');

/** Drinks don't fit "which dish would you recommend"; family packs repeat single dishes. */
export const EXCLUDED_CATEGORY = /wine|beer|drink|beverage|cocktail|family/i;

const OPTION_COUNT = 4;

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

function joinPhrases(phrases: string[]): string {
  return phrases.length === 1
    ? (phrases[0] ?? '')
    : `${phrases.slice(0, -1).join(', ')} and ${phrases[phrases.length - 1]}`;
}

interface Tagged {
  item: MenuItem;
  tags: Set<GuestTag>;
}

/**
 * At most one question per item: the item is the answer, the scenario is a
 * set of needs it meets, and the three wrong options each miss exactly one.
 * A scenario with fewer than three such near-misses is skipped — so a
 * "nut allergy" question only exists if three dishes really contain nuts,
 * and it can never be trivially easy.
 */
export function buildGuestQuestions(
  items: MenuItem[],
  confirmedTags: Map<string, GuestTag[]>,
  rand: () => number = Math.random,
): ParsedQuestion[] {
  const tagged: Tagged[] = items
    .filter((i) => !EXCLUDED_CATEGORY.test(i.category) && confirmedTags.has(i.id))
    .map((i) => ({ item: i, tags: new Set(confirmedTags.get(i.id)) }));
  if (tagged.length < OPTION_COUNT) return [];

  const questions: ParsedQuestion[] = [];
  for (const target of tagged) {
    const met = NEEDS.filter((n) => n.meets(target.tags));
    const pairs = met.flatMap((a, i) =>
      met
        .slice(i + 1)
        .filter((b) => !REDUNDANT.has(pairKey(a, b)))
        .map((b) => [a, b]),
    );
    // Two-need scenarios make better questions, so they're tried first.
    const ordered = [
      ...shuffle(pairs, rand),
      ...shuffle(
        met.map((n) => [n]),
        rand,
      ),
    ];
    const others = tagged.filter((t) => t !== target);

    for (const needs of ordered) {
      const nearMisses = shuffle(
        others.flatMap((o) => {
          const failed = needs.filter((n) => !n.meets(o.tags));
          return failed.length === 1 ? [{ o, reason: (failed[0] as Need).failReason }] : [];
        }),
        rand,
      );
      // Spread the reasons when there are two needs, so it isn't "all contain nuts".
      const picked: typeof nearMisses = [];
      for (const spread of [true, false]) {
        for (const d of nearMisses) {
          if (picked.length >= OPTION_COUNT - 1 || picked.includes(d)) continue;
          if (spread && needs.length > 1 && picked.some((p) => p.reason === d.reason)) continue;
          picked.push(d);
        }
      }
      if (picked.length < OPTION_COUNT - 1) continue;
      // Every stated need has to rule out at least one option — otherwise it's
      // filler ("doesn't eat fish" when nothing here has fish).
      if (!needs.every((n) => picked.some((p) => p.reason === n.failReason))) continue;

      const options: QuizOption[] = shuffle(
        [
          { text: target.item.name, isCorrect: true },
          ...picked.map((d) => ({ text: d.o.item.name, isCorrect: false, note: d.reason })),
        ],
        rand,
      );
      const noun = /bak|pastr|dessert|sweet/i.test(target.item.category) ? 'item' : 'dish';
      const q: MultipleChoiceQuestion = {
        id: target.item.id,
        sourceType: 'menu_guest',
        format: 'CS',
        topics: ['Guest recommendations'],
        positions: [],
        locations: [],
        item: '',
        question: `A guest ${joinPhrases(needs.map((n) => n.phrase))}. Which ${noun} would you recommend?`,
        imageUrl: null,
        options,
      };
      questions.push(q);
      break;
    }
  }
  return questions;
}

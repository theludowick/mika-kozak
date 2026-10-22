import { buildCoachingLine } from '../src/services/quizHubService';
import { getRankProgress, RANKS } from '../src/features/quiz/ranks';
import { buildStreamSet, dueReviewKeys, questionKey } from '../src/features/quiz/streamFeed';
import { buildMenuVisualQuestions } from '../src/features/quiz/menuVisualQuestions';
import { parseSourceRow } from '../src/services/quizService';
import { buildGuestQuestions, type GuestTag } from '../src/features/quiz/guestQuestions';
import type { ParsedQuestion } from '../src/types/quiz';
import type { MenuItem, MenuItemPhoto } from '../src/types/menu';

// babel-jest hoists this above the imports.
jest.mock('../src/lib/supabase', () => ({ supabase: {} }));

const r = (isCorrect: boolean, ...topics: string[]) => ({ isCorrect, topics });

describe('buildCoachingLine', () => {
  it('handles a brand-new user', () => {
    expect(buildCoachingLine([])).toMatch(/first round/);
  });

  it('celebrates a clean run', () => {
    expect(buildCoachingLine([r(true, 'Wine Service'), r(true, 'Operations')])).toBe(
      'No misses in your last 2 answers. Keep it rolling.',
    );
  });

  it('names the strong topic and where recent misses cluster (newest first)', () => {
    const responses = [
      r(false, 'Allergens'),
      r(false, 'Allergens'),
      r(true, 'Cocktails'),
      r(false, 'Allergens'),
      r(false, 'Operations'),
      ...Array.from({ length: 6 }, () => r(true, 'Cocktails')),
    ];
    expect(buildCoachingLine(responses)).toBe(
      'Cocktails is locked in. Allergens keeps slipping. Three of your last four misses were there.',
    );
  });

  it('falls back when misses are spread across topics', () => {
    expect(buildCoachingLine([r(false, 'A'), r(false, 'B'), r(true, 'C')])).toMatch(/spread out/);
  });
});

describe('getRankProgress', () => {
  it('starts at the first rank', () => {
    const p = getRankProgress(0);
    expect(p.current).toBe(RANKS[0]);
    expect(p.next).toBe(RANKS[1]);
    expect(p.fraction).toBe(0);
  });

  it('computes progress within the current tier', () => {
    const p = getRankProgress(400); // 300 → 500
    expect(p.current.title).toBe('Certified Sauce Custodian');
    expect(p.next?.title).toBe('Grand Duke of Garnish');
    expect(p.fraction).toBeCloseTo(0.5);
  });

  it('caps at the top rank', () => {
    const p = getRankProgress(99999);
    expect(p.next).toBeNull();
    expect(p.fraction).toBe(1);
  });
});

describe('stream feed', () => {
  const DAY = 864e5;
  const now = Date.parse('2026-10-09T12:00:00Z');
  const ago = (days: number) => new Date(now - days * DAY).toISOString();
  const hist = (key: string, entries: [number, boolean][]) =>
    entries.map(([days, isCorrect]) => ({ key, isCorrect, answeredAt: ago(days) }));
  const q = (id: string, format: 'CS' | 'CI' = 'CS') =>
    ({ id, sourceType: 'sop', format, options: [] }) as unknown as ParsedQuestion;

  it('walks the 1/3/7-day review ladder', () => {
    expect(dueReviewKeys(hist('a', [[0.5, false]]), now)).toEqual([]);
    expect(dueReviewKeys(hist('a', [[1.1, false]]), now)).toEqual(['a']);
    expect(dueReviewKeys(hist('a', [[2, false], [0.5, true]]), now)).toEqual([]);
    expect(dueReviewKeys(hist('a', [[5, false], [3.5, true]]), now)).toEqual(['a']);
    // Re-answering right after the miss doesn't climb the ladder.
    expect(dueReviewKeys(hist('a', [[2, false], [1.95, true]]), now)).toEqual(['a']);
    expect(dueReviewKeys(hist('a', [[20, false], [18, true], [14, true], [6, true]]), now)).toEqual([]);
    expect(dueReviewKeys(hist('a', [[20, false], [18, true], [10, false]]), now)).toEqual(['a']);
  });

  const pool = Array.from({ length: 30 }, (_, i) => q(`q${i}`, i < 6 ? 'CI' : 'CS'));
  const history = [
    ...['q10', 'q11', 'q12', 'q13', 'q14'].flatMap((id) => hist(`sop:${id}`, [[2, false]])),
    ...hist('sop:q20', [[3, true]]),
  ];

  it('builds a full set with capped reviews and rationed CI questions', () => {
    const set = buildStreamSet({ pool, history, excludeKeys: [], now });
    expect(set.questions).toHaveLength(10);
    expect(set.reviewKeys).toHaveLength(4);
    expect(set.questions.filter((x) => x.format === 'CI').length).toBeLessThanOrEqual(2);
    expect(set.questions.map((x) => x.id)).not.toContain('q20');
    expect(new Set(set.questions.map((x) => x.id)).size).toBe(10);
  });

  it('does not repeat within a run, and cycles once the pool is exhausted', () => {
    const asked = buildStreamSet({ pool, history, excludeKeys: [], now }).questions.map(questionKey);
    const next = buildStreamSet({ pool, history, excludeKeys: asked, now });
    expect(next.questions.some((x) => asked.includes(questionKey(x)))).toBe(false);
    const all = pool.map(questionKey);
    expect(buildStreamSet({ pool, history, excludeKeys: all, now }).questions).toHaveLength(10);
    expect(buildStreamSet({ pool: [], history, excludeKeys: [], now }).questions).toHaveLength(0);
  });
});

describe('menu visual questions', () => {
  const photo = (loc: 'GT' | 'NW', width: number | null = 800, height: number | null = 600): MenuItemPhoto => ({
    id: 'p',
    imageUrl: 'https://x.supabase.co/storage/v1/object/public/menu/a.jpg',
    locations: [loc],
    note: null,
    sortOrder: 0,
    width,
    height,
  });
  let n = 0;
  const item = (name: string, category: string, photos = [photo('GT')]) =>
    ({ id: `id${String(n++).padStart(3, '0')}`, name, category, subCategory: '', photos }) as unknown as MenuItem;
  const items = [
    ...['Borsch', 'Varenyky', 'Deruny', 'Holubtsi', 'Bograch'].map((x) => item(x, 'Dishes')),
    item('"Grechka" Buckwheat', 'Dishes'),
    item('Grechka Buckwheat – FP', 'Dishes'),
    ...['Makovik', 'Medovyk', 'Pyrizhok'].map((x) => item(x, 'Bakery')),
    item('Babich Sauvignon Blanc', 'Wine'),
    item('Elsewhere only', 'Dishes', [photo('NW')]),
  ];
  const qs = buildMenuVisualQuestions(items, 'GT');

  it('skips labelled bottles, other-location photos and near-duplicate names', () => {
    const text = JSON.stringify(qs);
    expect(text).not.toMatch(/Babich|Elsewhere|FP/);
    expect(qs.filter((q) => q.sourceType === 'menu_photo')).toHaveLength(9);
  });

  it('builds 4-option questions with one answer and same-category distractors', () => {
    const borsch = qs.find(
      (q) => q.sourceType === 'menu_photo' && q.format === 'CS' && q.options.some((o) => o.isCorrect && o.text === 'Borsch'),
    );
    if (!borsch || borsch.format !== 'CS') throw new Error('missing');
    expect(borsch.options).toHaveLength(4);
    expect(borsch.item).toBe('');
    expect(borsch.options.map((o) => o.text)).not.toContain('Makovik');
  });

  it('keeps match ids stable and only transforms images with known dimensions', () => {
    const ids = (list: ParsedQuestion[]) => list.filter((q) => q.format === 'MP').map((q) => q.id);
    expect(ids(buildMenuVisualQuestions(items, 'GT'))).toEqual(ids(qs));
    const noDims = buildMenuVisualQuestions([item('Kvas', 'Dishes', [photo('GT', null, null)]), ...items], 'GT');
    const kvas = noDims.find(
      (q) => q.sourceType === 'menu_photo' && q.format === 'CS' && q.options.some((o) => o.isCorrect && o.text === 'Kvas'),
    );
    expect(kvas?.imageUrl).toContain('/object/public/');
  });
});

describe('spot the mistake rows', () => {
  it('turns the stored marker into a passage with phrase options', () => {
    const q = parseSourceRow(
      {
        id: 'x',
        question: 'Spot the mistake: Borsch is served with sour cream, rye bread and a lemon wedge.',
        correct_answer: 'a lemon wedge',
        wrong_options: ['Borsch', 'sour cream', 'rye bread'],
      },
      'sop',
    );
    expect(q.question).toBe('Spot the mistake');
    expect(q.passage).toBe('Borsch is served with sour cream, rye bread and a lemon wedge.');
    if (q.format !== 'CS') throw new Error('expected CS');
    expect(q.options.find((o) => o.isCorrect)?.text).toBe('a lemon wedge');
  });

  it('leaves ordinary questions alone', () => {
    const q = parseSourceRow({ id: 'y', question: 'What is in Borsch?', correct_answer: 'Beets', wrong_options: ['A', 'B', 'C'] }, 'sop');
    expect(q.passage).toBeUndefined();
  });
});

describe('guest recommendation questions', () => {
  const dish = (id: string, name: string, category = 'Dishes') =>
    ({ id, name, category, subCategory: '', photos: [] }) as unknown as MenuItem;
  const items = [
    dish('a', 'Mushroom Varenyky'),
    dish('b', 'Pork Varenyky'),
    dish('c', 'Walnut Salad'),
    dish('d', 'Chicken Kyiv'),
    dish('e', 'Salo Board'),
    dish('f', 'Beet Salad'),
    dish('w', 'House Red', 'Wine'),
  ];
  const tags = new Map<string, GuestTag[]>([
    ['a', ['vegetarian', 'contains:gluten', 'contains:dairy']],
    ['b', ['contains:gluten', 'contains:pork']],
    ['c', ['vegetarian', 'vegan', 'contains:nuts', 'light']],
    ['d', ['contains:gluten', 'contains:egg', 'hearty']],
    ['e', ['contains:pork']],
    ['f', ['vegetarian', 'vegan', 'light']],
    ['w', ['vegan']],
  ]);
  // Only items the admin confirmed are passed in; untagged items are never used.
  const qs = buildGuestQuestions(items, tags, () => 0.42);

  it('every wrong option misses exactly one stated need, with a reason', () => {
    expect(qs.length).toBeGreaterThan(0);
    for (const q of qs) {
      if (q.format !== 'CS') throw new Error('expected CS');
      expect(q.sourceType).toBe('menu_guest');
      expect(q.options).toHaveLength(4);
      expect(q.options.filter((o) => o.isCorrect)).toHaveLength(1);
      for (const o of q.options.filter((o) => !o.isCorrect)) expect(o.note).toBeTruthy();
      expect(q.question).toMatch(/^A guest .+\. Which (dish|item) would you recommend\?$/);
    }
  });

  it('ignores drinks and items without confirmed tags', () => {
    expect(JSON.stringify(qs)).not.toMatch(/House Red/);
    expect(buildGuestQuestions(items, new Map())).toEqual([]);
  });
});

import {
  areaOf,
  grade,
  planSession,
  rateAnswer,
  RATING,
  type KnowledgeState,
  type UnitCandidate,
} from '../supabase/functions/_shared/learning';

const NOW = new Date('2026-11-27T18:00:00Z');

function unit(id: string, opts: Partial<UnitCandidate> = {}): UnitCandidate {
  return {
    unitId: id,
    importance: 'core',
    sourceKey: `src:${id}`,
    hasLesson: true,
    questions: [
      { id: `${id}-q1`, type: 'single', difficulty: 1 },
      { id: `${id}-q2`, type: 'scenario', difficulty: 3 },
    ],
    ...opts,
  };
}

// No scenario / hard variant, so the unit can't be picked as the challenge.
const EASY_ONLY = [
  { id: 'e1', type: 'single', difficulty: 1 },
  { id: 'e2', type: 'true_false', difficulty: 2 },
];

function seen(opts: Partial<KnowledgeState> = {}): KnowledgeState {
  return {
    due: '2026-12-20T00:00:00Z',
    state: 2,
    lapses: 0,
    lastRating: 3,
    lastQuestionId: null,
    lastReviewedAt: '2026-11-20T00:00:00Z',
    ...opts,
  };
}

describe('grade', () => {
  it('needs exactly the correct options for choice questions', () => {
    expect(grade({ kind: 'choice', correct: [2] }, { choice: [2] })).toBe(true);
    expect(grade({ kind: 'choice', correct: [2] }, { choice: [1] })).toBe(false);
    expect(grade({ kind: 'choice', correct: [0, 3] }, { choice: [3, 0] })).toBe(true);
    expect(grade({ kind: 'choice', correct: [0, 3] }, { choice: [0] })).toBe(false);
    expect(grade({ kind: 'choice', correct: [0, 3] }, { choice: [0, 3, 1] })).toBe(false);
  });

  it('grades true/false and order', () => {
    expect(grade({ kind: 'truth', value: false }, { value: false })).toBe(true);
    expect(grade({ kind: 'truth', value: false }, { value: true })).toBe(false);
    expect(grade({ kind: 'order', order: [2, 0, 1] }, { order: [2, 0, 1] })).toBe(true);
    expect(grade({ kind: 'order', order: [2, 0, 1] }, { order: [0, 2, 1] })).toBe(false);
  });

  it('rejects a response of the wrong shape', () => {
    expect(grade({ kind: 'choice', correct: [1] }, { value: true })).toBe(false);
    expect(grade({ kind: 'order', order: [0, 1] }, { choice: [0, 1] })).toBe(false);
  });
});

describe('rateAnswer', () => {
  const base = { readingChars: 100, isReview: true };
  it('maps outcomes to FSRS ratings', () => {
    expect(rateAnswer({ ...base, correct: false, latencyMs: 2000 })).toBe(RATING.again);
    expect(rateAnswer({ ...base, correct: true, latencyMs: 60_000 })).toBe(RATING.hard);
    expect(rateAnswer({ ...base, correct: true, latencyMs: 10_000 })).toBe(RATING.good);
    expect(rateAnswer({ ...base, correct: true, latencyMs: 2_000 })).toBe(RATING.easy);
  });
  it('never gives Easy on a first encounter', () => {
    expect(rateAnswer({ ...base, isReview: false, correct: true, latencyMs: 1_000 })).toBe(
      RATING.good,
    );
  });
});

describe('areaOf', () => {
  it('puts critical and allergen knowledge under safety', () => {
    expect(areaOf({ sourceType: 'menu_item', topic: 'allergens_diet', importance: 'core' })).toBe(
      'safety',
    );
    expect(areaOf({ sourceType: 'sop', topic: 'procedure', importance: 'critical' })).toBe(
      'safety',
    );
    expect(areaOf({ sourceType: 'menu_item', topic: 'story_origin', importance: 'core' })).toBe(
      'menu',
    );
    expect(areaOf({ sourceType: 'sop', topic: 'procedure', importance: 'core' })).toBe('service');
  });
});

describe('planSession', () => {
  it('teaches a new hire with lesson cards followed by a question on the same unit', () => {
    const units = Array.from({ length: 10 }, (_, i) => unit(`u${i}`));
    const plan = planSession({ units, knowledge: new Map(), now: NOW, seed: 's', mode: 'today' });
    expect(plan.length).toBeLessThanOrEqual(8);
    expect(plan.length).toBeGreaterThan(0);
    plan.forEach((item, i) => {
      if (item.kind === 'lesson') {
        expect(plan[i + 1]).toMatchObject({ kind: 'question', unitId: item.unitId });
      }
    });
    // New material starts with the easiest variant.
    for (const item of plan.filter((p) => p.kind === 'question')) {
      expect(item.questionId).toMatch(/-q1$/);
    }
  });

  it('puts overdue reviews first and critical ones before the rest', () => {
    const units = [
      unit('a'),
      unit('b', { importance: 'critical' }),
      unit('c', { questions: EASY_ONLY }),
      ...Array.from({ length: 5 }, (_, i) => unit(`n${i}`)),
    ];
    const knowledge = new Map([
      ['a', seen({ due: '2026-11-01T00:00:00Z' })],
      ['b', seen({ due: '2026-11-25T00:00:00Z' })],
      ['c', seen()],
    ]);
    const plan = planSession({ units, knowledge, now: NOW, seed: 's', mode: 'today' });
    const reviewUnits = plan
      .filter((p) => p.role === 'review' || p.role === 'warmup')
      .map((p) => p.unitId);
    expect(reviewUnits).toEqual(['b', 'a']);
    expect(plan[0]!.role).toBe('warmup');
    expect(plan.some((p) => p.unitId === 'c')).toBe(false); // not due, not weak
  });

  it('uses a different variant than last time', () => {
    const units = [unit('a')];
    const knowledge = new Map([
      ['a', seen({ due: '2026-11-01T00:00:00Z', lastQuestionId: 'a-q1' })],
    ]);
    const plan = planSession({ units, knowledge, now: NOW, seed: 's', mode: 'today' });
    // A lone easy review opens the session as its warm-up.
    expect(plan).toEqual([{ kind: 'question', unitId: 'a', questionId: 'a-q2', role: 'warmup' }]);
  });

  it('brings back weak units even when not due', () => {
    const units = [unit('w'), unit('ok', { questions: EASY_ONLY })];
    const knowledge = new Map([
      ['w', seen({ lastRating: 1, lapses: 1 })],
      ['ok', seen()],
    ]);
    const plan = planSession({ units, knowledge, now: NOW, seed: 's', mode: 'today' });
    expect(plan.map((p) => p.unitId)).toEqual(['w']);
  });

  it('is shorter rather than padded when there is little to do', () => {
    const units = [unit('a', { questions: EASY_ONLY }), unit('b', { questions: EASY_ONLY })];
    const knowledge = new Map([
      ['a', seen()],
      ['b', seen()],
    ]);
    expect(planSession({ units, knowledge, now: NOW, seed: 's', mode: 'today' })).toEqual([]);
    // Practice mode may revisit units that aren't due.
    expect(planSession({ units, knowledge, now: NOW, seed: 's', mode: 'practice' })).toHaveLength(
      2,
    );
  });

  it('adds one harder challenge for people who know most of the material', () => {
    const units = [unit('a'), unit('b', { questions: EASY_ONLY })];
    const knowledge = new Map([
      ['a', seen()],
      ['b', seen()],
    ]);
    const plan = planSession({ units, knowledge, now: NOW, seed: 's', mode: 'today' });
    expect(plan).toEqual([
      { kind: 'question', unitId: 'a', questionId: 'a-q2', role: 'challenge' },
    ]);
  });

  it('never repeats a unit in one session', () => {
    const units = Array.from({ length: 30 }, (_, i) => unit(`u${i}`, { hasLesson: i % 2 === 0 }));
    const knowledge = new Map(
      units
        .slice(0, 20)
        .map((u, i) => [
          u.unitId,
          seen({ due: i % 2 ? '2026-11-01T00:00:00Z' : '2026-12-30T00:00:00Z' }),
        ]),
    );
    const plan = planSession({ units, knowledge, now: NOW, seed: 'x', mode: 'today' });
    const questionUnits = plan.filter((p) => p.kind === 'question').map((p) => p.unitId);
    expect(new Set(questionUnits).size).toBe(questionUnits.length);
    expect(plan.length).toBeLessThanOrEqual(8);
  });

  it('is reproducible from its seed', () => {
    const units = Array.from({ length: 12 }, (_, i) => unit(`u${i}`, { sourceKey: `s${i % 4}` }));
    const a = planSession({ units, knowledge: new Map(), now: NOW, seed: 'same', mode: 'today' });
    const b = planSession({ units, knowledge: new Map(), now: NOW, seed: 'same', mode: 'today' });
    expect(a).toEqual(b);
  });
});

describe('planSession — assigned training', () => {
  const many = Array.from({ length: 12 }, (_, i) => unit(`u${i}`, { hasLesson: false }));

  it('guarantees assigned facts half the session', () => {
    // Assign facts the plain plan wouldn't have picked.
    const plain = planSession({ units: many, knowledge: new Map(), now: NOW, seed: 's', mode: 'today' });
    const picked = new Set(plain.map((p) => p.unitId));
    const priority = new Set(many.map((u) => u.unitId).filter((id) => !picked.has(id)));
    const plan = planSession({
      units: many,
      knowledge: new Map(),
      now: NOW,
      seed: 's',
      mode: 'today',
      priority,
    });
    expect(plan.filter((p) => priority.has(p.unitId)).length).toBeGreaterThanOrEqual(4);
  });

  it('reviews assigned facts already met, even when not due', () => {
    const knowledge = new Map([['u3', seen()]]);
    const plan = planSession({
      units: many,
      knowledge,
      now: NOW,
      seed: 's',
      mode: 'today',
      priority: new Set(['u3']),
    });
    expect(plan.some((p) => p.unitId === 'u3')).toBe(true);
  });

  it('ignores assignments in free practice', () => {
    const knowledge = new Map(many.map((u) => [u.unitId, seen()]));
    const plain = planSession({ units: many, knowledge, now: NOW, seed: 's', mode: 'practice' });
    const withPriority = planSession({
      units: many,
      knowledge,
      now: NOW,
      seed: 's',
      mode: 'practice',
      priority: new Set(['u11']),
    });
    expect(withPriority).toEqual(plain);
  });
});

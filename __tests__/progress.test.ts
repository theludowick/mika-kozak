import {
  overallStats,
  rankAttention,
  readiness,
  readinessRules,
  READINESS_DEFAULTS,
  type AttentionItem,
  type PersonStats,
} from '../supabase/functions/_shared/progress';

const noCritical = { total: 0, assessed: 0, weak: 0, overdue: 0 };

function person(
  total: number,
  assessed: number,
  recall: number | null,
  critical: PersonStats['critical'] = noCritical,
): PersonStats {
  return { total, assessed, recall, critical };
}

describe('readiness', () => {
  it('calls too little evidence unassessed, never failing', () => {
    expect(readiness(person(0, 0, null))).toBe('unassessed');
    expect(readiness(person(100, 9, 0.2))).toBe('unassessed');
    expect(readiness(person(100, 10, 0.2))).toBe('developing');
  });

  it('needs both coverage and recall', () => {
    expect(readiness(person(100, 60, 0.8))).toBe('ready');
    expect(readiness(person(100, 59, 0.95))).toBe('developing');
    expect(readiness(person(100, 90, 0.79))).toBe('developing');
  });

  it('is not hidden by high averages when a critical fact is weak or overdue', () => {
    const strong = (critical: PersonStats['critical']) => person(100, 95, 0.95, critical);
    expect(readiness(strong({ total: 10, assessed: 10, weak: 0, overdue: 0 }))).toBe('ready');
    expect(readiness(strong({ total: 10, assessed: 10, weak: 1, overdue: 0 }))).toBe('developing');
    expect(readiness(strong({ total: 10, assessed: 10, weak: 0, overdue: 1 }))).toBe('developing');
    expect(readiness(strong({ total: 10, assessed: 7, weak: 0, overdue: 0 }))).toBe('developing');
    expect(readiness(strong({ total: 10, assessed: 8, weak: 0, overdue: 0 }))).toBe('ready');
  });

  it('accepts a value exactly on a threshold despite rounding', () => {
    const stats = overallStats(
      [
        { total: 10, assessed: 9, recall: 0.85 },
        { total: 10, assessed: 9, recall: 0.75 },
      ],
      noCritical,
    );
    expect(stats.recall).toBeCloseTo(0.8);
    expect(readiness(stats)).toBe('ready');
  });
});

describe('overallStats', () => {
  it('weights recall by how much of each area is assessed', () => {
    const stats = overallStats(
      [
        { total: 10, assessed: 8, recall: 0.9 },
        { total: 10, assessed: 2, recall: 0.4 },
        { total: 5, assessed: 0, recall: null },
      ],
      noCritical,
    );
    expect(stats).toMatchObject({ total: 25, assessed: 10 });
    expect(stats.recall).toBeCloseTo(0.8);
  });

  it('has no recall when nothing is assessed', () => {
    expect(overallStats([{ total: 4, assessed: 0, recall: null }], noCritical).recall).toBeNull();
  });
});

describe('readinessRules', () => {
  it('uses company overrides field by field and ignores bad values', () => {
    expect(readinessRules(null)).toEqual(READINESS_DEFAULTS);
    expect(readinessRules({ readiness: { coverage: 0.5, recall: 7, minEvidence: 'x' } })).toEqual({
      ...READINESS_DEFAULTS,
      coverage: 0.5,
    });
  });
});

describe('rankAttention', () => {
  const item = (kind: AttentionItem['kind'], key: string, count: number): AttentionItem => ({
    kind,
    key,
    title: key,
    detail: '',
    count,
    link: { screen: 'knowledge', params: {} },
  });

  it('puts critical gaps first, then by how many people are affected', () => {
    const ranked = rankAttention([
      item('reported_issue', 'issue', 9),
      item('topic_gap', 'wine', 3),
      item('critical_gap', 'allergen', 2),
      item('topic_gap', 'beer', 7),
    ]);
    expect(ranked.map((i) => i.key)).toEqual(['allergen', 'beer', 'wine', 'issue']);
  });

  it('keeps critical gaps when the list is cut short', () => {
    const many = Array.from({ length: 10 }, (_, i) => item('reported_issue', `r${i}`, 50));
    const ranked = rankAttention([...many, item('critical_gap', 'allergen', 2)], 6);
    expect(ranked).toHaveLength(6);
    expect(ranked[0]!.key).toBe('allergen');
  });
});

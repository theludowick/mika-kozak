import {
  answerXp,
  challengeAwardKey,
  challengeProgress,
  isSubstantive,
  pickChallenges,
  professionalRank,
  levelFor,
  newAchievements,
  weeklyStreak,
  weekStart,
  xpForLevel,
  XP,
  type AchievementContext,
} from '../supabase/functions/_shared/engagement';

// Friday; its week starts Monday 2026-11-23.
const TODAY = '2026-11-27';

/** `n` credit days in the week starting `weeksAgo` weeks before this one. */
function credits(weeksAgo: number, n: number): string[] {
  const monday = new Date('2026-11-23T00:00:00Z');
  monday.setUTCDate(monday.getUTCDate() - 7 * weeksAgo);
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(monday);
    d.setUTCDate(d.getUTCDate() + i);
    return d.toISOString().slice(0, 10);
  });
}

describe('answerXp', () => {
  const base = { correct: true, role: 'review', isNew: false, wasDue: true, daysSinceLast: 3 };

  it('gives nothing for a wrong answer', () => {
    expect(answerXp({ ...base, correct: false, role: 'challenge' })).toBeNull();
  });

  it('awards only the highest rule', () => {
    expect(answerXp({ ...base, role: 'challenge', isNew: true })).toEqual({
      rule: 'challenge',
      xp: XP.challenge,
    });
  });

  it('counts a weak spot as mastered only after a gap', () => {
    expect(answerXp({ ...base, role: 'weak', daysSinceLast: 2 })?.rule).toBe('weak_mastered');
    expect(answerXp({ ...base, role: 'weak', daysSinceLast: 0.1 })).toEqual({
      rule: 'weak_correct',
      xp: XP.new_correct,
    });
  });

  it('rewards new facts and due reviews', () => {
    expect(answerXp({ ...base, role: 'new', isNew: true, wasDue: false })?.xp).toBe(10);
    expect(answerXp(base)?.xp).toBe(15);
  });

  it('gives nothing for re-answering something not due', () => {
    expect(answerXp({ ...base, role: 'warmup', wasDue: false })).toBeNull();
    expect(answerXp({ ...base, role: 'practice', wasDue: false })).toBeNull();
  });
});

describe('levelFor', () => {
  it('follows floor(sqrt(xp / 50)) + 1', () => {
    expect(levelFor(0).level).toBe(1);
    expect(levelFor(49).level).toBe(1);
    expect(levelFor(50).level).toBe(2);
    expect(levelFor(4050).level).toBe(10);
    expect(xpForLevel(10)).toBe(4050);
  });

  it('changes title every three levels and holds the last from 28', () => {
    expect(levelFor(xpForLevel(3)).title).toBe('Fresh Apron');
    expect(levelFor(xpForLevel(4)).title).toBe('Prep Cook Apprentice');
    expect(levelFor(xpForLevel(28)).title).toBe('Legend of the Line');
    expect(levelFor(xpForLevel(60)).title).toBe('Legend of the Line');
  });

  it('reports the span of the current level', () => {
    expect(levelFor(120)).toMatchObject({ level: 2, levelXp: 50, nextLevelXp: 200 });
  });
});

describe('weeklyStreak', () => {
  it('starts Monday', () => {
    expect(weekStart('2026-11-27')).toBe('2026-11-23');
    expect(weekStart('2026-11-29')).toBe('2026-11-23');
    expect(weekStart('2026-11-30')).toBe('2026-11-30');
  });

  it('is empty with no credits', () => {
    expect(weeklyStreak([], TODAY)).toMatchObject({ current: 0, thisWeek: 0, weeksMet: 0 });
  });

  it('counts consecutive met weeks and keeps the streak alive mid-week', () => {
    const s = weeklyStreak([...credits(2, 3), ...credits(1, 4), ...credits(0, 1)], TODAY);
    expect(s).toMatchObject({ current: 2, thisWeek: 1, atRisk: false, weeksMet: 2 });
  });

  it('adds the current week once it is met', () => {
    const s = weeklyStreak([...credits(1, 3), ...credits(0, 3)], TODAY);
    expect(s.current).toBe(2);
    expect(s.history.at(-1)?.state).toBe('met');
  });

  it('counts each day once', () => {
    const day = credits(0, 1)[0]!;
    expect(weeklyStreak([day, day, day], TODAY).thisWeek).toBe(1);
  });

  it('recovers a single missed week when the next is met', () => {
    const s = weeklyStreak([...credits(3, 3), ...credits(2, 1), ...credits(1, 3)], TODAY);
    expect(s.history.map((h) => h.state)).toEqual(['met', 'recovered', 'met', 'in_progress']);
    expect(s.current).toBe(2);
    expect(s.recoveryAvailable).toBe(false);
  });

  it('flags last week’s miss as at risk until this week is met', () => {
    const s = weeklyStreak([...credits(2, 3), ...credits(1, 0), ...credits(0, 1)], TODAY);
    expect(s).toMatchObject({ current: 1, atRisk: true });
  });

  it('ends the streak after two misses in a row', () => {
    const s = weeklyStreak([...credits(3, 3), ...credits(0, 3)], TODAY);
    expect(s.current).toBe(1);
    expect(s.best).toBe(1);
    expect(s.history.map((h) => h.state)).toEqual(['met', 'missed', 'missed', 'met']);
  });

  it('allows one recovery per eight weeks', () => {
    // met, miss (recovered), met, miss → the second miss can't be recovered.
    const s = weeklyStreak([...credits(4, 3), ...credits(2, 3), ...credits(0, 3)], TODAY);
    expect(s.history.map((h) => h.state)).toEqual(['met', 'recovered', 'met', 'missed', 'met']);
    expect(s.current).toBe(1);
    expect(s.best).toBe(2);
  });
});

describe('isSubstantive', () => {
  it('needs five answers, or all of a shorter session', () => {
    expect(isSubstantive({ questions: 8, answered: 5 })).toBe(true);
    expect(isSubstantive({ questions: 8, answered: 4 })).toBe(false);
    expect(isSubstantive({ questions: 3, answered: 3 })).toBe(true);
    expect(isSubstantive({ questions: 0, answered: 0 })).toBe(false);
  });
});

describe('newAchievements', () => {
  const ctx: AchievementContext = {
    level: 1,
    streak: { current: 0, weeksMet: 0 },
    reviewsCorrect: 0,
    weakMastered: 0,
    session: { questions: 8, answered: 8, correct: 7 },
    areas: {},
  };

  it('unlocks nothing for a first ordinary session', () => {
    expect(newAchievements(ctx, [])).toEqual([]);
  });

  it('unlocks a perfect session and skips ones already held', () => {
    const perfect = { ...ctx, session: { questions: 6, answered: 6, correct: 6 } };
    expect(newAchievements(perfect, [])).toEqual(['precision']);
    expect(newAchievements(perfect, ['precision'])).toEqual([]);
  });

  it('needs both coverage and recall for area mastery', () => {
    const areas = {
      menu: { coverage: 0.9, recall: 0.9 },
      safety: { coverage: 0.9, recall: 0.7 },
    };
    expect(newAchievements({ ...ctx, areas }, [])).toEqual(['product_expert']);
  });

  it('reads streak, level and lifetime counts', () => {
    expect(
      newAchievements(
        {
          ...ctx,
          level: 10,
          streak: { current: 4, weeksMet: 4 },
          reviewsCorrect: 25,
          weakMastered: 5,
        },
        [],
      ),
    ).toEqual(['first_week', 'on_fire', 'sharp_memory', 'comeback', 'level_10']);
  });
});

describe('pickChallenges', () => {
  const none = { unassessed: 0, weak: 0, dueThisWeek: 0, challengeReady: false };

  it('takes the three most useful, capped at what is available', () => {
    expect(
      pickChallenges({ unassessed: 40, weak: 1, dueThisWeek: 12, challengeReady: true }),
    ).toEqual([
      { code: 'fix_weak', target: 1 },
      { code: 'reviews', target: 5 },
      { code: 'learn_new', target: 5 },
    ]);
  });

  it('fills a new hire\'s week with the weekly goal', () => {
    expect(pickChallenges({ ...none, unassessed: 3 })).toEqual([
      { code: 'learn_new', target: 3 },
      { code: 'weekly_goal', target: 3 },
    ]);
  });

  it('offers a challenge question only when the planner gives them', () => {
    expect(pickChallenges({ ...none, dueThisWeek: 2 }).map((c) => c.code)).toEqual([
      'reviews',
      'weekly_goal',
    ]);
    expect(
      pickChallenges({ ...none, dueThisWeek: 2, challengeReady: true }).map((c) => c.code),
    ).toEqual(['reviews', 'challenge', 'weekly_goal']);
  });

  it('still gives one challenge when there is nothing to train on', () => {
    expect(pickChallenges(none)).toEqual([{ code: 'weekly_goal', target: 3 }]);
  });
});

describe('challengeProgress', () => {
  const chosen = [
    { code: 'fix_weak' as const, target: 2 },
    { code: 'learn_new' as const, target: 3 },
    { code: 'weekly_goal' as const, target: 3 },
  ];

  it('counts only this week\'s awards of the matching rules', () => {
    const awards = [
      { rule: 'weak_correct', localDate: '2026-11-23' },
      { rule: 'weak_mastered', localDate: '2026-11-27' },
      { rule: 'new_correct', localDate: '2026-11-22' }, // last week (Sunday)
      { rule: 'new_correct', localDate: '2026-11-24' },
      { rule: 'review', localDate: '2026-11-24' },
      { rule: 'coins_conversion', localDate: '2026-11-24' },
    ];
    expect(challengeProgress(chosen, awards, ['2026-11-20', '2026-11-24'], TODAY)).toEqual([
      { code: 'fix_weak', target: 2, progress: 2, done: true },
      { code: 'learn_new', target: 3, progress: 1, done: false },
      { code: 'weekly_goal', target: 3, progress: 1, done: false },
    ]);
  });

  it('caps progress at the target', () => {
    const awards = Array.from({ length: 6 }, () => ({ rule: 'new_correct', localDate: TODAY }));
    expect(challengeProgress(chosen, awards, credits(0, 5), TODAY)[1]).toEqual({
      code: 'learn_new',
      target: 3,
      progress: 3,
      done: true,
    });
  });

  it('keys each challenge by person, company and week', () => {
    expect(challengeAwardKey('u', 'c', '2026-11-23', 'reviews')).toBe(
      'challenge:u:c:2026-11-23:reviews',
    );
  });
});

describe('professionalRank', () => {
  const area = (total: number, assessed: number, recall: number | null) => ({
    total,
    assessed,
    recall,
  });

  it('starts everyone at Beginner', () => {
    expect(professionalRank([])).toMatchObject({ code: 'beginner', coverage: 0, recall: 0 });
    expect(professionalRank([area(10, 0, null)]).next).toEqual({
      name: 'Developing',
      coverage: 0.3,
      recall: 0.7,
    });
  });

  it('needs both coverage and recall for a rank', () => {
    expect(professionalRank([area(10, 9, 0.75)]).code).toBe('developing');
    expect(professionalRank([area(10, 5, 0.95)]).code).toBe('developing');
    expect(professionalRank([area(10, 6, 0.8)]).code).toBe('proficient');
  });

  it('weights recall by how much of each area is assessed', () => {
    const rank = professionalRank([area(10, 9, 0.95), area(10, 9, 0.85)]);
    expect(rank.coverage).toBeCloseTo(0.9);
    expect(rank.recall).toBeCloseTo(0.9);
    expect(rank).toMatchObject({ code: 'expert', next: null });
  });
});

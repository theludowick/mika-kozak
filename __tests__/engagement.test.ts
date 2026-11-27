import {
  answerXp,
  isSubstantive,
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

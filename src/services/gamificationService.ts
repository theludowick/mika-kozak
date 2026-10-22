import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { QUERY_KEYS } from '../constants/queryKeys';
import { todayUtcDateString } from '../features/quiz/quizOfDaySeed';

// ── record_quiz_gamification RPC ─────────────────────────────────────────────

export interface AchievementSummary {
  code: string;
  name: string;
  description: string;
  icon: string;
}

export interface GamificationResult {
  alreadyProcessed: boolean;
  pointsAwarded: number;
  totalPoints: number;
  currentStreak: number;
  longestStreak: number;
  freezeConsumed: number;
  newlyUnlocked: AchievementSummary[];
}

interface RecordGamificationRpcRow {
  already_processed: boolean;
  points_awarded: number;
  total_points: number;
  current_streak: number;
  longest_streak: number;
  freeze_consumed: number;
  newly_unlocked: AchievementSummary[];
}

export async function recordQuizGamification(attemptId: string): Promise<GamificationResult> {
  const { data, error } = await supabase.rpc('record_quiz_gamification', { p_attempt_id: attemptId });
  if (error) throw new Error(error.message);
  const row = data as RecordGamificationRpcRow;
  return {
    alreadyProcessed: row.already_processed,
    pointsAwarded: row.points_awarded,
    totalPoints: row.total_points,
    currentStreak: row.current_streak,
    longestStreak: row.longest_streak,
    freezeConsumed: row.freeze_consumed,
    newlyUnlocked: row.newly_unlocked ?? [],
  };
}

// ── user_stats_effective (points, streak) ────────────────────────────────────

export interface UserStats {
  totalPoints: number;
  totalCorrectAnswers: number;
  totalQuizAttempts: number;
  currentStreak: number;
  effectiveCurrentStreak: number;
  longestStreak: number;
  freezesAvailable: number;
  streakAtRisk: boolean;
}

async function fetchUserStats(userId: string): Promise<UserStats | null> {
  const { data, error } = await supabase
    .from('user_stats_effective')
    .select('total_points, total_correct_answers, total_quiz_attempts, current_streak, effective_current_streak, longest_streak, freezes_available, streak_at_risk')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null; // no quiz completed yet — user_stats row is created on first attempt

  return {
    totalPoints: data.total_points,
    totalCorrectAnswers: data.total_correct_answers,
    totalQuizAttempts: data.total_quiz_attempts,
    currentStreak: data.current_streak,
    effectiveCurrentStreak: data.effective_current_streak,
    longestStreak: data.longest_streak,
    freezesAvailable: data.freezes_available,
    streakAtRisk: data.streak_at_risk,
  };
}

export function useUserStats(userId: string | undefined) {
  return useQuery({
    queryKey: QUERY_KEYS.gamificationStats(userId ?? ''),
    queryFn: () => fetchUserStats(userId!),
    enabled: !!userId,
    staleTime: 1000 * 30,
  });
}

// ── Achievements ──────────────────────────────────────────────────────────────

export interface AchievementDefinition {
  id: string;
  code: string;
  name: string;
  description: string;
  icon: string;
  criteriaType: 'streak_days' | 'total_correct' | 'total_points';
  criteriaValue: number;
  sortOrder: number;
}

async function fetchAllAchievements(): Promise<AchievementDefinition[]> {
  const { data, error } = await supabase
    .from('achievements')
    .select('id, code, name, description, icon, criteria_type, criteria_value, sort_order')
    .eq('is_active', true)
    .order('sort_order');
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({
    id: r.id as string,
    code: r.code as string,
    name: r.name as string,
    description: r.description as string,
    icon: r.icon as string,
    criteriaType: r.criteria_type as AchievementDefinition['criteriaType'],
    criteriaValue: r.criteria_value as number,
    sortOrder: r.sort_order as number,
  }));
}

export function useAllAchievements() {
  return useQuery({
    queryKey: QUERY_KEYS.achievementDefinitions,
    queryFn: fetchAllAchievements,
    staleTime: 1000 * 60 * 60,
  });
}

export interface UserAchievement {
  achievementId: string;
  unlockedAt: string;
}

async function fetchUserAchievements(userId: string): Promise<UserAchievement[]> {
  const { data, error } = await supabase
    .from('user_achievements')
    .select('achievement_id, unlocked_at')
    .eq('user_id', userId);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({ achievementId: r.achievement_id as string, unlockedAt: r.unlocked_at as string }));
}

export function useUserAchievements(userId: string | undefined) {
  return useQuery({
    queryKey: QUERY_KEYS.gamificationAchievements(userId ?? ''),
    queryFn: () => fetchUserAchievements(userId!),
    enabled: !!userId,
    staleTime: 1000 * 30,
  });
}

// ── Daily quests ──────────────────────────────────────────────────────────────

export interface DailyQuest {
  code: string;
  name: string;
  description: string;
  target: number;
  progress: number;
  pointsReward: number;
  completed: boolean;
}

async function fetchDailyQuests(userId: string, dateStr: string): Promise<DailyQuest[]> {
  const [{ data: defs, error: defsError }, { data: progressRows, error: progressError }] = await Promise.all([
    supabase
      .from('quest_definitions')
      .select('id, code, name, description, target_value, points_reward, sort_order')
      .eq('is_active', true)
      .order('sort_order'),
    supabase
      .from('user_daily_quest_progress')
      .select('quest_definition_id, progress, target, completed_at')
      .eq('user_id', userId)
      .eq('quest_date', dateStr),
  ]);
  if (defsError) throw new Error(defsError.message);
  if (progressError) throw new Error(progressError.message);

  const progressByQuestId = new Map((progressRows ?? []).map((r) => [r.quest_definition_id as string, r]));

  // Left-join done client-side: a quest with no progress row yet (not started today) shows progress 0.
  return (defs ?? []).map((d) => {
    const p = progressByQuestId.get(d.id as string);
    return {
      code: d.code as string,
      name: d.name as string,
      description: d.description as string,
      target: (p?.target as number | undefined) ?? (d.target_value as number),
      progress: (p?.progress as number | undefined) ?? 0,
      pointsReward: d.points_reward as number,
      completed: !!p?.completed_at,
    };
  });
}

export function useDailyQuests(userId: string | undefined, dateStr: string = todayUtcDateString()) {
  return useQuery({
    queryKey: QUERY_KEYS.dailyQuests(userId ?? '', dateStr),
    queryFn: () => fetchDailyQuests(userId!, dateStr),
    enabled: !!userId,
    staleTime: 1000 * 30,
  });
}

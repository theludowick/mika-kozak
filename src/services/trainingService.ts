import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../features/auth/AuthContext';

// Staff side of the learning engine: the training edge function plans,
// grades and records every session (042_learning_engine.sql). Answers are
// never sent to the app before an item is answered, so the player only ever
// sends what the person picked — as option indices in the order shown.

export type Area = 'menu' | 'service' | 'safety';
export type Role = 'warmup' | 'review' | 'weak' | 'new' | 'challenge' | 'practice';

export interface SourceRef {
  type: 'menu_item' | 'sop' | 'custom';
  id: string | null;
  label: string;
}

export interface TrainOption {
  text?: string;
  image?: string;
}

export interface LessonItem {
  kind: 'lesson';
  unitId: string;
  role: Role;
  title: string;
  body: string;
  source: SourceRef;
}

export interface QuestionItem {
  kind: 'question';
  unitId: string;
  role: Role;
  questionId: string;
  type: 'single' | 'scenario' | 'multi' | 'true_false' | 'order' | 'image_single';
  prompt: string;
  image?: string;
  options?: TrainOption[];
  steps?: string[];
  selectCount?: number;
  source: SourceRef;
}

export type TrainItem = LessonItem | QuestionItem;

export type AnswerKey =
  | { kind: 'choice'; correct: number[] }
  | { kind: 'truth'; value: boolean }
  | { kind: 'order'; order: number[] };

export type AnswerResponse = { choice: number[] } | { value: boolean } | { order: number[] };

export interface AnswerResult {
  correct: boolean;
  answerKey: AnswerKey;
  explanation: string;
  response: AnswerResponse;
  /** XP this answer earned (absent on answers restored from a resumed session). */
  xp?: number;
}

export interface TrainSession {
  sessionId: string | null;
  mode: 'today' | 'practice';
  items: TrainItem[];
  progress: (AnswerResult & { index: number })[];
}

export interface AreaStats {
  area: Area;
  label: string;
  total: number;
  assessed: number;
  known: number;
  recall: number | null;
}

export interface LevelInfo {
  xp: number;
  level: number;
  title: string;
  /** XP at the start of this level and of the next. */
  levelXp: number;
  nextLevelXp: number;
}

export interface StreakInfo {
  /** Consecutive weeks the weekly goal was met. */
  current: number;
  best: number;
  goal: number;
  thisWeek: number;
  /** Last week was missed; meeting this week's goal recovers it. */
  atRisk: boolean;
  creditedToday: boolean;
  recent: {
    week: string;
    credits: number;
    state: 'met' | 'missed' | 'recovered' | 'in_progress';
  }[];
}

export interface Achievement {
  code: string;
  name: string;
  description: string;
  icon: string;
}

export interface WeeklyChallenge {
  code: string;
  title: string;
  icon: string;
  target: number;
  progress: number;
  done: boolean;
  /** Its XP has been paid (it pays when the session that finishes it completes). */
  paid: boolean;
  xp: number;
}

/** Competence rank the person is eligible for, from coverage and recall (0–1). */
export interface ProRank {
  code: string;
  name: string;
  coverage: number;
  recall: number;
  next: { name: string; coverage: number; recall: number } | null;
}

export interface TrainHome {
  areas: AreaStats[];
  dueNow: number;
  completedToday: number;
  openSession: { id: string; answered: number; total: number } | null;
  // Optional so an older deployed training function can't break the screen.
  progress?: LevelInfo;
  streak?: StreakInfo;
  achievements?: (Achievement & { unlockedAt: string | null })[];
  challenges?: WeeklyChallenge[];
  rank?: ProRank & { confirmed?: { code: string; name: string; at: string } | null };
  /** Training a manager assigned, not finished yet. */
  assignments?: TrainAssignment[];
}

export interface TrainAssignment {
  id: string;
  title: string;
  dueDate: string;
  due: 'upcoming' | 'due_soon' | 'due_today' | 'overdue';
  done: number;
  total: number;
}

export interface SessionResult {
  summary: SessionSummary;
  // Optional for the same reason as on TrainHome.
  progress?: LevelInfo;
  levelBefore: number;
  streak?: StreakInfo;
  unlocked?: Achievement[];
  challengesDone?: Pick<WeeklyChallenge, 'code' | 'title' | 'icon' | 'xp'>[];
}

export interface SessionSummary {
  questions: number;
  answered: number;
  correct: number;
  lessons: number;
  learned: number;
  reviewed: number;
  weakFixed: number;
  challengeSolved: number;
  missed: { prompt: string; source: SourceRef }[];
  dueSoon: number;
  rewards?: {
    xpEarned: number;
    xpBefore: number;
    credited: boolean;
    unlocked: string[];
    challenges?: Pick<WeeklyChallenge, 'code' | 'title' | 'icon' | 'xp'>[];
  };
}

async function invoke<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke<T>('training', { body });
  if (error) {
    const detail = await (error as { context?: Response }).context?.json?.().catch(() => null);
    throw new Error((detail as { error?: string } | null)?.error ?? error.message);
  }
  return data as T;
}

export const TRAIN_HOME_KEY = (companyId: string, location: string, position: string) =>
  ['training', 'home', companyId, location, position] as const;

export function useTrainHome(location: string, position: string) {
  const { company } = useAuth();
  return useQuery({
    queryKey: TRAIN_HOME_KEY(company?.id ?? '', location, position),
    queryFn: () =>
      invoke<TrainHome>({ action: 'home', companyId: company!.id, location, position }),
    enabled: !!company && !!location,
  });
}

export function startSession(input: {
  companyId: string;
  location: string;
  position: string;
  mode: 'today' | 'practice';
  area?: Area;
}): Promise<TrainSession> {
  return invoke<TrainSession>({ action: 'start', ...input });
}

export function submitAnswer(input: {
  companyId: string;
  sessionId: string;
  index: number;
  response: AnswerResponse;
  latencyMs: number;
  optionsHidden: boolean;
}): Promise<Omit<AnswerResult, 'response'>> {
  return invoke({
    action: 'answer',
    ...input,
    // Same item, same key: a retried request is recorded once.
    idempotencyKey: `${input.sessionId}:${input.index}`,
  });
}

export function completeSession(companyId: string, sessionId: string): Promise<SessionResult> {
  return invoke({ action: 'complete', companyId, sessionId });
}

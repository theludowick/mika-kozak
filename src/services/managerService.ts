import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../features/auth/AuthContext';
import type { Achievement, Area, LevelInfo, ProRank, SourceRef } from './trainingService';

// The manager dashboard: read-only views of a team's training, computed by
// the manager edge function (supabase/functions/manager) with the same maths
// staff see on their own Train home. Scope (which locations a manager may
// see) is enforced there, never trusted from the app.

export type Period = 'week' | '4w' | '12w';
export type Readiness = 'ready' | 'developing' | 'unassessed';

export interface TeamFilters {
  /** Location codes; empty = every location the caller may view. */
  locations: string[];
  /** Position code, or 'all'. */
  position: string;
  period: Period;
}

export interface ManagerScope {
  role: string;
  isAdmin: boolean;
  locations: { code: string; name: string }[];
  /** Roles for the filter, grouped by name (code = the role name). */
  positions: { code: string; name: string }[];
  /** Every position code at these locations → its name, for display. */
  codeNames: Record<string, string>;
}

export interface AttentionItem {
  kind: 'critical_gap' | 'topic_gap' | 'unclear_question' | 'reported_issue' | 'pending_review';
  key: string;
  title: string;
  detail: string;
  count: number;
  link: { screen: 'knowledge' | 'issues'; params: Record<string, string> };
}

export interface TeamOverview {
  tooLarge?: boolean;
  asOf: string;
  period: Period;
  /** People counted in the totals. */
  eligible: number;
  /** Invited but never signed in — left out of the totals. */
  pending: number;
  /** Members with no location assigned. */
  unassigned: number;
  cards: {
    readiness: { ready: number; total: number; unassessed: number };
    participation: { active: number; total: number };
    weeklyGoal: { met: number; total: number };
    openItems: number;
  };
  attention: AttentionItem[];
  distribution: Record<Readiness, number>;
  topics: {
    topic: string;
    label: string;
    recall: number | null;
    coverage: number;
    people: number;
  }[];
  trend: { week: string; participants: number; eligible: number; newlyMet: number }[];
}

export interface CriticalCounts {
  total: number;
  assessed: number;
  weak: number;
  overdue: number;
}

export interface TeamMemberRow {
  userId: string;
  name: string;
  assignments: { location: string; position: string }[];
  /** No position assigned — counted where they last trained. */
  inferred: boolean;
  coverage: number;
  recall: number | null;
  readiness: Readiness;
  pending: boolean;
  thisWeek: number;
  goal: number;
  streak: number;
  focus: string | null;
  critical: CriticalCounts;
}

export interface TeamList {
  tooLarge?: boolean;
  people: TeamMemberRow[];
  unassigned: { userId: string; name: string }[];
}

export interface PersonDetail {
  userId: string;
  name: string;
  assignments: { location: string; position: string }[];
  inferred: boolean;
  readiness: Readiness;
  coverage: number;
  recall: number | null;
  areas: {
    area: Area;
    label: string;
    total: number;
    assessed: number;
    known: number;
    recall: number | null;
  }[];
  sources: {
    key: string;
    source: SourceRef;
    area: Area;
    total: number;
    assessed: number;
    recall: number | null;
  }[];
  critical: CriticalCounts & {
    items: {
      unitId: string;
      statement: string;
      status: 'weak' | 'overdue' | 'not_met';
      source: SourceRef;
    }[];
  };
  missed: {
    at: string;
    prompt: string;
    theirAnswer: string;
    correctAnswer: string;
    explanation: string;
    source: SourceRef;
  }[];
  weekly: {
    current: number;
    best: number;
    goal: number;
    thisWeek: number;
    history: { week: string; credits: number; state: string }[];
  };
  challenges: {
    code: string;
    title: string;
    icon: string;
    target: number;
    progress: number;
    done: boolean;
  }[];
  rank: ProRank;
  progress: LevelInfo;
  achievements: (Achievement & { unlockedAt: string | null })[];
}

export interface KnowledgeQuery {
  area?: Area;
  topic?: string;
  source?: string;
  unitId?: string;
}

export interface KnowledgeView {
  tooLarge?: boolean;
  level: 'area' | 'source' | 'fact' | 'unit';
  title: string;
  rows: {
    key: string;
    label: string;
    source: SourceRef | null;
    importance: string | null;
    recall: number | null;
    coverage: number;
    people: number;
    struggling: { userId: string; name: string }[];
  }[];
  questions: {
    questionId: string;
    type: string;
    prompt: string;
    people: number;
    accuracy: number | null;
    possiblyUnclear: boolean;
  }[];
}

export interface IssuesView {
  issues: {
    id: string;
    item_id: string;
    item_name: string;
    message: string;
    submitted_by_name: string | null;
    resolved: boolean;
    resolved_by_name: string | null;
    resolved_at: string | null;
    created_at: string;
  }[];
  review: { questionId: string; prompt: string; statement: string }[];
  canReview: boolean;
}

async function invoke<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke<T>('manager', { body });
  if (error) {
    const detail = await (error as { context?: Response }).context?.json?.().catch(() => null);
    throw new Error((detail as { error?: string } | null)?.error ?? error.message);
  }
  return data as T;
}

function useManagerQuery<T>(action: string, body: Record<string, unknown>, enabled = true) {
  const { company, isManager } = useAuth();
  return useQuery({
    queryKey: ['manager', company?.id ?? '', action, body],
    queryFn: () => invoke<T>({ action, companyId: company!.id, ...body }),
    enabled: !!company && isManager && enabled,
    staleTime: 60_000,
  });
}

export function useManagerScope() {
  return useManagerQuery<ManagerScope>('scope', {});
}

export function useTeamOverview(filters: TeamFilters) {
  return useManagerQuery<TeamOverview>('overview', { ...filters });
}

export function useTeamList(filters: TeamFilters) {
  return useManagerQuery<TeamList>('team', { ...filters });
}

export function usePersonDetail(userId: string | undefined) {
  return useManagerQuery<PersonDetail>('person', { userId }, !!userId);
}

export function useKnowledgeView(filters: TeamFilters, query: KnowledgeQuery) {
  return useManagerQuery<KnowledgeView>('knowledge', { ...filters, ...query });
}

export function useIssuesView() {
  return useManagerQuery<IssuesView>('issues', {});
}

export function useResolveIssue() {
  const { company } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (issueId: string) =>
      invoke<{ ok: true }>({ action: 'resolveIssue', companyId: company!.id, issueId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['manager'] });
      // The admin Reported Issues modal and its badge read these.
      void queryClient.invalidateQueries({ queryKey: ['issues'] });
    },
  });
}

/** 0.734 → "73%"; null → "—". */
export function pct(n: number | null | undefined): string {
  return n === null || n === undefined ? '—' : `${Math.round(n * 100)}%`;
}

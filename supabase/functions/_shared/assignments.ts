// Assigned training (047) — reading assignments and working out who has
// finished them. Shared by the training function (a person's own Train home
// and session plan) and the manager function (the Training page, person page
// and reminder emails). The rules themselves (due state, progress, which
// reminder is owed) are pure and tested in progress.ts.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { fetchAll } from './knowledgeStats.ts';
import { assignmentProgress, dueState, type DueState } from './progress.ts';

export interface AssignmentRow {
  id: string;
  title: string;
  unit_ids: string[];
  due_date: string;
  created_at: string;
  status: 'active' | 'cancelled';
  created_by: string | null;
  scope: Record<string, unknown>;
}

export interface MemberRow {
  assignment_id: string;
  user_id: string;
  location: string;
  position: string;
  completed_at: string | null;
  reminded_assigned: string | null;
  reminded_due: string | null;
  reminded_overdue: string | null;
}

export interface MemberProgress {
  done: number;
  total: number;
  complete: boolean;
  due: DueState;
  /** Assigned facts this person still has to get right. */
  remaining: string[];
}

/** Active assignments and their member rows, optionally for some people only. */
export async function loadActiveAssignments(
  admin: SupabaseClient,
  companyId: string,
  userIds?: string[],
): Promise<{ assignments: AssignmentRow[]; members: MemberRow[] }> {
  const assignments = await fetchAll<AssignmentRow>((from, to) =>
    admin
      .from('training_assignments')
      .select('id, title, unit_ids, due_date, created_at, status, created_by, scope')
      .eq('company_id', companyId)
      .eq('status', 'active')
      .order('due_date')
      .range(from, to),
  );
  if (!assignments.length) return { assignments, members: [] };
  const ids = assignments.map((a) => a.id);
  const members: MemberRow[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    members.push(
      ...(await fetchAll<MemberRow>((from, to) => {
        let q = admin
          .from('assignment_members')
          .select(
            'assignment_id, user_id, location, position, completed_at, reminded_assigned, reminded_due, reminded_overdue',
          )
          .in('assignment_id', chunk);
        if (userIds) q = q.in('user_id', userIds);
        return q.range(from, to);
      })),
    );
  }
  return { assignments, members };
}

/**
 * Facts each person has answered correctly since an assignment was made,
 * keyed by user id.
 */
export async function correctSince(
  admin: SupabaseClient,
  companyId: string,
  assignment: AssignmentRow,
  userIds: string[],
): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>(userIds.map((id) => [id, new Set()]));
  if (!userIds.length || !assignment.unit_ids.length) return out;
  for (let i = 0; i < userIds.length; i += 100) {
    const rows = await fetchAll<{ user_id: string; unit_id: string }>((from, to) =>
      admin
        .from('answer_attempts')
        .select('user_id, unit_id')
        .eq('company_id', companyId)
        .in('user_id', userIds.slice(i, i + 100))
        .in('unit_id', assignment.unit_ids)
        .eq('is_correct', true)
        .gte('created_at', assignment.created_at)
        .range(from, to),
    );
    for (const r of rows) out.get(r.user_id)?.add(r.unit_id);
  }
  return out;
}

/**
 * Progress for each member of an assignment. trainableOf gives the facts a
 * person trains on (assigned facts outside their role don't count). Newly
 * finished members are stamped completed_at.
 */
export async function assignmentProgressFor(
  admin: SupabaseClient,
  companyId: string,
  assignment: AssignmentRow,
  members: MemberRow[],
  trainableOf: (m: MemberRow) => Set<string>,
  today: string,
): Promise<Map<string, MemberProgress>> {
  const correct = await correctSince(
    admin,
    companyId,
    assignment,
    members.map((m) => m.user_id),
  );
  const out = new Map<string, MemberProgress>();
  const finished: string[] = [];
  for (const m of members) {
    const trainable = trainableOf(m);
    const got = correct.get(m.user_id) ?? new Set<string>();
    const p = assignmentProgress(assignment.unit_ids, trainable, got);
    const complete = p.complete || !!m.completed_at;
    if (p.complete && !m.completed_at) finished.push(m.user_id);
    out.set(m.user_id, {
      done: complete ? p.total : p.done,
      total: p.total,
      complete,
      due: dueState(assignment.due_date, today),
      remaining: complete
        ? []
        : assignment.unit_ids.filter((id) => trainable.has(id) && !got.has(id)),
    });
  }
  if (finished.length) {
    await admin
      .from('assignment_members')
      .update({ completed_at: new Date().toISOString() })
      .eq('assignment_id', assignment.id)
      .in('user_id', finished)
      .is('completed_at', null);
  }
  return out;
}

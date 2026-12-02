-- 047_manager_actions.sql
-- Phase 5 follow-ups — what managers can do from the dashboard:
--
--   training_assignments / assignment_members
--       a topic (area, dish/SOP, or specific facts) assigned to people with a
--       due date. Done for a person when each fact in it that they train on
--       has been answered correctly at least once since it was assigned.
--       reminded_* stamps make each reminder email go out at most once.
--   practical_skills / practical_signoffs
--       hands-on skills per position (managers and admins define them) and
--       each recorded check. A first pass pays +50 XP (xp_ledger award key
--       'signoff:<user>:<skill>').
--   rank_awards
--       a professional rank a manager confirmed — needs the rank's coverage
--       and recall, and every skill for the person's role passed.
--   inbox_item_states
--       "needs your attention" items a manager dismissed or snoozed. A
--       dismissal is tied to a fingerprint, so the item returns if it
--       changes; critical gaps can only be snoozed.
--   reported_issues.item_type
--       issues can now point at a training question (or SOP), not only a dish.
--
-- Everything here is written by the manager and training functions (service
-- role); people read their own rows, company admins read all.

CREATE TABLE training_assignments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  title         text NOT NULL,
  -- {area} | {source_type, source_id} | {unit_ids}
  scope         jsonb NOT NULL,
  -- The facts it covered when it was made, so later content changes don't
  -- move the goalposts.
  unit_ids      uuid[] NOT NULL,
  due_date      date NOT NULL,
  origin        text NOT NULL DEFAULT 'manual'
                CHECK (origin IN ('manual', 'gap')),
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  created_by    uuid REFERENCES profiles(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  cancelled_at  timestamptz
);
CREATE INDEX ON training_assignments (company_id, status);

CREATE TABLE assignment_members (
  assignment_id     uuid NOT NULL REFERENCES training_assignments(id) ON DELETE CASCADE,
  user_id           uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  company_id        uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  location          text NOT NULL,
  position          text NOT NULL,
  completed_at      timestamptz,
  reminded_assigned timestamptz,
  reminded_due      timestamptz,
  reminded_overdue  timestamptz,
  PRIMARY KEY (assignment_id, user_id)
);
CREATE INDEX ON assignment_members (user_id, company_id);

CREATE TABLE practical_skills (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name         text NOT NULL,
  description  text NOT NULL DEFAULT '',
  -- Role names (location_positions.name, matched case-insensitively); empty = every role.
  roles        text[] NOT NULL DEFAULT '{}',
  is_active    boolean NOT NULL DEFAULT true,
  created_by   uuid REFERENCES profiles(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON practical_skills (company_id, is_active);

CREATE TABLE practical_signoffs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  skill_id    uuid NOT NULL REFERENCES practical_skills(id) ON DELETE CASCADE,
  result      text NOT NULL CHECK (result IN ('passed', 'needs_work')),
  notes       text NOT NULL DEFAULT '',
  signed_by   uuid REFERENCES profiles(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON practical_signoffs (user_id, company_id);

CREATE TABLE rank_awards (
  user_id     uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  company_id  uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  rank        text NOT NULL,
  awarded_by  uuid REFERENCES profiles(id) ON DELETE SET NULL,
  awarded_at  timestamptz NOT NULL DEFAULT now(),
  -- coverage, recall and skills at the time
  evidence    jsonb NOT NULL DEFAULT '{}',
  PRIMARY KEY (user_id, company_id, rank)
);

CREATE TABLE inbox_item_states (
  company_id   uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  item_key     text NOT NULL,
  status       text NOT NULL CHECK (status IN ('dismissed', 'snoozed')),
  fingerprint  text NOT NULL DEFAULT '',
  until        timestamptz,
  acted_by     uuid REFERENCES profiles(id) ON DELETE SET NULL,
  acted_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, item_key)
);

ALTER TABLE reported_issues
  ADD COLUMN item_type text NOT NULL DEFAULT 'menu_item'
  CHECK (item_type IN ('menu_item', 'sop', 'question'));

-- ── RLS: read your own, or your company's if you're its admin ───────────────

ALTER TABLE training_assignments ENABLE ROW LEVEL SECURITY;
CREATE POLICY "admins read assignments" ON training_assignments FOR SELECT TO authenticated
  USING (is_company_admin(company_id));

ALTER TABLE assignment_members ENABLE ROW LEVEL SECURITY;
CREATE POLICY "read own or admin assignment members" ON assignment_members FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR is_company_admin(company_id));

ALTER TABLE practical_skills ENABLE ROW LEVEL SECURITY;
CREATE POLICY "members read practical skills" ON practical_skills FOR SELECT TO authenticated
  USING (is_company_member(company_id));

ALTER TABLE practical_signoffs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "read own or admin signoffs" ON practical_signoffs FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR is_company_admin(company_id));

ALTER TABLE rank_awards ENABLE ROW LEVEL SECURITY;
CREATE POLICY "read own or admin rank awards" ON rank_awards FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR is_company_admin(company_id));

ALTER TABLE inbox_item_states ENABLE ROW LEVEL SECURITY;
CREATE POLICY "admins read inbox states" ON inbox_item_states FOR SELECT TO authenticated
  USING (is_company_admin(company_id));

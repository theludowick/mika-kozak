-- 045_weekly_challenges.sql
-- Phase 4b — each person's 2–3 challenges for the week, chosen from their
-- gaps by pickChallenges() in supabase/functions/_shared/engagement.ts when
-- the week's first Train home loads. Only the choice is stored: progress is
-- counted from that week's xp_ledger rows and streak_credits, and a finished
-- challenge pays +40 XP once through its xp_ledger award key
-- ('challenge:<user>:<company>:<week>:<code>').

CREATE TABLE weekly_challenges (
  user_id       uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  company_id    uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  -- Monday of the week, in the location's calendar.
  week_start    date NOT NULL,
  code          text NOT NULL,
  target        integer NOT NULL CHECK (target > 0),
  rule_version  integer NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, company_id, week_start, code)
);

-- Written only by the training function (service role).
ALTER TABLE weekly_challenges ENABLE ROW LEVEL SECURITY;
CREATE POLICY "read own or admin weekly challenges" ON weekly_challenges FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR is_company_admin(company_id));

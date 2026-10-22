-- 018_gamification_core_tables.sql
-- Phase 2 gamification, part 1: points/streak counters, points ledger, and
-- achievements. See 020_gamification_functions.sql for the single write path
-- (record_quiz_gamification) — these tables intentionally have NO client
-- write policy; all mutation happens inside that SECURITY DEFINER function.
--
-- Design: incremental counters on user_stats, not live aggregation over
-- quiz_attempts/quiz_responses — at tens-of-thousands-of-users scale (see
-- project_scale_target memory) a counter read is one indexed point lookup,
-- while live aggregation would be a scan-ish query on every Home/Profile
-- render. Correctness/idempotency is protected by points_ledger's
-- UNIQUE(attempt_id, reason) — a retried award can never double-count.

-- ── quiz_attempts: Quiz of the Day tracking ─────────────────────────────────

ALTER TABLE quiz_attempts ADD COLUMN is_quiz_of_day boolean NOT NULL DEFAULT false;
ALTER TABLE quiz_attempts ADD COLUMN quiz_of_day_date date;

-- Partial index: only QOTD attempts are looked up by date, and they're a
-- small minority of all attempts.
CREATE INDEX quiz_attempts_qotd_user_date_idx
  ON quiz_attempts (user_id, quiz_of_day_date)
  WHERE is_quiz_of_day = true;

-- ── user_stats ───────────────────────────────────────────────────────────────

CREATE TABLE user_stats (
  user_id                 uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  total_points            integer NOT NULL DEFAULT 0,
  total_correct_answers   integer NOT NULL DEFAULT 0,
  total_quiz_attempts     integer NOT NULL DEFAULT 0,
  current_streak          integer NOT NULL DEFAULT 0,
  longest_streak          integer NOT NULL DEFAULT 0,
  last_activity_date      date,       -- UTC date — see record_quiz_gamification()
  freezes_available       integer NOT NULL DEFAULT 1,  -- starter freeze; earning more is a follow-up product decision
  freezes_used_total      integer NOT NULL DEFAULT 0,
  updated_at              timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE user_stats ENABLE ROW LEVEL SECURITY;

CREATE POLICY "users can read their own stats"
  ON user_stats FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "admins can read all stats"
  ON user_stats FOR SELECT
  USING ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

-- No INSERT/UPDATE/DELETE policy for `authenticated` — all writes happen via
-- record_quiz_gamification() (020), a SECURITY DEFINER function that bypasses
-- RLS by running as the function owner.

-- Read-time "lazy" streak projection. Because the stored current_streak only
-- updates on quiz completion, a user who silently lapsed (missed too many
-- days, no freeze available) would otherwise see a stale, inflated streak
-- until their next attempt. This view recomputes the *displayed* streak on
-- every SELECT — zero writes, zero cron job — so Home/Profile always show the
-- true state; the stored value only catches up (and truly resets) the next
-- time the user completes an attempt.
CREATE VIEW user_stats_effective WITH (security_invoker = true) AS
SELECT
  us.*,
  CASE WHEN us.last_activity_date IS NULL THEN NULL
       ELSE ((now() AT TIME ZONE 'utc')::date - us.last_activity_date)
  END AS days_since_activity,
  CASE
    WHEN us.last_activity_date IS NULL THEN 0
    WHEN ((now() AT TIME ZONE 'utc')::date - us.last_activity_date) <= 1 THEN us.current_streak
    WHEN us.freezes_available >= (((now() AT TIME ZONE 'utc')::date - us.last_activity_date) - 1) THEN us.current_streak
    ELSE 0
  END AS effective_current_streak,
  (us.last_activity_date IS NOT NULL
    AND ((now() AT TIME ZONE 'utc')::date - us.last_activity_date) = 1) AS streak_at_risk
FROM user_stats us;

-- ── points_ledger (idempotency + audit trail) ───────────────────────────────

CREATE TABLE points_ledger (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  attempt_id   uuid NOT NULL REFERENCES quiz_attempts(id) ON DELETE CASCADE,
  points       integer NOT NULL,
  reason       text NOT NULL,   -- 'correct_answers' | 'quiz_of_day_bonus' | 'quest:<quest_code>'
  created_at   timestamptz NOT NULL DEFAULT now(),

  UNIQUE (attempt_id, reason)   -- the idempotency guard record_quiz_gamification() relies on
);

CREATE INDEX ON points_ledger (user_id, created_at);

ALTER TABLE points_ledger ENABLE ROW LEVEL SECURITY;

CREATE POLICY "users can read their own points ledger"
  ON points_ledger FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "admins can read all points ledger"
  ON points_ledger FOR SELECT USING ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

-- ── achievements (definitions) ──────────────────────────────────────────────

CREATE TABLE achievements (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code           text NOT NULL UNIQUE,
  name           text NOT NULL,
  description    text NOT NULL,
  icon           text NOT NULL,    -- emoji glyph, rendered directly as <Text> — matches the
                                    -- app's existing plain-emoji-as-icon convention
  criteria_type  text NOT NULL,    -- 'streak_days' | 'total_correct' | 'total_points'
  criteria_value integer NOT NULL,
  sort_order     integer NOT NULL DEFAULT 0,
  is_active      boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT criteria_type_values CHECK (criteria_type IN ('streak_days', 'total_correct', 'total_points'))
);

ALTER TABLE achievements ENABLE ROW LEVEL SECURITY;
CREATE POLICY "anyone can read achievements" ON achievements FOR SELECT TO public USING (true);
CREATE POLICY "admins can manage achievements" ON achievements FOR ALL TO authenticated
  USING ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
  WITH CHECK ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

-- v1 fixed rule set — no admin authoring UI in this pass (small, global,
-- rarely-changing config; the "scale to thousands" concern is about
-- per-location/employee data, not this table).
INSERT INTO achievements (code, name, description, icon, criteria_type, criteria_value, sort_order) VALUES
  ('streak_3',    'Warm Streak',     'Complete a quiz 3 days in a row',       '🔥', 'streak_days',   3,    10),
  ('streak_7',    'Week Streak',     'Complete a quiz 7 days in a row',       '🔥', 'streak_days',   7,    20),
  ('streak_30',   'Monthly Streak',  'Complete a quiz 30 days in a row',      '🔥', 'streak_days',   30,   30),
  ('correct_50',  'Half Century',    'Answer 50 questions correctly',         '⭐', 'total_correct', 50,   40),
  ('correct_100', 'Century Club',    'Answer 100 questions correctly',        '💯', 'total_correct', 100,  50),
  ('correct_500', 'Trivia Master',   'Answer 500 questions correctly',        '🏆', 'total_correct', 500,  60),
  ('points_500',  'Point Getter',    'Earn 500 points',                       '🪙', 'total_points',  500,  70),
  ('points_2000', 'Point Master',    'Earn 2000 points',                      '👑', 'total_points',  2000, 80);

-- ── user_achievements (unlock records) ──────────────────────────────────────

CREATE TABLE user_achievements (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  achievement_id uuid NOT NULL REFERENCES achievements(id) ON DELETE CASCADE,
  attempt_id     uuid REFERENCES quiz_attempts(id) ON DELETE SET NULL,  -- which attempt triggered it (traceability)
  unlocked_at    timestamptz NOT NULL DEFAULT now(),

  UNIQUE (user_id, achievement_id)
);

ALTER TABLE user_achievements ENABLE ROW LEVEL SECURITY;
CREATE POLICY "users can read their own achievements" ON user_achievements FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "admins can read all user achievements" ON user_achievements FOR SELECT
  USING ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

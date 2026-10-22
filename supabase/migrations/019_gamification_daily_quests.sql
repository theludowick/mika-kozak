-- 019_gamification_daily_quests.sql
-- Phase 2 gamification, part 2: daily quests. `category` is an extensibility
-- seam for future non-quiz quest types (e.g. "view a SOP") — widen the CHECK
-- constraint and add a new dispatch branch in record_quiz_gamification() (or
-- a follow-up record_quest_progress() helper) when that's actually needed;
-- only 'quiz' category quest types are implemented in this pass.

CREATE TABLE quest_definitions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code           text NOT NULL UNIQUE,   -- 'complete_quiz_of_day' | 'answer_n_questions'
  category       text NOT NULL DEFAULT 'quiz',
  name           text NOT NULL,
  description    text NOT NULL,
  target_value   integer NOT NULL,
  points_reward  integer NOT NULL,
  sort_order     integer NOT NULL DEFAULT 0,
  is_active      boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT category_values CHECK (category IN ('quiz'))
);

ALTER TABLE quest_definitions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "anyone can read quest definitions" ON quest_definitions FOR SELECT TO public USING (true);
CREATE POLICY "admins can manage quest definitions" ON quest_definitions FOR ALL TO authenticated
  USING ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
  WITH CHECK ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

INSERT INTO quest_definitions (code, category, name, description, target_value, points_reward, sort_order) VALUES
  ('complete_quiz_of_day', 'quiz', 'Quiz of the Day', 'Complete today''s Quiz of the Day', 1,  20, 10),
  ('answer_n_questions',   'quiz', 'Quick 15',         'Answer 15 quiz questions today',    15, 15, 20);

-- ── user_daily_quest_progress ────────────────────────────────────────────────

CREATE TABLE user_daily_quest_progress (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  quest_definition_id uuid NOT NULL REFERENCES quest_definitions(id) ON DELETE CASCADE,
  quest_date          date NOT NULL,   -- UTC date, same convention as user_stats.last_activity_date
  progress            integer NOT NULL DEFAULT 0,
  target              integer NOT NULL,  -- snapshot of target_value at creation time — admin edits to
                                          -- quest_definitions.target_value never retroactively change past days
  points_awarded      integer NOT NULL DEFAULT 0,
  completed_at        timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),

  UNIQUE (user_id, quest_definition_id, quest_date)
);

ALTER TABLE user_daily_quest_progress ENABLE ROW LEVEL SECURITY;
CREATE POLICY "users can read their own quest progress" ON user_daily_quest_progress FOR SELECT
  USING (auth.uid() = user_id);
CREATE POLICY "admins can read all quest progress" ON user_daily_quest_progress FOR SELECT
  USING ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');
-- No client INSERT/UPDATE — written only by record_quiz_gamification() (020).

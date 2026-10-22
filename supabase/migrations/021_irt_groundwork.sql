-- 021_irt_groundwork.sql
-- Phase 3: IRT groundwork only — no adaptive-selection algorithm is built
-- here. Adds the schema so nothing needs a rewrite once real data volume
-- and a calibration process exist: concepts to group questions under,
-- per-question IRT parameter slots (populated later, offline), a per-user
-- mastery table (unpopulated), and a response-count threshold + admin
-- visibility into progress toward it. quiz_responses (013) has captured
-- is_correct/response_time_ms/answered_at from day one specifically for
-- this — this migration is additive/inert until a future pass reads any
-- of the new columns/tables.

-- ── quiz_concepts ────────────────────────────────────────────────────────────
-- Seeded from the existing (currently dead) TOPIC_LIST vocabulary in
-- src/constants/topics.ts — every question from the Phase 1 pipeline gets
-- topics: [] today, so this reuses established naming rather than inventing
-- a new taxonomy. Tagging individual questions with a concept is a separate
-- future step, not part of this migration.

CREATE TABLE quiz_concepts (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code       text NOT NULL UNIQUE,
  name       text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0
);

ALTER TABLE quiz_concepts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "anyone can read quiz concepts" ON quiz_concepts FOR SELECT TO public USING (true);
CREATE POLICY "admins can manage quiz concepts" ON quiz_concepts FOR ALL TO authenticated
  USING ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
  WITH CHECK ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

INSERT INTO quiz_concepts (code, name, sort_order) VALUES
  ('explain-a-dish',              'Explain a dish',              10),
  ('describe-a-dish',             'Describe a dish',             20),
  ('guest-scenario',              'Guest Scenario',              30),
  ('general-menu-questions',      'General menu questions',      40),
  ('wine-list-knowledge',         'Wine List knowledge',         50),
  ('wine-service',                'Wine Service',                60),
  ('whats-the-dish-in-the-photo', 'What''s the dish in the photo', 70),
  ('operations',                  'Operations',                  80),
  ('non-alcoholic-drinks',        'Non alcoholic drinks',        90),
  ('cocktails-and-other-spirits', 'Cocktails and other spirits', 100);

-- ── Per-question IRT/concept columns ────────────────────────────────────────
-- Inline, not a polymorphic side-table like quiz_responses — these are
-- properties of a question (mirrors how format/locations/status already
-- live directly on these tables), not response events. All nullable, no
-- defaults; a future calibration/tagging pass populates them.

ALTER TABLE sop_questions ADD COLUMN concept_id uuid REFERENCES quiz_concepts(id) ON DELETE SET NULL;
ALTER TABLE sop_questions ADD COLUMN irt_difficulty numeric;
ALTER TABLE sop_questions ADD COLUMN irt_discrimination numeric;

ALTER TABLE menu_item_questions ADD COLUMN concept_id uuid REFERENCES quiz_concepts(id) ON DELETE SET NULL;
ALTER TABLE menu_item_questions ADD COLUMN irt_difficulty numeric;
ALTER TABLE menu_item_questions ADD COLUMN irt_discrimination numeric;

ALTER TABLE general_questions ADD COLUMN concept_id uuid REFERENCES quiz_concepts(id) ON DELETE SET NULL;
ALTER TABLE general_questions ADD COLUMN irt_difficulty numeric;
ALTER TABLE general_questions ADD COLUMN irt_discrimination numeric;

-- ── user_concept_mastery ─────────────────────────────────────────────────────
-- Unpopulated by this migration — no write policy for `authenticated` at all.
-- A future engine would write it the same way Phase 2 gamification used one
-- SECURITY DEFINER function as the sole write path.

CREATE TABLE user_concept_mastery (
  user_id          uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  concept_id       uuid NOT NULL REFERENCES quiz_concepts(id) ON DELETE CASCADE,
  mastery_estimate numeric,
  response_count   integer NOT NULL DEFAULT 0,
  updated_at       timestamptz NOT NULL DEFAULT now(),

  PRIMARY KEY (user_id, concept_id)
);

ALTER TABLE user_concept_mastery ENABLE ROW LEVEL SECURITY;
CREATE POLICY "users can read their own concept mastery" ON user_concept_mastery FOR SELECT
  USING (auth.uid() = user_id);
CREATE POLICY "admins can read all concept mastery" ON user_concept_mastery FOR SELECT
  USING ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

-- ── irt_config (singleton) ──────────────────────────────────────────────────
-- Internal admin control, not employee-visible — no public read policy.

CREATE TABLE irt_config (
  id                  boolean PRIMARY KEY DEFAULT true CHECK (id),
  response_threshold  integer NOT NULL DEFAULT 25000,
  updated_at          timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE irt_config ENABLE ROW LEVEL SECURITY;
CREATE POLICY "admins can read irt config" ON irt_config FOR SELECT
  USING ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');
CREATE POLICY "admins can update irt config" ON irt_config FOR UPDATE
  USING ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
  WITH CHECK ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

INSERT INTO irt_config (id) VALUES (true);

-- ── quiz_responses: admin-read policy ───────────────────────────────────────
-- Existing "Users can manage their own responses" (013) is FOR ALL, self-only
-- — additive here, not a replacement, so self-access is unaffected. Needed so
-- the admin response-count progress readout sees the true global total
-- rather than just the admin's own responses.

CREATE POLICY "admins can read all responses" ON quiz_responses FOR SELECT
  USING ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

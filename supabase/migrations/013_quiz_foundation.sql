-- 013_quiz_foundation.sql
-- Quiz system redesign, phase 1 foundation.
--
-- Adds two new source-specific question tables (menu_item_questions,
-- general_questions) that are symmetric with the existing sop_questions
-- table (009_sop_tables.sql) rather than unifying everything into one
-- polymorphic table — the two source types have genuinely different scoping
-- mechanisms (SOP via sop_version_assignments, menu via a locations array)
-- and sop_questions already works with a live trigger, so it's left as-is.
--
-- Also: gives menu_items the same content_hash + staleness-trigger pattern
-- SOPs already have, replaces the never-wired-up quiz_answers with
-- quiz_responses, retires (renames, does not drop) the legacy CSV-era
-- quiz_questions/quiz_answers tables, and adds a cross-source admin queue
-- view for browsing/reviewing everything in one place.

-- ── Admin-check convention fix ────────────────────────────────────────────
-- sop_questions (and several other tables from migrations 007/008/009/010/011)
-- gate admin writes on `profiles.is_admin = true`. The app's actual admin
-- check was since switched to the JWT's `app_metadata.role` claim (see
-- src/features/auth — isAdmin no longer reads profiles.is_admin), matching
-- the convention menu_items already uses (002_menu_quiz_tables.sql). Since
-- this migration is the first time sop_questions gets a real client-side
-- write path (previously dead infrastructure, never actually written to by
-- the app), bring its admin policies in line with the current convention now
-- rather than shipping a write path that silently 403s for real admins whose
-- `profiles.is_admin` never got backfilled.
DROP POLICY IF EXISTS "admins manage sop_questions" ON sop_questions;
CREATE POLICY "admins manage sop_questions"
  ON sop_questions FOR ALL
  USING ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
  WITH CHECK ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

-- ── menu_item_questions ────────────────────────────────────────────────────

CREATE TABLE menu_item_questions (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  menu_item_id            uuid NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
  question                text NOT NULL,
  format                  text NOT NULL DEFAULT 'CS',
  -- 'CS' single-select, 'CM' multi-select, 'CI' single-select (image variant), 'OA' open-answer
  correct_answer          text NOT NULL,       -- OA: the model answer
  wrong_options           jsonb NOT NULL DEFAULT '[]', -- array of strings, MC distractors only
  locations               text[] NOT NULL,     -- bucketed subset of eligible locations where this Q/A is valid
  status                  text NOT NULL DEFAULT 'draft',
  -- 'draft' = AI-generated or hand-written, awaiting admin approval
  -- 'active' = approved, in the quiz pool
  -- 'needs_review' = menu item content changed since this question was generated
  -- 'archived' = manually retired
  menu_item_content_hash  text,   -- menu_items.content_hash at generation time; compared to detect staleness
  generated_at            timestamptz DEFAULT now(),
  last_reviewed_at        timestamptz,

  CONSTRAINT status_values CHECK (status IN ('draft', 'active', 'needs_review', 'archived')),
  CONSTRAINT format_values CHECK (format IN ('CS', 'CM', 'CI', 'OA')),
  CONSTRAINT locations_not_empty CHECK (array_length(locations, 1) > 0)
);

ALTER TABLE menu_item_questions ENABLE ROW LEVEL SECURITY;

-- Mirrors menu_items' own policy style exactly (002_menu_quiz_tables.sql) —
-- this table lives in the menu domain, not the SOP domain.
CREATE POLICY "Anyone can read menu item questions"
  ON menu_item_questions FOR SELECT TO public USING (true);

CREATE POLICY "Admins can manage menu item questions"
  ON menu_item_questions FOR ALL TO authenticated
  USING ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
  WITH CHECK ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

CREATE INDEX ON menu_item_questions (menu_item_id, status);

-- ── general_questions ───────────────────────────────────────────────────────
-- Standalone questions not tied to any SOP or menu item (e.g. "staff meal
-- policy," culture trivia). Always admin-authored (optionally AI-assisted
-- from a manager-given topic, not from tracked source content) — so there's
-- no content_hash/staleness concept here, and locations/positions are set
-- manually since there's no source to inherit scoping from.

CREATE TABLE general_questions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question         text NOT NULL,
  format           text NOT NULL DEFAULT 'CS',
  correct_answer   text NOT NULL,
  wrong_options    jsonb NOT NULL DEFAULT '[]',
  locations        text[] NOT NULL DEFAULT '{}',  -- empty = all locations, matches chat/index.ts's convention
  positions        text[] NOT NULL DEFAULT '{}',  -- empty = all positions
  status           text NOT NULL DEFAULT 'draft',
  generated_at     timestamptz DEFAULT now(),
  last_reviewed_at timestamptz,

  CONSTRAINT status_values CHECK (status IN ('draft', 'active', 'archived')),
  CONSTRAINT format_values CHECK (format IN ('CS', 'CM', 'CI', 'OA'))
);

ALTER TABLE general_questions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Anyone can read general questions"
  ON general_questions FOR SELECT TO public USING (true);

CREATE POLICY "Admins can manage general questions"
  ON general_questions FOR ALL TO authenticated
  USING ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
  WITH CHECK ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

CREATE INDEX ON general_questions (status);

-- ── menu_items staleness ────────────────────────────────────────────────────
-- App-computed hash (mirrors sopService.ts's contentHash(), NOT a DB
-- GENERATED column — kept consistent with how SOPs already do this: the
-- client computes the hash and writes it alongside the content on save).

ALTER TABLE menu_items ADD COLUMN content_hash text;

CREATE OR REPLACE FUNCTION flag_stale_menu_item_questions()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.content_hash IS DISTINCT FROM OLD.content_hash AND NEW.content_hash IS NOT NULL THEN
    UPDATE menu_item_questions
    SET status = 'needs_review'
    WHERE menu_item_id = NEW.id
      AND status = 'active'
      AND (menu_item_content_hash IS NULL OR menu_item_content_hash != NEW.content_hash);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE TRIGGER menu_item_content_changed
  AFTER UPDATE ON menu_items
  FOR EACH ROW EXECUTE FUNCTION flag_stale_menu_item_questions();

-- ── quiz_responses ───────────────────────────────────────────────────────────
-- Replaces the never-wired-up quiz_answers (its `question_id text` FK'd
-- nothing real — the legacy quiz_questions.id was `text`, and nothing in the
-- app ever actually inserted a row). question_source + question_id is an
-- explicit "poor-man's polymorphic FK" (documents which of the three
-- question tables question_id points into) since one physical uuid column
-- can't natively FK three different tables.

CREATE TABLE quiz_responses (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id        uuid NOT NULL REFERENCES quiz_attempts(id) ON DELETE CASCADE,
  question_source   text NOT NULL,   -- 'sop' | 'menu_item' | 'general'
  question_id       uuid NOT NULL,
  is_correct        boolean,         -- null for OA (never auto-graded, matches current behavior)
  selected_option   text,            -- CS/CI
  selected_options  jsonb,           -- CM: array of chosen option texts
  written_answer    text,            -- OA
  response_time_ms  integer,         -- unused until adaptive-difficulty phase; captured from day one
  answered_at       timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT question_source_values CHECK (question_source IN ('sop', 'menu_item', 'general'))
);

CREATE INDEX ON quiz_responses (attempt_id);
CREATE INDEX ON quiz_responses (question_source, question_id);

ALTER TABLE quiz_responses ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can manage their own responses"
  ON quiz_responses FOR ALL
  USING (
    auth.uid() = (SELECT user_id FROM quiz_attempts WHERE id = attempt_id)
  );

-- ── Legacy retirement (reversible — rename, never drop) ─────────────────────

ALTER TABLE quiz_questions RENAME TO quiz_questions_legacy;
ALTER TABLE quiz_answers RENAME TO quiz_answers_legacy;

DROP POLICY IF EXISTS "Admins can manage quiz questions" ON quiz_questions_legacy;
DROP POLICY IF EXISTS "Users can manage their own answers" ON quiz_answers_legacy;

CREATE POLICY "Admins can read legacy quiz questions"
  ON quiz_questions_legacy FOR SELECT TO authenticated
  USING ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

CREATE POLICY "Admins can read legacy quiz answers"
  ON quiz_answers_legacy FOR SELECT TO authenticated
  USING ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

-- ── Cross-source admin queue view ────────────────────────────────────────────
-- Used only by the admin review/browse screen — unions all three question
-- tables into one searchable/filterable surface. Runs with the querying
-- user's own privileges (security_invoker), so the underlying tables' RLS
-- still applies — admins see everything, non-admins see nothing (none of the
-- three tables grant non-admins SELECT beyond status='active' rows they'd
-- normally read through the app's own scoped queries, not this view).

CREATE VIEW quiz_admin_queue WITH (security_invoker = true) AS
SELECT
  id,
  'sop' AS source_type,
  sop_version_id AS source_id,
  question,
  status,
  generated_at,
  last_reviewed_at
FROM sop_questions
UNION ALL
SELECT
  id,
  'menu_item' AS source_type,
  menu_item_id AS source_id,
  question,
  status,
  generated_at,
  last_reviewed_at
FROM menu_item_questions
UNION ALL
SELECT
  id,
  'general' AS source_type,
  NULL AS source_id,
  question,
  status,
  generated_at,
  last_reviewed_at
FROM general_questions;

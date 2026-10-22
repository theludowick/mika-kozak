-- 014_quiz_context_and_glossary.sql
-- Precise staleness re-checking + AI-generation context-awareness support.
--
-- source_snippet lets the Review Queue distinguish "this SOP/item changed
-- somewhere" (the existing coarse content_hash trigger, unavoidably
-- whole-document) from "this SPECIFIC question's source passage actually
-- changed" (checked live, by substring-presence, when an admin opens a
-- needs_review item) — so an unrelated edit gets a one-click "still
-- accurate" dismiss instead of forcing a full re-review.
--
-- headers + glossary_terms both feed AI generation (and eventually chat)
-- richer context than "title + category" alone, so cross-SOP references
-- (e.g. an abbreviation defined in a different document) don't get
-- silently guessed at.

ALTER TABLE sop_questions       ADD COLUMN source_snippet text;
ALTER TABLE menu_item_questions ADD COLUMN source_snippet text;

-- SOP section headings, cached alongside content_hash at save time (see
-- sopService.ts's contentHash() precedent — computed client-side, not a DB
-- generated column). Empty array until the app starts populating it.
ALTER TABLE sop_versions ADD COLUMN headers text[] NOT NULL DEFAULT '{}';

-- ── glossary_terms ───────────────────────────────────────────────────────────
-- AI-proposed, admin-reviewed. Never requires a manager to proactively seed
-- it — entries get proposed automatically whenever generation (or chat)
-- encounters a term it isn't confident about.

CREATE TABLE glossary_terms (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  term              text NOT NULL,
  definition        text NOT NULL,
  status            text NOT NULL DEFAULT 'draft', -- 'draft' | 'active' | 'archived'
  first_seen_source_type text,   -- 'sop' | 'menu_item', nullable (manually-added terms have none)
  first_seen_source_id   uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT status_values CHECK (status IN ('draft', 'active', 'archived')),
  CONSTRAINT term_unique UNIQUE (term)
);

ALTER TABLE glossary_terms ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Anyone can read glossary terms"
  ON glossary_terms FOR SELECT TO public USING (true);

CREATE POLICY "Admins can manage glossary terms"
  ON glossary_terms FOR ALL TO authenticated
  USING ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
  WITH CHECK ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

CREATE INDEX ON glossary_terms (status);

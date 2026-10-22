-- 015_legacy_import_tracking.sql
-- Bookkeeping for the one-time best-effort legacy quiz data migration
-- (scripts/migrate-legacy-quiz.mjs). Lets the script be safely re-run
-- (idempotent) and gives the future admin Review Queue a "legacy cleanup"
-- tab to query directly instead of recomputing candidates from scratch.

ALTER TABLE quiz_questions_legacy
  ADD COLUMN import_status     text NOT NULL DEFAULT 'pending',
  -- 'pending' = not yet processed
  -- 'migrated' = confidently auto-matched, inserted into menu_item_questions
  -- 'ambiguous' = multiple candidate menu_items, needs admin pick
  -- 'unmatched' = no candidate menu_items found, needs admin action
  ADD COLUMN import_candidates jsonb;  -- [{id, name}] suggestions for ambiguous/unmatched rows

ALTER TABLE quiz_questions_legacy
  ADD CONSTRAINT import_status_values
  CHECK (import_status IN ('pending', 'migrated', 'ambiguous', 'unmatched'));

-- 016_admin_queue_view_fields.sql
-- quiz_admin_queue (013_quiz_foundation.sql) only exposed id/source/question/
-- status — not enough for the Review Queue's edit modal to actually show a
-- question's current answer/options, which would have silently blanked them
-- out on save. Add correct_answer/wrong_options/format/locations (NULL where
-- a source table doesn't have the column, e.g. sop_questions has no format).
--
-- New columns are appended after the original ones (not interleaved) —
-- CREATE OR REPLACE VIEW requires existing columns to keep their original
-- names/positions; only trailing columns may be added.

CREATE OR REPLACE VIEW quiz_admin_queue WITH (security_invoker = true) AS
SELECT
  id,
  'sop' AS source_type,
  sop_version_id AS source_id,
  question,
  status,
  generated_at,
  last_reviewed_at,
  correct_answer,
  wrong_options,
  NULL::text AS format,
  NULL::text[] AS locations
FROM sop_questions
UNION ALL
SELECT
  id,
  'menu_item' AS source_type,
  menu_item_id AS source_id,
  question,
  status,
  generated_at,
  last_reviewed_at,
  correct_answer,
  wrong_options,
  format,
  locations
FROM menu_item_questions
UNION ALL
SELECT
  id,
  'general' AS source_type,
  NULL AS source_id,
  question,
  status,
  generated_at,
  last_reviewed_at,
  correct_answer,
  wrong_options,
  format,
  locations
FROM general_questions;

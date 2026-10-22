-- 017_admin_queue_source_label.sql
-- Review Queue rows showed only question text + status — an admin reviewing
-- "What must be done before processing a refund?" had no way to tell which
-- SOP or menu item it belonged to without cross-referencing by memory. Add a
-- human-readable source_label: "<SOP title> (<version name>)" for sop rows,
-- "<menu item name>" for menu_item rows, "General" for standalone rows.
--
-- Appended as a trailing column, same pattern as 016.

CREATE OR REPLACE VIEW quiz_admin_queue WITH (security_invoker = true) AS
SELECT
  sq.id,
  'sop' AS source_type,
  sq.sop_version_id AS source_id,
  sq.question,
  sq.status,
  sq.generated_at,
  sq.last_reviewed_at,
  sq.correct_answer,
  sq.wrong_options,
  NULL::text AS format,
  NULL::text[] AS locations,
  (s.title || ' (' || sv.name || ')') AS source_label
FROM sop_questions sq
LEFT JOIN sop_versions sv ON sv.id = sq.sop_version_id
LEFT JOIN sops s ON s.id = sv.sop_id
UNION ALL
SELECT
  miq.id,
  'menu_item' AS source_type,
  miq.menu_item_id AS source_id,
  miq.question,
  miq.status,
  miq.generated_at,
  miq.last_reviewed_at,
  miq.correct_answer,
  miq.wrong_options,
  miq.format,
  miq.locations,
  mi.name AS source_label
FROM menu_item_questions miq
LEFT JOIN menu_items mi ON mi.id = miq.menu_item_id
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
  locations,
  'General' AS source_label
FROM general_questions;

-- 030_edit_history_nullable_editor.sql
-- edit_history.edited_by defaulted to auth.uid() NOT NULL (026_edit_history.sql),
-- which is fine for authenticated app writes but breaks for any backend/script
-- write via the service role key — auth.uid() is NULL there, so the trigger's
-- INSERT into edit_history violates the NOT NULL constraint and rolls back the
-- whole UPDATE. Surfaced by scripts/backfill-sop-headers.mjs (a service-role
-- backfill of sop_versions.headers/content_text).
--
-- Made nullable: NULL means "no interactively logged-in user — a backend/
-- service process made this change," which is accurate and still preserves
-- the FK to profiles when a real user did edit. The only reader
-- (editHistoryService.ts) already falls back to 'Unknown' for a null
-- profile relation, so this is a no-op for the existing UI.

ALTER TABLE edit_history ALTER COLUMN edited_by DROP NOT NULL;

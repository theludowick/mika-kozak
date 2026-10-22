-- 028_menu_rich_text_columns.sql
-- Phase 7: menu item fields become block-based rich text (same BlockNote-style
-- shape as sop_versions.content), reusing the SOP editor's components instead
-- of a second, parallel plain-text system.
--
-- Staged rollout across two migrations + a backfill script, mirroring how
-- this repo already handles big data transforms (see scripts/notion-migrate.mjs,
-- scripts/migrate-legacy-quiz.mjs):
--   1. THIS migration: add new jsonb block columns + derived plain-text mirror
--      columns, additive only. Old plain-text columns untouched, app keeps
--      working exactly as before.
--   2. scripts/backfill-menu-rich-text.mjs: converts every existing plain-text
--      value (base fields AND per-location overrides) into block content,
--      re-parsing the *bold*/_italic_ markdown-lite markers MenuItemDetailScreen's
--      FormattedText hack already rendered specially, so existing formatting
--      is preserved rather than showing literal asterisks after cutover.
--   3. Migration 029 (once the backfill is verified and app code is deployed
--      reading/writing the new columns): drop the old plain columns, rename
--      the `_blocks` columns to the original field names, and update
--      log_menu_item_edit() (026) to diff the `_text` mirror columns instead.
--
-- `_text` columns exist per field (not just ingredients, which is the only one
-- currently searched) so migration 029's edit-history trigger can diff
-- human-readable text instead of raw jsonb -- same reasoning as sop_versions'
-- content_text (025).

ALTER TABLE menu_items
  ADD COLUMN ingredients_blocks  jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN description_blocks  jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN presentation_blocks jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN takeout_blocks      jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN facts_blocks        jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN upsell_blocks       jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN ingredients_text    text NOT NULL DEFAULT '',
  ADD COLUMN description_text    text NOT NULL DEFAULT '',
  ADD COLUMN presentation_text   text NOT NULL DEFAULT '',
  ADD COLUMN takeout_text        text NOT NULL DEFAULT '',
  ADD COLUMN facts_text          text NOT NULL DEFAULT '',
  ADD COLUMN upsell_text         text NOT NULL DEFAULT '';

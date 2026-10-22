-- 026_edit_history.sql
-- "Who edited this and what changed" for menu_items and sop_versions —
-- quiz tables intentionally excluded (quiz feature is being rebuilt
-- separately). Capped at 20 rows per (entity_type, entity_id), field-level
-- diffs only (like Google Sheets' cell history), not full before/after row
-- snapshots. Implemented as AFTER UPDATE triggers rather than app-level
-- logging so every write path is covered automatically, including any added
-- later — nothing to remember to call.

CREATE TABLE edit_history (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type text NOT NULL CHECK (entity_type IN ('menu_item', 'sop_version')),
  entity_id  uuid NOT NULL,
  field      text NOT NULL,
  old_value  text,
  new_value  text,
  edited_by  uuid NOT NULL DEFAULT auth.uid() REFERENCES profiles(id),
  edited_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX edit_history_entity_idx ON edit_history (entity_type, entity_id, edited_at DESC);

ALTER TABLE edit_history ENABLE ROW LEVEL SECURITY;

CREATE POLICY "admins manage edit_history"
  ON edit_history FOR ALL TO authenticated
  USING ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
  WITH CHECK ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

-- Trim to the 20 most recent rows per entity, run after every insert.
CREATE OR REPLACE FUNCTION trim_edit_history() RETURNS TRIGGER AS $$
BEGIN
  DELETE FROM edit_history
  WHERE entity_type = NEW.entity_type AND entity_id = NEW.entity_id
    AND id NOT IN (
      SELECT id FROM edit_history
      WHERE entity_type = NEW.entity_type AND entity_id = NEW.entity_id
      ORDER BY edited_at DESC
      LIMIT 20
    );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER edit_history_trim
  AFTER INSERT ON edit_history
  FOR EACH ROW EXECUTE FUNCTION trim_edit_history();

-- ── menu_items ───────────────────────────────────────────────────────────────
-- Not SECURITY DEFINER: menu_items writes are already admin-only
-- (002_menu_quiz_tables.sql), so this runs as that same admin and naturally
-- satisfies edit_history's admin-only RLS above.
CREATE OR REPLACE FUNCTION log_menu_item_edit() RETURNS TRIGGER AS $$
BEGIN
  IF OLD.name IS DISTINCT FROM NEW.name THEN
    INSERT INTO edit_history (entity_type, entity_id, field, old_value, new_value) VALUES ('menu_item', NEW.id, 'name', OLD.name, NEW.name);
  END IF;
  IF OLD.category IS DISTINCT FROM NEW.category THEN
    INSERT INTO edit_history (entity_type, entity_id, field, old_value, new_value) VALUES ('menu_item', NEW.id, 'category', OLD.category, NEW.category);
  END IF;
  IF OLD.sub_category IS DISTINCT FROM NEW.sub_category THEN
    INSERT INTO edit_history (entity_type, entity_id, field, old_value, new_value) VALUES ('menu_item', NEW.id, 'sub_category', OLD.sub_category, NEW.sub_category);
  END IF;
  IF OLD.ingredients IS DISTINCT FROM NEW.ingredients THEN
    INSERT INTO edit_history (entity_type, entity_id, field, old_value, new_value) VALUES ('menu_item', NEW.id, 'ingredients', OLD.ingredients, NEW.ingredients);
  END IF;
  IF OLD.description IS DISTINCT FROM NEW.description THEN
    INSERT INTO edit_history (entity_type, entity_id, field, old_value, new_value) VALUES ('menu_item', NEW.id, 'description', OLD.description, NEW.description);
  END IF;
  IF OLD.presentation IS DISTINCT FROM NEW.presentation THEN
    INSERT INTO edit_history (entity_type, entity_id, field, old_value, new_value) VALUES ('menu_item', NEW.id, 'presentation', OLD.presentation, NEW.presentation);
  END IF;
  IF OLD.takeout IS DISTINCT FROM NEW.takeout THEN
    INSERT INTO edit_history (entity_type, entity_id, field, old_value, new_value) VALUES ('menu_item', NEW.id, 'takeout', OLD.takeout, NEW.takeout);
  END IF;
  IF OLD.facts IS DISTINCT FROM NEW.facts THEN
    INSERT INTO edit_history (entity_type, entity_id, field, old_value, new_value) VALUES ('menu_item', NEW.id, 'facts', OLD.facts, NEW.facts);
  END IF;
  IF OLD.upsell IS DISTINCT FROM NEW.upsell THEN
    INSERT INTO edit_history (entity_type, entity_id, field, old_value, new_value) VALUES ('menu_item', NEW.id, 'upsell', OLD.upsell, NEW.upsell);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER menu_item_edit_history
  AFTER UPDATE ON menu_items
  FOR EACH ROW EXECUTE FUNCTION log_menu_item_edit();

-- ── sop_versions ─────────────────────────────────────────────────────────────
-- content_text (migration 025) already gives a plain-text extraction on every
-- save, so the content diff reuses it directly instead of re-deriving text
-- from the jsonb content column in SQL.
CREATE OR REPLACE FUNCTION log_sop_version_edit() RETURNS TRIGGER AS $$
BEGIN
  IF OLD.name IS DISTINCT FROM NEW.name THEN
    INSERT INTO edit_history (entity_type, entity_id, field, old_value, new_value) VALUES ('sop_version', NEW.id, 'name', OLD.name, NEW.name);
  END IF;
  IF OLD.content_text IS DISTINCT FROM NEW.content_text THEN
    INSERT INTO edit_history (entity_type, entity_id, field, old_value, new_value) VALUES ('sop_version', NEW.id, 'content', OLD.content_text, NEW.content_text);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER sop_version_edit_history
  AFTER UPDATE ON sop_versions
  FOR EACH ROW EXECUTE FUNCTION log_sop_version_edit();

-- 046_menu_soft_delete.sql
-- Trash for menu items that can be undone. "Move to trash" used to copy a
-- plain-text snapshot into menu_items_trash and delete the dish — losing its
-- rich text, photos and order. Now trashing only marks the dish (deleted_at):
--
--   • staff stop seeing it (the read policy hides it from non-admins; admin
--     screens and the edge functions filter it out themselves)
--   • its training facts are retired in the same moment, and come back on
--     restore (matched by retired_at = deleted_at)
--   • restore clears the mark; "delete forever", or 30 days in the trash,
--     removes it for good (photos cascade)
--
-- menu_items_trash keeps the few rows trashed the old way; the app can
-- restore those as plain-text dishes.

ALTER TABLE menu_items
  ADD COLUMN deleted_at timestamptz,
  ADD COLUMN deleted_by uuid REFERENCES profiles(id) ON DELETE SET NULL;
CREATE INDEX ON menu_items (company_id, deleted_at) WHERE deleted_at IS NOT NULL;

DROP POLICY "members read menu items" ON menu_items;
CREATE POLICY "members read menu items" ON menu_items FOR SELECT TO authenticated
  USING (is_company_member(company_id) AND (deleted_at IS NULL OR is_company_admin(company_id)));

-- ── Trash, restore, delete forever ──────────────────────────────────────────

CREATE FUNCTION trash_menu_items(p_ids uuid[])
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_count integer;
BEGIN
  WITH trashed AS (
    UPDATE menu_items
       SET deleted_at = now(), deleted_by = auth.uid()
     WHERE id = ANY(p_ids) AND deleted_at IS NULL AND is_company_admin(company_id)
    RETURNING id
  ), units AS (
    UPDATE knowledge_units
       SET status = 'retired', retired_at = now()
     WHERE source_type = 'menu_item' AND status = 'active'
       AND source_id IN (SELECT id FROM trashed)
  )
  SELECT count(*) INTO v_count FROM trashed;
  RETURN v_count;
END;
$$;

CREATE FUNCTION restore_menu_items(p_ids uuid[])
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_count integer;
BEGIN
  -- Only the facts retired by the trashing itself come back; anything the
  -- content engine retired earlier stays retired.
  UPDATE knowledge_units u
     SET status = 'active', retired_at = NULL
    FROM menu_items m
   WHERE m.id = ANY(p_ids) AND m.deleted_at IS NOT NULL AND is_company_admin(m.company_id)
     AND u.source_type = 'menu_item' AND u.source_id = m.id
     AND u.status = 'retired' AND u.retired_at = m.deleted_at;

  UPDATE menu_items
     SET deleted_at = NULL, deleted_by = NULL
   WHERE id = ANY(p_ids) AND deleted_at IS NOT NULL AND is_company_admin(company_id);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

CREATE FUNCTION purge_menu_items(p_ids uuid[])
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_count integer;
BEGIN
  DELETE FROM menu_items
   WHERE id = ANY(p_ids) AND deleted_at IS NOT NULL AND is_company_admin(company_id);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

-- Run daily by pg_cron: anything in the trash for 30 days is removed.
CREATE FUNCTION purge_old_menu_trash()
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_count integer;
BEGIN
  DELETE FROM menu_items WHERE deleted_at < now() - interval '30 days';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION trash_menu_items(uuid[]), restore_menu_items(uuid[]),
  purge_menu_items(uuid[]), purge_old_menu_trash() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION trash_menu_items(uuid[]), restore_menu_items(uuid[]),
  purge_menu_items(uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION purge_old_menu_trash() TO service_role;

SELECT cron.schedule('mika-purge-menu-trash', '17 10 * * *', 'SELECT purge_old_menu_trash()');

-- ── Photo questions skip trashed dishes ─────────────────────────────────────
-- Same as 040 apart from "AND m.deleted_at IS NULL" in both places, so a
-- trashed dish neither keeps nor regains photo questions.

CREATE OR REPLACE FUNCTION sync_photo_questions(p_company uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_item     record;
  v_unit     uuid;
  v_noun     text;
  v_added    integer := 0;
  v_retired  integer := 0;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT is_company_admin(p_company) THEN
    RAISE EXCEPTION 'company admins only' USING ERRCODE = '42501';
  END IF;

  -- Retire photo units whose dish is gone, trashed, excluded, or has no photos left.
  WITH gone AS (
    UPDATE knowledge_units u
    SET status = 'retired', retired_at = now()
    WHERE u.company_id = p_company AND u.kind = 'photo' AND u.status = 'active'
      AND NOT EXISTS (
        SELECT 1 FROM menu_items m
        WHERE m.id = u.source_id AND m.category IS DISTINCT FROM 'Merch'
          AND m.deleted_at IS NULL
          AND EXISTS (SELECT 1 FROM menu_item_photos p WHERE p.menu_item_id = m.id)
      )
    RETURNING u.id
  ), q AS (
    UPDATE questions SET status = 'retired', updated_at = now()
    WHERE unit_id IN (SELECT id FROM gone) AND status <> 'retired'
  )
  SELECT count(*) INTO v_retired FROM gone;

  -- Add them for photographed dishes that don't have them yet.
  FOR v_item IN
    SELECT m.id, m.name, m.category, m.locations
    FROM menu_items m
    WHERE m.company_id = p_company
      AND m.category IS DISTINCT FROM 'Merch'
      AND m.deleted_at IS NULL
      AND EXISTS (SELECT 1 FROM menu_item_photos p WHERE p.menu_item_id = m.id)
      AND NOT EXISTS (
        SELECT 1 FROM knowledge_units u
        WHERE u.source_id = m.id AND u.kind = 'photo' AND u.status = 'active'
      )
  LOOP
    v_noun := CASE WHEN v_item.category IN ('Dishes', 'Family packs', 'Bakery') THEN 'dish' ELSE 'drink' END;

    INSERT INTO knowledge_units (
      company_id, source_type, source_id, source_hash, topic, statement, source_quote,
      locations, importance, kind
    ) VALUES (
      p_company, 'menu_item', v_item.id, 'photo', 'presentation_serving',
      'What the ' || v_item.name || ' looks like.', '',
      COALESCE(v_item.locations, '{}'), 'core', 'photo'
    ) RETURNING id INTO v_unit;

    PERFORM insert_question(
      p_company, v_unit, 'image_single', 1::smallint, 'photo', 'active',
      'Which ' || v_noun || ' is this?',
      jsonb_build_object('mode', 'identify', 'menu_item_id', v_item.id),
      '{}', jsonb_build_object('menu_item_id', v_item.id),
      'This is the ' || v_item.name || '.'
    );
    PERFORM insert_question(
      p_company, v_unit, 'image_single', 2::smallint, 'photo', 'active',
      'Which photo shows the ' || v_item.name || '?',
      jsonb_build_object('mode', 'pick', 'menu_item_id', v_item.id),
      '{}', jsonb_build_object('menu_item_id', v_item.id),
      'This is what the ' || v_item.name || ' looks like.'
    );
    v_added := v_added + 1;
  END LOOP;

  RETURN jsonb_build_object('dishes_added', v_added, 'dishes_retired', v_retired);
END;
$$;

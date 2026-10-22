-- 027_edit_locks.sql
-- Presence-based edit lock for menu_items/sop_versions (quiz excluded, being
-- rebuilt separately): opening an editor marks the record "being edited by X"
-- so a second admin can't enter edit mode until the first leaves. A stale
-- heartbeat (client crashed/closed without releasing) lets the next admin
-- take over automatically — no manual unstick needed.
--
-- One row per locked entity; acquiring is an atomic check-and-set inside a
-- single function call (SELECT ... FOR UPDATE then INSERT/UPDATE), so two
-- simultaneous acquire attempts can't both "win".

CREATE TABLE active_edits (
  entity_type    text NOT NULL CHECK (entity_type IN ('menu_item', 'sop_version')),
  entity_id      uuid NOT NULL,
  locked_by      uuid NOT NULL REFERENCES profiles(id),
  locked_by_name text,
  started_at     timestamptz NOT NULL DEFAULT now(),
  last_heartbeat timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (entity_type, entity_id)
);

ALTER TABLE active_edits ENABLE ROW LEVEL SECURITY;

-- Anyone authenticated can see who's editing what (needed to show "X is
-- editing this" before they even attempt to acquire the lock themselves).
CREATE POLICY "authenticated read active_edits"
  ON active_edits FOR SELECT TO authenticated
  USING (true);

-- Only admins acquire/release locks — matches the underlying tables' write
-- policies (only admins can edit menu_items/sop_versions in the first place).
CREATE POLICY "admins manage active_edits"
  ON active_edits FOR ALL TO authenticated
  USING ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
  WITH CHECK ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

CREATE OR REPLACE FUNCTION acquire_edit_lock(
  p_entity_type text,
  p_entity_id uuid,
  p_stale_after_seconds int DEFAULT 60
)
RETURNS TABLE(acquired boolean, locked_by_name text, locked_since timestamptz)
LANGUAGE plpgsql
AS $$
DECLARE
  existing active_edits%ROWTYPE;
  my_name text;
BEGIN
  SELECT full_name INTO my_name FROM profiles WHERE id = auth.uid();

  SELECT * INTO existing FROM active_edits
    WHERE entity_type = p_entity_type AND entity_id = p_entity_id
    FOR UPDATE;

  IF existing.entity_id IS NOT NULL
     AND existing.locked_by <> auth.uid()
     AND existing.last_heartbeat > now() - make_interval(secs => p_stale_after_seconds) THEN
    RETURN QUERY SELECT false, existing.locked_by_name, existing.started_at;
    RETURN;
  END IF;

  INSERT INTO active_edits (entity_type, entity_id, locked_by, locked_by_name, started_at, last_heartbeat)
  VALUES (p_entity_type, p_entity_id, auth.uid(), my_name, now(), now())
  ON CONFLICT (entity_type, entity_id) DO UPDATE
    SET locked_by = auth.uid(), locked_by_name = EXCLUDED.locked_by_name, started_at = now(), last_heartbeat = now();

  RETURN QUERY SELECT true, my_name, now();
END;
$$;

CREATE OR REPLACE FUNCTION heartbeat_edit_lock(p_entity_type text, p_entity_id uuid)
RETURNS void
LANGUAGE sql
AS $$
  UPDATE active_edits SET last_heartbeat = now()
  WHERE entity_type = p_entity_type AND entity_id = p_entity_id AND locked_by = auth.uid();
$$;

CREATE OR REPLACE FUNCTION release_edit_lock(p_entity_type text, p_entity_id uuid)
RETURNS void
LANGUAGE sql
AS $$
  DELETE FROM active_edits
  WHERE entity_type = p_entity_type AND entity_id = p_entity_id AND locked_by = auth.uid();
$$;

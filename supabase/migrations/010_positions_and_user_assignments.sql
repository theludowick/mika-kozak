-- 010_positions_and_user_assignments.sql
-- Admin-managed positions table + per-user location+position assignment

-- ── Positions ────────────────────────────────────────────────────────────────

CREATE TABLE positions (
  code       text PRIMARY KEY,
  name       text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE positions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "admins manage positions"
  ON positions FOR ALL
  USING (EXISTS (SELECT 1 FROM profiles WHERE profiles.id = auth.uid() AND profiles.is_admin = true));

CREATE POLICY "authenticated read positions"
  ON positions FOR SELECT
  USING (auth.uid() IS NOT NULL);

-- Seed from existing hardcoded POSITIONS constant
INSERT INTO positions (code, name, sort_order) VALUES
  ('server',  'Server',         0),
  ('bar',     'Bar',            1),
  ('lavka',   'Lavka',          2),
  ('welcome', 'Welcome / Host', 3),
  ('hot',     'Hot Line',       4),
  ('cold',    'Cold Line',      5),
  ('baker',   'Baker',          6),
  ('driver',  'Driver',         7),
  ('cook',    'Cook',           8),
  ('bread',   'Bread',          9);

-- ── User location+position assignments ───────────────────────────────────────

CREATE TABLE user_location_assignments (
  user_id  uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  location text NOT NULL,
  position text NOT NULL,
  PRIMARY KEY (user_id, location, position)
);

ALTER TABLE user_location_assignments ENABLE ROW LEVEL SECURITY;

-- Users can read their own assignments; admins manage all
CREATE POLICY "users read own assignments"
  ON user_location_assignments FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "admins manage all assignments"
  ON user_location_assignments FOR ALL
  USING (EXISTS (SELECT 1 FROM profiles WHERE profiles.id = auth.uid() AND profiles.is_admin = true));

CREATE INDEX ON user_location_assignments (user_id);
CREATE INDEX ON user_location_assignments (location, position);

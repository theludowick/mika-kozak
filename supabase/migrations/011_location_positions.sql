-- 011_location_positions.sql
-- Positions become fully per-location: each location owns its own set,
-- independent of other locations. Replaces global `positions` + `hidden_positions`.

CREATE TABLE location_positions (
  location   text NOT NULL,
  code       text NOT NULL,
  name       text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz DEFAULT now(),
  PRIMARY KEY (location, code)
);

ALTER TABLE location_positions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "admins manage location_positions"
  ON location_positions FOR ALL
  USING (EXISTS (SELECT 1 FROM profiles WHERE profiles.id = auth.uid() AND profiles.is_admin = true));

CREATE POLICY "authenticated read location_positions"
  ON location_positions FOR SELECT
  USING (auth.uid() IS NOT NULL);

-- Seed: every (location, position) pair that is currently visible,
-- i.e. global positions minus the per-location hidden ones.
INSERT INTO location_positions (location, code, name, sort_order)
SELECT l.loc, p.code, p.name, p.sort_order
FROM positions p
CROSS JOIN (VALUES ('VD'), ('NW'), ('LG'), ('GT'), ('NT')) AS l(loc)
WHERE NOT EXISTS (
  SELECT 1 FROM hidden_positions h
  WHERE h.location = l.loc AND h.position_code = p.code
);

-- Old tables no longer used
DROP TABLE hidden_positions;
DROP TABLE positions;

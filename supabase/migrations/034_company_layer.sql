-- 034_company_layer.sql
-- Training Center rebuild, Phase 1 step A: the company layer, additive only.
--
-- Adds companies, their locations, memberships with roles, manager location
-- scopes and platform super-admins, plus the SQL helpers every later RLS
-- policy is written against. Root content tables gain a company_id that
-- defaults to the caller's company (current_company_id()), so the app as it
-- ships today keeps inserting rows without knowing companies exist.
--
-- Nothing existing is dropped or tightened here. Step B (035) rewrites the
-- RLS policies on top of these helpers; step C retires the old
-- app_metadata.role = 'admin' checks, profiles.is_admin, the legacy
-- single-column uniques and the company_id defaults once the app passes
-- company_id itself.
--
-- Roles: platform super-admins live in platform_admins (a table rather than
-- a JWT claim, so granting/revoking takes effect immediately and is
-- auditable). Company roles are company_admin / manager / user.

-- ── Companies & locations ───────────────────────────────────────────────────

CREATE TABLE companies (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  slug        text NOT NULL UNIQUE,
  timezone    text NOT NULL DEFAULT 'America/Vancouver',
  -- Logo, colours, display name — read by the app shell once branding lands.
  branding    jsonb NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE locations (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  -- Short code stored in content arrays (menu_items.locations etc.), unique per company.
  code          text NOT NULL,
  name          text NOT NULL,
  -- NULL = use companies.timezone. Day/week boundaries (streaks, reminders) use this.
  timezone      text,
  -- Which set of menu fields this location reads (Kozak: 'eatery' → e_*, 'restaurant' → r_*).
  -- NULL for companies with a single menu.
  menu_variant  text,
  sort_order    integer NOT NULL DEFAULT 0,
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, code)
);
CREATE INDEX ON locations (company_id);

-- ── Membership & roles ──────────────────────────────────────────────────────

CREATE TABLE platform_admins (
  user_id     uuid PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE company_members (
  company_id  uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  role        text NOT NULL DEFAULT 'user',
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, user_id),
  CONSTRAINT company_role_values CHECK (role IN ('company_admin', 'manager', 'user'))
);
CREATE INDEX ON company_members (user_id);

-- Which locations a manager is responsible for. Company admins implicitly manage all.
CREATE TABLE manager_locations (
  user_id      uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  location_id  uuid NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, location_id)
);
CREATE INDEX ON manager_locations (location_id);

-- ── Helpers ─────────────────────────────────────────────────────────────────
-- SECURITY DEFINER so policies on company_members itself can call them
-- without recursing into its own RLS. All are STABLE: Postgres evaluates
-- them once per statement, not once per row.

CREATE OR REPLACE FUNCTION is_super_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM platform_admins WHERE user_id = auth.uid());
$$;

CREATE OR REPLACE FUNCTION my_company_ids()
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT company_id FROM company_members WHERE user_id = auth.uid();
$$;

-- True for super-admins, and for members of p_company holding one of p_roles.
CREATE OR REPLACE FUNCTION has_company_role(p_company uuid, p_roles text[])
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT is_super_admin() OR EXISTS (
    SELECT 1 FROM company_members
    WHERE company_id = p_company AND user_id = auth.uid() AND role = ANY (p_roles)
  );
$$;

-- Any member of the company (or a super-admin) — the read gate for company content.
CREATE OR REPLACE FUNCTION is_company_member(p_company uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT has_company_role(p_company, ARRAY['company_admin', 'manager', 'user']);
$$;

CREATE OR REPLACE FUNCTION is_company_admin(p_company uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT has_company_role(p_company, ARRAY['company_admin']);
$$;

-- Company admins manage every location; managers only the ones assigned to them.
CREATE OR REPLACE FUNCTION manages_location(p_company uuid, p_location_code text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT is_company_admin(p_company) OR EXISTS (
    SELECT 1
    FROM manager_locations ml
    JOIN locations l ON l.id = ml.location_id
    JOIN company_members cm ON cm.user_id = ml.user_id AND cm.company_id = l.company_id
    WHERE ml.user_id = auth.uid()
      AND l.company_id = p_company
      AND l.code = p_location_code
      AND cm.role = 'manager'
  );
$$;

-- Column default for company_id on content tables: the caller's company when
-- they belong to exactly one, else the only company if just one exists.
-- Callers in several companies (and service-role edge functions) must pass
-- company_id explicitly — NULL then fails the NOT NULL rather than guessing.
CREATE OR REPLACE FUNCTION current_company_id()
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN (SELECT count(*) FROM company_members WHERE user_id = auth.uid()) = 1
      THEN (SELECT company_id FROM company_members WHERE user_id = auth.uid())
    WHEN (SELECT count(*) FROM companies) = 1
      THEN (SELECT id FROM companies)
  END;
$$;

-- ── RLS on the new tables ───────────────────────────────────────────────────
-- No client writes to platform_admins or companies: super-admin tooling goes
-- through a service-role edge function. Inviting members needs the auth
-- admin API, so it goes through an edge function too; admins can still
-- change roles and manager scopes directly.

ALTER TABLE companies ENABLE ROW LEVEL SECURITY;
CREATE POLICY "members read their companies"
  ON companies FOR SELECT TO authenticated
  USING (is_company_member(id));

ALTER TABLE locations ENABLE ROW LEVEL SECURITY;
CREATE POLICY "members read company locations"
  ON locations FOR SELECT TO authenticated
  USING (is_company_member(company_id));
CREATE POLICY "company admins manage locations"
  ON locations FOR ALL TO authenticated
  USING (is_company_admin(company_id))
  WITH CHECK (is_company_admin(company_id));

ALTER TABLE platform_admins ENABLE ROW LEVEL SECURITY;
CREATE POLICY "users see their own platform role"
  ON platform_admins FOR SELECT TO authenticated
  USING (user_id = auth.uid());

ALTER TABLE company_members ENABLE ROW LEVEL SECURITY;
CREATE POLICY "members see their own memberships"
  ON company_members FOR SELECT TO authenticated
  USING (user_id = auth.uid());
CREATE POLICY "admins and managers see company members"
  ON company_members FOR SELECT TO authenticated
  USING (has_company_role(company_id, ARRAY['company_admin', 'manager']));
CREATE POLICY "company admins manage members"
  ON company_members FOR ALL TO authenticated
  USING (is_company_admin(company_id))
  WITH CHECK (is_company_admin(company_id));

ALTER TABLE manager_locations ENABLE ROW LEVEL SECURITY;
CREATE POLICY "managers see their own locations"
  ON manager_locations FOR SELECT TO authenticated
  USING (user_id = auth.uid());
CREATE POLICY "company admins manage manager locations"
  ON manager_locations FOR ALL TO authenticated
  USING (is_company_admin((SELECT company_id FROM locations WHERE id = location_id)))
  WITH CHECK (is_company_admin((SELECT company_id FROM locations WHERE id = location_id)));

-- ── Seed: Kozak ─────────────────────────────────────────────────────────────

INSERT INTO companies (name, slug, timezone) VALUES ('Kozak', 'kozak', 'America/Vancouver');

INSERT INTO locations (company_id, code, name, menu_variant, sort_order)
SELECT c.id, l.code, l.name, l.variant, l.sort_order
FROM companies c,
  (VALUES
    ('GT', 'Gastown',         'restaurant', 0),
    ('NW', 'New West',        'eatery',     1),
    ('VD', 'Victoria Drive',  'eatery',     2),
    ('LG', 'Langley',         'restaurant', 3),
    ('NT', 'North Vancouver', 'restaurant', 4)
  ) AS l(code, name, variant, sort_order)
WHERE c.slug = 'kozak';

-- Everyone with a profile joins Kozak. Today's admins (JWT role or the older
-- profiles.is_admin flag) become company admins; everyone else is a user.
INSERT INTO company_members (company_id, user_id, role)
SELECT c.id, p.id,
  CASE WHEN u.raw_app_meta_data->>'role' = 'admin' OR p.is_admin THEN 'company_admin' ELSE 'user' END
FROM profiles p
JOIN auth.users u ON u.id = p.id
CROSS JOIN companies c
WHERE c.slug = 'kozak';

-- The platform owner.
INSERT INTO platform_admins (user_id)
SELECT u.id FROM auth.users u WHERE u.email = 'theludowick@gmail.com';

-- ── company_id on root content tables ───────────────────────────────────────
-- Child tables (menu_item_photos, sop_versions, sop_version_assignments,
-- menu_item_guest_tags, menu_item_progress) inherit scope through their
-- parent in 035's policies, so they don't carry the column.

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'categories', 'sub_categories', 'menu_items', 'menu_items_trash',
    'location_positions', 'sops', 'sop_categories', 'glossary_terms',
    'reported_issues', 'user_location_assignments', 'edit_history', 'active_edits'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN company_id uuid REFERENCES companies(id) ON DELETE CASCADE', t);
    EXECUTE format('UPDATE %I SET company_id = (SELECT id FROM companies WHERE slug = %L)', t, 'kozak');
    EXECUTE format('ALTER TABLE %I ALTER COLUMN company_id SET DEFAULT current_company_id()', t);
    EXECUTE format('ALTER TABLE %I ALTER COLUMN company_id SET NOT NULL', t);
    EXECUTE format('CREATE INDEX ON %I (company_id)', t);
  END LOOP;
END $$;

-- Per-company uniqueness, added alongside the current single-column ones
-- (identical while Kozak is the only company). generate-quiz-questions still
-- upserts glossary terms ON CONFLICT (term), so the old constraints stay
-- until step C.
ALTER TABLE categories     ADD CONSTRAINT categories_company_name_key     UNIQUE (company_id, name);
ALTER TABLE sub_categories ADD CONSTRAINT sub_categories_company_name_key UNIQUE (company_id, name, category);
ALTER TABLE sop_categories ADD CONSTRAINT sop_categories_company_name_key UNIQUE (company_id, name);
ALTER TABLE glossary_terms ADD CONSTRAINT glossary_terms_company_term_key UNIQUE (company_id, term);
ALTER TABLE menu_items     ADD CONSTRAINT menu_items_company_csv_id_key   UNIQUE (company_id, csv_id);

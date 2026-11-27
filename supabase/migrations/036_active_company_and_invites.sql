-- 036_active_company_and_invites.sql
-- Training Center rebuild, Phase 1 step C (part 1): active-company scoping,
-- member invites, storage policies.
--
-- 1. Active company. The app sends the company it's acting in as an
--    x-company-id request header (src/lib/supabase.ts). Super-admins pass
--    every company check, so without this a super-admin switched into
--    company B would see Kozak's menu mixed into B's, and new rows would
--    default to Kozak (their only membership). Now a super-admin's access is
--    limited to the header's company when one is sent, and
--    current_company_id() — the company_id column default — prefers it.
--    Ordinary members are unaffected: their memberships decide what they see.
--
-- 2. Invites. find_user_id_by_email (service role only) lets the
--    invite-member edge function reuse an existing account;
--    company_member_directory gives company admins the People list with
--    emails, which live in auth.users and can't be read from the client.
--
-- 3. Storage. The upload policy on storage.objects had no bucket filter —
--    any Mika admin could write into every bucket in this shared project,
--    including the TimesFM project's private stock-forecasts bucket. Uploads
--    are now limited to menu-images (scoped by the dish's company — files
--    live under <menu_item_id>/) and sop-media (company admins).
--
-- The old JWT `app_metadata.role = 'admin'` claim, profiles.is_admin and the
-- single-column uniques are retired in 037, after the app that no longer
-- reads them is live.

-- ── 1. Active company ───────────────────────────────────────────────────────

-- The x-company-id header as a uuid; NULL when absent or malformed (SQL
-- tools, service-role calls, older app builds).
CREATE OR REPLACE FUNCTION active_company_header()
RETURNS uuid
LANGUAGE plpgsql STABLE AS $$
BEGIN
  RETURN NULLIF(current_setting('request.headers', true)::json ->> 'x-company-id', '')::uuid;
EXCEPTION WHEN others THEN
  RETURN NULL;
END;
$$;

-- With a header, every role check (super-admin or membership) is limited to
-- that company — someone in several companies acts in one at a time.
CREATE OR REPLACE FUNCTION has_company_role(p_company uuid, p_roles text[])
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT (active_company_header() IS NULL OR p_company = active_company_header())
    AND (
      is_super_admin() OR EXISTS (
        SELECT 1 FROM company_members
        WHERE company_id = p_company AND user_id = auth.uid() AND role = ANY (p_roles)
      )
    );
$$;

CREATE OR REPLACE FUNCTION current_company_id()
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN active_company_header() IS NOT NULL AND is_company_member(active_company_header())
      THEN active_company_header()
    WHEN (SELECT count(*) FROM company_members WHERE user_id = auth.uid()) = 1
      THEN (SELECT company_id FROM company_members WHERE user_id = auth.uid())
    WHEN (SELECT count(*) FROM companies) = 1
      THEN (SELECT id FROM companies)
  END;
$$;

-- The company list itself must not narrow to the active company, or a
-- super-admin could never switch away from it.
DROP POLICY IF EXISTS "members read their companies" ON companies;
CREATE POLICY "members and super admins read companies" ON companies FOR SELECT TO authenticated
  USING (
    is_super_admin()
    OR EXISTS (SELECT 1 FROM company_members WHERE company_id = companies.id AND user_id = auth.uid())
  );
CREATE POLICY "super admins create companies" ON companies FOR INSERT TO authenticated
  WITH CHECK (is_super_admin());
CREATE POLICY "super admins update companies" ON companies FOR UPDATE TO authenticated
  USING (is_super_admin()) WITH CHECK (is_super_admin());

-- Super-admin onboarding: a company and its locations in one step. A plain
-- client insert can't do this — the new company isn't the active one yet, so
-- the locations insert would fail the (header-scoped) admin check.
CREATE OR REPLACE FUNCTION create_company(
  p_name text,
  p_slug text,
  p_timezone text,
  p_locations jsonb  -- [{ "code": "GT", "name": "Gastown" }, ...]
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_company uuid;
BEGIN
  IF NOT is_super_admin() THEN
    RAISE EXCEPTION 'super admins only' USING ERRCODE = '42501';
  END IF;

  INSERT INTO companies (name, slug, timezone)
  VALUES (trim(p_name), lower(trim(p_slug)), COALESCE(NULLIF(trim(p_timezone), ''), 'America/Vancouver'))
  RETURNING id INTO v_company;

  INSERT INTO locations (company_id, code, name, sort_order)
  SELECT v_company, upper(trim(l ->> 'code')), trim(l ->> 'name'), (ord - 1)::int
  FROM jsonb_array_elements(p_locations) WITH ORDINALITY AS t(l, ord);

  RETURN v_company;
END;
$$;
REVOKE ALL ON FUNCTION create_company(text, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION create_company(text, text, text, jsonb) TO authenticated;

-- ── 2. Invites & the People list ────────────────────────────────────────────

CREATE OR REPLACE FUNCTION find_user_id_by_email(p_email text)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, auth AS $$
  SELECT id FROM auth.users WHERE lower(email) = lower(p_email) LIMIT 1;
$$;
REVOKE ALL ON FUNCTION find_user_id_by_email(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION find_user_id_by_email(text) TO service_role;

-- Members of a company with their email, invite state, assignments and
-- managed locations. Company admins only; anyone else gets no rows.
CREATE OR REPLACE FUNCTION company_member_directory(p_company uuid)
RETURNS TABLE (
  user_id           uuid,
  full_name         text,
  email             text,
  role              text,
  invited_at        timestamptz,
  last_sign_in_at   timestamptz,
  assignments       jsonb,
  managed_locations text[]
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, auth AS $$
  SELECT
    cm.user_id,
    p.full_name,
    u.email::text,
    cm.role,
    u.invited_at,
    u.last_sign_in_at,
    COALESCE((
      SELECT jsonb_agg(jsonb_build_object('location', a.location, 'position', a.position)
                       ORDER BY a.location, a.position)
      FROM user_location_assignments a
      WHERE a.user_id = cm.user_id AND a.company_id = cm.company_id
    ), '[]'::jsonb),
    COALESCE((
      SELECT array_agg(l.code ORDER BY l.sort_order)
      FROM manager_locations ml JOIN locations l ON l.id = ml.location_id
      WHERE ml.user_id = cm.user_id AND l.company_id = cm.company_id
    ), '{}')
  FROM company_members cm
  JOIN profiles p ON p.id = cm.user_id
  JOIN auth.users u ON u.id = cm.user_id
  WHERE cm.company_id = p_company AND is_company_admin(p_company)
  ORDER BY lower(COALESCE(p.full_name, u.email));
$$;
REVOKE ALL ON FUNCTION company_member_directory(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION company_member_directory(uuid) TO authenticated;

-- ── 3. Storage ──────────────────────────────────────────────────────────────

-- Company of the dish a menu-images object belongs to (path <menu_item_id>/<file>).
CREATE OR REPLACE FUNCTION menu_image_company_id(p_name text)
RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN (SELECT company_id FROM menu_items WHERE id = split_part(p_name, '/', 1)::uuid);
EXCEPTION WHEN invalid_text_representation THEN
  RETURN NULL;
END;
$$;

DROP POLICY IF EXISTS "Admins can upload 1xs2w12_0" ON storage.objects;
DROP POLICY IF EXISTS "Admins can read menu images" ON storage.objects;
DROP POLICY IF EXISTS "Admins can update menu images" ON storage.objects;
DROP POLICY IF EXISTS "Admins can delete menu images" ON storage.objects;

CREATE POLICY "company admins manage menu images" ON storage.objects FOR ALL TO authenticated
  USING (bucket_id = 'menu-images' AND is_company_admin(menu_image_company_id(name)))
  WITH CHECK (bucket_id = 'menu-images' AND is_company_admin(menu_image_company_id(name)));

-- SOP editor media sits flat under editor/, with no company in the path yet;
-- scoped to admins of the active company until uploads carry a company prefix.
CREATE POLICY "company admins manage sop media" ON storage.objects FOR ALL TO authenticated
  USING (bucket_id = 'sop-media' AND is_company_admin(current_company_id()))
  WITH CHECK (bucket_id = 'sop-media' AND is_company_admin(current_company_id()));

-- 035 replaced its only caller.
DROP FUNCTION IF EXISTS user_can_access_sop_location_position(text, text);

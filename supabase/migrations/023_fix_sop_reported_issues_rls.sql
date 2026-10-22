-- 023_fix_sop_reported_issues_rls.sql
-- Same profiles.is_admin/JWT-role drift that 022 fixed for location_positions and
-- user_location_assignments was never applied to reported_issues (008), or
-- sop_categories/sops/sop_versions/sop_version_assignments (009) — the core SOP
-- editor write path. An admin whose profiles.is_admin row is stale would have
-- every SOP/issue write silently rejected by RLS; a demoted admin whose
-- profiles.is_admin row was never cleared would retain full write access to
-- all of these indefinitely. Realign every policy below to the JWT check.
-- sop_questions is intentionally left untouched (quiz feature, being rebuilt
-- separately) — see 013_quiz_foundation.sql for its existing fix.
-- (hidden_positions was NOT included here — it was already dropped in
-- migration 011, replaced by location_positions, whose policy 022 already
-- fixed. Confirmed via a failed db push attempt: "relation hidden_positions
-- does not exist" before this file was corrected.)

DROP POLICY IF EXISTS "admin_select_reported_issues" ON reported_issues;
CREATE POLICY "admin_select_reported_issues"
  ON reported_issues FOR SELECT TO authenticated
  USING ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

DROP POLICY IF EXISTS "admin_update_reported_issues" ON reported_issues;
CREATE POLICY "admin_update_reported_issues"
  ON reported_issues FOR UPDATE TO authenticated
  USING ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
  WITH CHECK ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

DROP POLICY IF EXISTS "admins manage sop_categories" ON sop_categories;
CREATE POLICY "admins manage sop_categories"
  ON sop_categories FOR ALL TO authenticated
  USING ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
  WITH CHECK ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

DROP POLICY IF EXISTS "admins manage sops" ON sops;
CREATE POLICY "admins manage sops"
  ON sops FOR ALL TO authenticated
  USING ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
  WITH CHECK ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

DROP POLICY IF EXISTS "admins manage sop_versions" ON sop_versions;
CREATE POLICY "admins manage sop_versions"
  ON sop_versions FOR ALL TO authenticated
  USING ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
  WITH CHECK ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

DROP POLICY IF EXISTS "admins manage sop_version_assignments" ON sop_version_assignments;
CREATE POLICY "admins manage sop_version_assignments"
  ON sop_version_assignments FOR ALL TO authenticated
  USING ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
  WITH CHECK ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

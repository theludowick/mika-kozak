-- 022_fix_position_admin_rls.sql
-- location_positions (011) and user_location_assignments (010) still gate
-- their admin policies on profiles.is_admin, predating the app_metadata.role
-- convention adopted everywhere else (002, 004, 013, 014, 018, 019, 021) —
-- the same profiles.is_admin/JWT-role drift a prior commit already fixed for
-- isAdmin in the client. An admin whose profiles.is_admin row is stale would
-- pass every other admin check in the app but have position/assignment
-- writes silently rejected by RLS. Realign both policies to the JWT check.

DROP POLICY IF EXISTS "admins manage location_positions" ON location_positions;
CREATE POLICY "admins manage location_positions"
  ON location_positions FOR ALL TO authenticated
  USING ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
  WITH CHECK ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

DROP POLICY IF EXISTS "admins manage all assignments" ON user_location_assignments;
CREATE POLICY "admins manage all assignments"
  ON user_location_assignments FOR ALL TO authenticated
  USING ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
  WITH CHECK ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

-- 024_scope_sop_reads_by_location_position.sql
-- sops/sop_versions/sop_version_assignments SELECT policies were
-- `USING (auth.uid() IS NOT NULL)` — any authenticated user could read every
-- SOP company-wide directly via the API, regardless of their assigned
-- location/position (security review finding: a Location A employee could
-- read Location B's SOPs, e.g. alarm/entry codes, by bypassing the app's
-- client-side filtering). This scopes reads to the requesting user's actual
-- user_location_assignments rows, mirroring the exact matching logic already
-- used client-side in sopService.ts's fetchSopsForLocationPosition — 'all' on
-- either side (assignment position or user's own position) is a wildcard.
-- Admins keep unrestricted read access. sop_categories is left untouched —
-- it's a shared taxonomy (category names), not location-scoped content.

CREATE OR REPLACE FUNCTION user_can_access_sop_location_position(p_location text, p_position text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM user_location_assignments ula
    WHERE ula.user_id = auth.uid()
      AND ula.location = p_location
      AND (p_position = 'all' OR ula.position = 'all' OR ula.position = p_position)
  );
$$;

DROP POLICY IF EXISTS "authenticated read sop_version_assignments" ON sop_version_assignments;
CREATE POLICY "scoped read sop_version_assignments"
  ON sop_version_assignments FOR SELECT TO authenticated
  USING (
    (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
    OR user_can_access_sop_location_position(location, position)
  );

DROP POLICY IF EXISTS "authenticated read sop_versions" ON sop_versions;
CREATE POLICY "scoped read sop_versions"
  ON sop_versions FOR SELECT TO authenticated
  USING (
    (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
    OR EXISTS (
      SELECT 1 FROM sop_version_assignments sva
      WHERE sva.sop_version_id = sop_versions.id
        AND user_can_access_sop_location_position(sva.location, sva.position)
    )
  );

DROP POLICY IF EXISTS "authenticated read sops" ON sops;
CREATE POLICY "scoped read sops"
  ON sops FOR SELECT TO authenticated
  USING (
    (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
    OR EXISTS (
      SELECT 1 FROM sop_version_assignments sva
      WHERE sva.sop_id = sops.id
        AND user_can_access_sop_location_position(sva.location, sva.position)
    )
  );

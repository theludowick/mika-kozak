-- 035_company_rls.sql
-- Training Center rebuild, Phase 1 step B: every Mika policy rewritten on
-- the company helpers from 034. Replaces the JWT check
-- `app_metadata.role = 'admin'` (one global admin flag) with company roles,
-- and the `USING (true)` / `TO public` reads with company membership.
--
-- Behaviour for Kozak is unchanged: all current admins are Kozak company
-- admins (034) and every profile is a Kozak member. Differences:
--   * logged-out requests no longer read menu, categories, photos or glossary;
--   * sub_categories could be written by ANY signed-in user — now admins only;
--   * company admins can read their members' profiles (People screen).
--
-- Tables the rebuild deletes in later phases (old question bank, coins,
-- quests, IRT groundwork) get correct-but-simple checks rather than full
-- company modelling: they have no company_id and won't outlive Kozak being
-- the only company.

-- ── Helpers ─────────────────────────────────────────────────────────────────

-- Company-aware replacement for user_can_access_sop_location_position (024).
CREATE OR REPLACE FUNCTION user_can_access_sop(p_company uuid, p_location text, p_position text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM user_location_assignments ula
    WHERE ula.user_id = auth.uid()
      AND ula.company_id = p_company
      AND ula.location = p_location
      AND (p_position = 'all' OR ula.position = 'all' OR ula.position = p_position)
  );
$$;

-- Caller is a company admin in a company p_user belongs to (or a super-admin).
-- Gate for reading another user's personal records.
CREATE OR REPLACE FUNCTION is_admin_of_user(p_user uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT is_super_admin() OR EXISTS (
    SELECT 1
    FROM company_members me
    JOIN company_members them ON them.company_id = me.company_id
    WHERE me.user_id = auth.uid() AND me.role = 'company_admin' AND them.user_id = p_user
  );
$$;

-- Until the invite flow exists, accounts are created by hand in Supabase and
-- would otherwise land in no company and see nothing. While there's exactly
-- one company, new profiles join it as plain users.
CREATE OR REPLACE FUNCTION join_sole_company()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF (SELECT count(*) FROM companies) = 1 THEN
    INSERT INTO company_members (company_id, user_id, role)
    SELECT id, NEW.id, 'user' FROM companies
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER profiles_join_sole_company
  AFTER INSERT ON profiles
  FOR EACH ROW EXECUTE FUNCTION join_sole_company();

-- Company of a SOP / SOP version, read past RLS. Child-table policies must
-- use these rather than a subquery on sops: the sops read policy itself
-- queries sop_version_assignments, so a plain subquery back into sops from
-- that table's policy recurses ("infinite recursion detected in policy").
CREATE OR REPLACE FUNCTION sop_company_id(p_sop uuid)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT company_id FROM sops WHERE id = p_sop;
$$;

CREATE OR REPLACE FUNCTION sop_version_company_id(p_version uuid)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.company_id FROM sop_versions v JOIN sops s ON s.id = v.sop_id WHERE v.id = p_version;
$$;

-- ── Root content tables (carry company_id) ──────────────────────────────────

DROP POLICY IF EXISTS "categories_select_all" ON categories;
DROP POLICY IF EXISTS "categories_insert_admin" ON categories;
DROP POLICY IF EXISTS "categories_update_admin" ON categories;
DROP POLICY IF EXISTS "categories_delete_admin" ON categories;
CREATE POLICY "members read categories" ON categories FOR SELECT TO authenticated
  USING (is_company_member(company_id));
CREATE POLICY "company admins manage categories" ON categories FOR ALL TO authenticated
  USING (is_company_admin(company_id)) WITH CHECK (is_company_admin(company_id));

DROP POLICY IF EXISTS "Anyone can read sub_categories" ON sub_categories;
DROP POLICY IF EXISTS "Authenticated users can manage sub_categories" ON sub_categories;
CREATE POLICY "members read sub_categories" ON sub_categories FOR SELECT TO authenticated
  USING (is_company_member(company_id));
CREATE POLICY "company admins manage sub_categories" ON sub_categories FOR ALL TO authenticated
  USING (is_company_admin(company_id)) WITH CHECK (is_company_admin(company_id));

DROP POLICY IF EXISTS "Anyone can read menu items" ON menu_items;
DROP POLICY IF EXISTS "Admins can manage menu items" ON menu_items;
DROP POLICY IF EXISTS "Admins can update menu_items" ON menu_items;
CREATE POLICY "members read menu items" ON menu_items FOR SELECT TO authenticated
  USING (is_company_member(company_id));
CREATE POLICY "company admins manage menu items" ON menu_items FOR ALL TO authenticated
  USING (is_company_admin(company_id)) WITH CHECK (is_company_admin(company_id));

DROP POLICY IF EXISTS "trash_admin_all" ON menu_items_trash;
CREATE POLICY "company admins manage trash" ON menu_items_trash FOR ALL TO authenticated
  USING (is_company_admin(company_id)) WITH CHECK (is_company_admin(company_id));

DROP POLICY IF EXISTS "authenticated read location_positions" ON location_positions;
DROP POLICY IF EXISTS "admins manage location_positions" ON location_positions;
CREATE POLICY "members read location positions" ON location_positions FOR SELECT TO authenticated
  USING (is_company_member(company_id));
CREATE POLICY "company admins manage location positions" ON location_positions FOR ALL TO authenticated
  USING (is_company_admin(company_id)) WITH CHECK (is_company_admin(company_id));

DROP POLICY IF EXISTS "Anyone can read glossary terms" ON glossary_terms;
DROP POLICY IF EXISTS "Admins can manage glossary terms" ON glossary_terms;
CREATE POLICY "members read glossary" ON glossary_terms FOR SELECT TO authenticated
  USING (is_company_member(company_id));
CREATE POLICY "company admins manage glossary" ON glossary_terms FOR ALL TO authenticated
  USING (is_company_admin(company_id)) WITH CHECK (is_company_admin(company_id));

DROP POLICY IF EXISTS "authenticated read sop_categories" ON sop_categories;
DROP POLICY IF EXISTS "admins manage sop_categories" ON sop_categories;
CREATE POLICY "members read sop categories" ON sop_categories FOR SELECT TO authenticated
  USING (is_company_member(company_id));
CREATE POLICY "company admins manage sop categories" ON sop_categories FOR ALL TO authenticated
  USING (is_company_admin(company_id)) WITH CHECK (is_company_admin(company_id));

-- SOPs stay scoped by location × position assignment (024), now within the company.
DROP POLICY IF EXISTS "scoped read sops" ON sops;
DROP POLICY IF EXISTS "admins manage sops" ON sops;
CREATE POLICY "scoped read sops" ON sops FOR SELECT TO authenticated
  USING (
    is_company_admin(company_id) OR EXISTS (
      SELECT 1 FROM sop_version_assignments sva
      WHERE sva.sop_id = sops.id AND user_can_access_sop(sops.company_id, sva.location, sva.position)
    )
  );
CREATE POLICY "company admins manage sops" ON sops FOR ALL TO authenticated
  USING (is_company_admin(company_id)) WITH CHECK (is_company_admin(company_id));

DROP POLICY IF EXISTS "Admins can view all issues" ON reported_issues;
DROP POLICY IF EXISTS "Admins can update issues" ON reported_issues;
DROP POLICY IF EXISTS "admin_select_reported_issues" ON reported_issues;
DROP POLICY IF EXISTS "admin_update_reported_issues" ON reported_issues;
DROP POLICY IF EXISTS "users_insert_reported_issues" ON reported_issues;
CREATE POLICY "members report issues" ON reported_issues FOR INSERT TO authenticated
  WITH CHECK (submitted_by = auth.uid() AND is_company_member(company_id));
CREATE POLICY "company admins read issues" ON reported_issues FOR SELECT TO authenticated
  USING (is_company_admin(company_id));
CREATE POLICY "company admins update issues" ON reported_issues FOR UPDATE TO authenticated
  USING (is_company_admin(company_id)) WITH CHECK (is_company_admin(company_id));

DROP POLICY IF EXISTS "users read own assignments" ON user_location_assignments;
DROP POLICY IF EXISTS "admins manage all assignments" ON user_location_assignments;
CREATE POLICY "users read own assignments" ON user_location_assignments FOR SELECT TO authenticated
  USING (user_id = auth.uid());
CREATE POLICY "company admins manage assignments" ON user_location_assignments FOR ALL TO authenticated
  USING (is_company_admin(company_id)) WITH CHECK (is_company_admin(company_id));

DROP POLICY IF EXISTS "admins manage edit_history" ON edit_history;
CREATE POLICY "company admins manage edit history" ON edit_history FOR ALL TO authenticated
  USING (is_company_admin(company_id)) WITH CHECK (is_company_admin(company_id));

DROP POLICY IF EXISTS "authenticated read active_edits" ON active_edits;
DROP POLICY IF EXISTS "admins manage active_edits" ON active_edits;
CREATE POLICY "members read edit locks" ON active_edits FOR SELECT TO authenticated
  USING (is_company_member(company_id));
CREATE POLICY "company admins manage edit locks" ON active_edits FOR ALL TO authenticated
  USING (is_company_admin(company_id)) WITH CHECK (is_company_admin(company_id));

-- ── Child tables (scoped through their parent) ──────────────────────────────

DROP POLICY IF EXISTS "Anyone can read photo metadata" ON menu_item_photos;
DROP POLICY IF EXISTS "Admins can manage photo metadata" ON menu_item_photos;
DROP POLICY IF EXISTS "Admins can update photos" ON menu_item_photos;
DROP POLICY IF EXISTS "Admins can delete photos" ON menu_item_photos;
CREATE POLICY "members read photos" ON menu_item_photos FOR SELECT TO authenticated
  USING (is_company_member((SELECT company_id FROM menu_items WHERE id = menu_item_id)));
CREATE POLICY "company admins manage photos" ON menu_item_photos FOR ALL TO authenticated
  USING (is_company_admin((SELECT company_id FROM menu_items WHERE id = menu_item_id)))
  WITH CHECK (is_company_admin((SELECT company_id FROM menu_items WHERE id = menu_item_id)));

DROP POLICY IF EXISTS "Authenticated users can read guest tags" ON menu_item_guest_tags;
DROP POLICY IF EXISTS "Admins can manage guest tags" ON menu_item_guest_tags;
CREATE POLICY "members read guest tags" ON menu_item_guest_tags FOR SELECT TO authenticated
  USING (is_company_member((SELECT company_id FROM menu_items WHERE id = menu_item_id)));
CREATE POLICY "company admins manage guest tags" ON menu_item_guest_tags FOR ALL TO authenticated
  USING (is_company_admin((SELECT company_id FROM menu_items WHERE id = menu_item_id)))
  WITH CHECK (is_company_admin((SELECT company_id FROM menu_items WHERE id = menu_item_id)));

DROP POLICY IF EXISTS "Authenticated users can read menu item questions" ON menu_item_questions;
DROP POLICY IF EXISTS "Admins can manage menu item questions" ON menu_item_questions;
CREATE POLICY "members read menu item questions" ON menu_item_questions FOR SELECT TO authenticated
  USING (is_company_member((SELECT company_id FROM menu_items WHERE id = menu_item_id)));
CREATE POLICY "company admins manage menu item questions" ON menu_item_questions FOR ALL TO authenticated
  USING (is_company_admin((SELECT company_id FROM menu_items WHERE id = menu_item_id)))
  WITH CHECK (is_company_admin((SELECT company_id FROM menu_items WHERE id = menu_item_id)));

DROP POLICY IF EXISTS "scoped read sop_versions" ON sop_versions;
DROP POLICY IF EXISTS "admins manage sop_versions" ON sop_versions;
CREATE POLICY "scoped read sop versions" ON sop_versions FOR SELECT TO authenticated
  USING (
    is_company_admin(sop_company_id(sop_id)) OR EXISTS (
      SELECT 1 FROM sop_version_assignments sva
      WHERE sva.sop_version_id = sop_versions.id
        AND user_can_access_sop(sop_company_id(sop_versions.sop_id), sva.location, sva.position)
    )
  );
CREATE POLICY "company admins manage sop versions" ON sop_versions FOR ALL TO authenticated
  USING (is_company_admin(sop_company_id(sop_id)))
  WITH CHECK (is_company_admin(sop_company_id(sop_id)));

DROP POLICY IF EXISTS "scoped read sop_version_assignments" ON sop_version_assignments;
DROP POLICY IF EXISTS "admins manage sop_version_assignments" ON sop_version_assignments;
CREATE POLICY "scoped read sop assignments" ON sop_version_assignments FOR SELECT TO authenticated
  USING (
    is_company_admin(sop_company_id(sop_id))
    OR user_can_access_sop(sop_company_id(sop_id), location, position)
  );
CREATE POLICY "company admins manage sop assignments" ON sop_version_assignments FOR ALL TO authenticated
  USING (is_company_admin(sop_company_id(sop_id)))
  WITH CHECK (is_company_admin(sop_company_id(sop_id)));

DROP POLICY IF EXISTS "authenticated read sop_questions" ON sop_questions;
DROP POLICY IF EXISTS "admins manage sop_questions" ON sop_questions;
CREATE POLICY "members read sop questions" ON sop_questions FOR SELECT TO authenticated
  USING (is_company_member(sop_version_company_id(sop_version_id)));
CREATE POLICY "company admins manage sop questions" ON sop_questions FOR ALL TO authenticated
  USING (is_company_admin(sop_version_company_id(sop_version_id)))
  WITH CHECK (is_company_admin(sop_version_company_id(sop_version_id)));

-- ── Tables retired by the rebuild (no company_id) ───────────────────────────

-- General questions and the legacy CSV bank: Phase 2 deletes them.
DROP POLICY IF EXISTS "Authenticated users can read general questions" ON general_questions;
DROP POLICY IF EXISTS "Admins can manage general questions" ON general_questions;
CREATE POLICY "members read general questions" ON general_questions FOR SELECT TO authenticated
  USING (is_company_member(current_company_id()));
CREATE POLICY "company admins manage general questions" ON general_questions FOR ALL TO authenticated
  USING (is_company_admin(current_company_id())) WITH CHECK (is_company_admin(current_company_id()));

DROP POLICY IF EXISTS "Admins can read legacy quiz questions" ON quiz_questions_legacy;
CREATE POLICY "company admins read legacy questions" ON quiz_questions_legacy FOR SELECT TO authenticated
  USING (is_company_admin(current_company_id()));
DROP POLICY IF EXISTS "Admins can read legacy quiz answers" ON quiz_answers_legacy;
CREATE POLICY "company admins read legacy answers" ON quiz_answers_legacy FOR SELECT TO authenticated
  USING (is_company_admin(current_company_id()));

-- Platform-wide definitions: any signed-in user reads, only super-admins edit.
DROP POLICY IF EXISTS "anyone can read achievements" ON achievements;
DROP POLICY IF EXISTS "admins can manage achievements" ON achievements;
CREATE POLICY "signed-in users read achievements" ON achievements FOR SELECT TO authenticated USING (true);
CREATE POLICY "super admins manage achievements" ON achievements FOR ALL TO authenticated
  USING (is_super_admin()) WITH CHECK (is_super_admin());

DROP POLICY IF EXISTS "anyone can read quest definitions" ON quest_definitions;
DROP POLICY IF EXISTS "admins can manage quest definitions" ON quest_definitions;
CREATE POLICY "signed-in users read quest definitions" ON quest_definitions FOR SELECT TO authenticated USING (true);
CREATE POLICY "super admins manage quest definitions" ON quest_definitions FOR ALL TO authenticated
  USING (is_super_admin()) WITH CHECK (is_super_admin());

DROP POLICY IF EXISTS "anyone can read quiz concepts" ON quiz_concepts;
DROP POLICY IF EXISTS "admins can manage quiz concepts" ON quiz_concepts;
CREATE POLICY "signed-in users read quiz concepts" ON quiz_concepts FOR SELECT TO authenticated USING (true);
CREATE POLICY "super admins manage quiz concepts" ON quiz_concepts FOR ALL TO authenticated
  USING (is_super_admin()) WITH CHECK (is_super_admin());

-- The quiz hub's IRT readiness card reads this as any admin.
DROP POLICY IF EXISTS "admins can read irt config" ON irt_config;
DROP POLICY IF EXISTS "admins can update irt config" ON irt_config;
CREATE POLICY "company admins read irt config" ON irt_config FOR SELECT TO authenticated
  USING (is_company_admin(current_company_id()));
CREATE POLICY "super admins update irt config" ON irt_config FOR UPDATE TO authenticated
  USING (is_super_admin()) WITH CHECK (is_super_admin());

-- ── Personal records: own rows, plus company admins of that user ────────────

DROP POLICY IF EXISTS "users can read their own points ledger" ON points_ledger;
DROP POLICY IF EXISTS "admins can read all points ledger" ON points_ledger;
CREATE POLICY "read own or managed points" ON points_ledger FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR is_admin_of_user(user_id));

DROP POLICY IF EXISTS "users can read their own achievements" ON user_achievements;
DROP POLICY IF EXISTS "admins can read all user achievements" ON user_achievements;
CREATE POLICY "read own or managed achievements" ON user_achievements FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR is_admin_of_user(user_id));

DROP POLICY IF EXISTS "users can read their own concept mastery" ON user_concept_mastery;
DROP POLICY IF EXISTS "admins can read all concept mastery" ON user_concept_mastery;
CREATE POLICY "read own or managed mastery" ON user_concept_mastery FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR is_admin_of_user(user_id));

DROP POLICY IF EXISTS "users can read their own quest progress" ON user_daily_quest_progress;
DROP POLICY IF EXISTS "admins can read all quest progress" ON user_daily_quest_progress;
CREATE POLICY "read own or managed quest progress" ON user_daily_quest_progress FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR is_admin_of_user(user_id));

DROP POLICY IF EXISTS "users can read their own stats" ON user_stats;
DROP POLICY IF EXISTS "admins can read all stats" ON user_stats;
CREATE POLICY "read own or managed stats" ON user_stats FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR is_admin_of_user(user_id));

DROP POLICY IF EXISTS "Users can manage their own attempts" ON quiz_attempts;
CREATE POLICY "users manage own attempts" ON quiz_attempts FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Users can manage their own responses" ON quiz_responses;
DROP POLICY IF EXISTS "admins can read all responses" ON quiz_responses;
CREATE POLICY "users manage own responses" ON quiz_responses FOR ALL TO authenticated
  USING (auth.uid() = (SELECT user_id FROM quiz_attempts WHERE id = attempt_id))
  WITH CHECK (auth.uid() = (SELECT user_id FROM quiz_attempts WHERE id = attempt_id));
CREATE POLICY "company admins read member responses" ON quiz_responses FOR SELECT TO authenticated
  USING (is_admin_of_user((SELECT user_id FROM quiz_attempts WHERE id = attempt_id)));

DROP POLICY IF EXISTS "Users can manage their own menu progress" ON menu_item_progress;
CREATE POLICY "users manage own menu progress" ON menu_item_progress FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Users can view their own profile" ON profiles;
DROP POLICY IF EXISTS "Users can insert their own profile" ON profiles;
DROP POLICY IF EXISTS "Users can update their own profile" ON profiles;
CREATE POLICY "users read own profile" ON profiles FOR SELECT TO authenticated
  USING (id = auth.uid());
CREATE POLICY "company admins read member profiles" ON profiles FOR SELECT TO authenticated
  USING (is_admin_of_user(id));
CREATE POLICY "users insert own profile" ON profiles FOR INSERT TO authenticated
  WITH CHECK (id = auth.uid());
CREATE POLICY "users update own profile" ON profiles FOR UPDATE TO authenticated
  USING (id = auth.uid()) WITH CHECK (id = auth.uid());

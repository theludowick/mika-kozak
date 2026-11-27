-- 037_retire_global_admin.sql
-- Training Center rebuild, Phase 1 step C (part 2): remove what the company
-- layer replaced, now that the app that no longer reads it is live
-- (commit edda284).
--
-- 1. The JWT claim app_metadata.role = 'admin'. Nothing reads it any more:
--    policies use company roles (035/036), the app derives isAdmin from
--    company_members, edge functions use _shared/access.ts. auth.users in
--    this shared project holds only Mika's accounts (4, all with the claim),
--    so the update touches nothing of TimesFM's. Sessions issued before this
--    keep the claim until their token refreshes (≤1h); it's ignored.
-- 2. profiles.is_admin / location / position — pre-010 single-assignment
--    columns, superseded by company_members and user_location_assignments.
--    is_admin was also self-editable through "users update own profile".
-- 3. Single-column uniques that 034 duplicated per company. Kept until now
--    because the old generate-quiz-questions upserted ON CONFLICT (term).

UPDATE auth.users
SET raw_app_meta_data = raw_app_meta_data - 'role'
WHERE raw_app_meta_data ? 'role';

ALTER TABLE profiles
  DROP COLUMN is_admin,
  DROP COLUMN location,
  DROP COLUMN position;

ALTER TABLE categories     DROP CONSTRAINT categories_name_key;
ALTER TABLE sub_categories DROP CONSTRAINT sub_categories_name_category_key;
ALTER TABLE sop_categories DROP CONSTRAINT sop_categories_name_key;
ALTER TABLE glossary_terms DROP CONSTRAINT term_unique;
ALTER TABLE menu_items     DROP CONSTRAINT menu_items_csv_id_key;

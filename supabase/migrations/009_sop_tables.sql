-- 009_sop_tables.sql
-- SOP editor + quiz integration schema
-- Two-level category hierarchy, versioned SOPs, location+position assignments, quiz questions

-- ── Categories ──────────────────────────────────────────────────────────────────

CREATE TABLE sop_categories (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL UNIQUE,
  parent_id  uuid REFERENCES sop_categories(id) ON DELETE SET NULL,
  position   integer NOT NULL DEFAULT 0,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE sop_categories ENABLE ROW LEVEL SECURITY;

-- Admins can manage categories; anyone authenticated can read
CREATE POLICY "admins manage sop_categories"
  ON sop_categories FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM profiles
      WHERE profiles.id = auth.uid() AND profiles.is_admin = true
    )
  );

CREATE POLICY "authenticated read sop_categories"
  ON sop_categories FOR SELECT
  USING (auth.uid() IS NOT NULL);

-- ── SOPs ────────────────────────────────────────────────────────────────────────

-- One row per unique SOP title (e.g. "Alarm & Entering Restaurant")
CREATE TABLE sops (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title       text NOT NULL,
  category_id uuid REFERENCES sop_categories(id) ON DELETE SET NULL,
  position    integer NOT NULL DEFAULT 0,
  created_at  timestamptz DEFAULT now()
);

ALTER TABLE sops ENABLE ROW LEVEL SECURITY;

CREATE POLICY "admins manage sops"
  ON sops FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM profiles
      WHERE profiles.id = auth.uid() AND profiles.is_admin = true
    )
  );

CREATE POLICY "authenticated read sops"
  ON sops FOR SELECT
  USING (auth.uid() IS NOT NULL);

-- ── SOP Versions ────────────────────────────────────────────────────────────────

-- Each SOP has one or more named versions (e.g. "GT Version", "NW & VD Version")
-- Content is stored as BlockNote JSON
CREATE TABLE sop_versions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sop_id         uuid NOT NULL REFERENCES sops(id) ON DELETE CASCADE,
  name           text NOT NULL,                          -- admin-defined version name
  content        jsonb NOT NULL DEFAULT '[]',            -- BlockNote block array
  content_hash   text,                                   -- SHA-256 of content; recomputed on save
  notion_page_id text,                                   -- original Notion page ID (traceability + resume)
  updated_at     timestamptz DEFAULT now()
);

ALTER TABLE sop_versions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "admins manage sop_versions"
  ON sop_versions FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM profiles
      WHERE profiles.id = auth.uid() AND profiles.is_admin = true
    )
  );

CREATE POLICY "authenticated read sop_versions"
  ON sop_versions FOR SELECT
  USING (auth.uid() IS NOT NULL);

-- ── Version Assignments ──────────────────────────────────────────────────────────

-- Each row = this version is assigned to this (location, position) combo
-- PRIMARY KEY enforces: within one SOP, no two versions share the same location+position
CREATE TABLE sop_version_assignments (
  sop_id         uuid NOT NULL REFERENCES sops(id) ON DELETE CASCADE,
  sop_version_id uuid NOT NULL REFERENCES sop_versions(id) ON DELETE CASCADE,
  location       text NOT NULL,              -- 'GT', 'NW', 'NT', 'LG', 'VD', etc.
  position       text NOT NULL DEFAULT 'all', -- 'server', 'cook', 'baker', 'all', etc.
  PRIMARY KEY (sop_id, location, position)
);

ALTER TABLE sop_version_assignments ENABLE ROW LEVEL SECURITY;

CREATE POLICY "admins manage sop_version_assignments"
  ON sop_version_assignments FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM profiles
      WHERE profiles.id = auth.uid() AND profiles.is_admin = true
    )
  );

CREATE POLICY "authenticated read sop_version_assignments"
  ON sop_version_assignments FOR SELECT
  USING (auth.uid() IS NOT NULL);

-- ── Quiz Questions ───────────────────────────────────────────────────────────────

-- Questions live on the version (not the SOP) since content may differ per version
CREATE TABLE sop_questions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sop_version_id   uuid NOT NULL REFERENCES sop_versions(id) ON DELETE CASCADE,
  question         text NOT NULL,
  correct_answer   text NOT NULL,
  wrong_options    jsonb NOT NULL DEFAULT '[]',  -- array of strings
  status           text NOT NULL DEFAULT 'draft',
  -- 'draft'        = AI-generated, awaiting admin approval
  -- 'active'       = approved, in quiz pool
  -- 'needs_review' = SOP content changed since this question was generated
  -- 'archived'     = manually retired
  sop_content_hash text,          -- content_hash at generation time; compared to detect staleness
  generated_at     timestamptz DEFAULT now(),
  last_reviewed_at timestamptz,

  CONSTRAINT status_values CHECK (status IN ('draft', 'active', 'needs_review', 'archived'))
);

ALTER TABLE sop_questions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "admins manage sop_questions"
  ON sop_questions FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM profiles
      WHERE profiles.id = auth.uid() AND profiles.is_admin = true
    )
  );

CREATE POLICY "authenticated read sop_questions"
  ON sop_questions FOR SELECT
  USING (auth.uid() IS NOT NULL);

-- ── Trigger: flag stale questions on content change ──────────────────────────────

CREATE OR REPLACE FUNCTION flag_stale_sop_questions()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.content_hash IS DISTINCT FROM OLD.content_hash AND NEW.content_hash IS NOT NULL THEN
    UPDATE sop_questions
    SET status = 'needs_review'
    WHERE sop_version_id = NEW.id
      AND status = 'active'
      AND (sop_content_hash IS NULL OR sop_content_hash != NEW.content_hash);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE TRIGGER sop_version_content_changed
  AFTER UPDATE ON sop_versions
  FOR EACH ROW EXECUTE FUNCTION flag_stale_sop_questions();

-- ── Indexes ──────────────────────────────────────────────────────────────────────

CREATE INDEX ON sop_versions (sop_id);
CREATE INDEX ON sop_versions (notion_page_id);  -- fast resume-after-crash lookup
CREATE INDEX ON sop_version_assignments (sop_version_id);
CREATE INDEX ON sop_version_assignments (location, position);
CREATE INDEX ON sop_questions (sop_version_id, status);
CREATE INDEX ON sop_categories (parent_id);
CREATE INDEX ON sops (category_id);

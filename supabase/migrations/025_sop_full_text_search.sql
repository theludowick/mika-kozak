-- 025_sop_full_text_search.sql
-- Ranked SOP search (name > headers > body) instead of the client's
-- title-only substring filter. `content_text` is a plain-text extraction of
-- sop_versions.content, written client-side at save time alongside the
-- existing `headers` column (same pattern, see sopService.ts's
-- extractBodyText). search_vector combines title (weight A, joined from
-- `sops` at query time since title lives on a different table), headers
-- (weight B), and body text (weight C) into one ranked tsvector.
--
-- Search is scoped to whatever SOP versions the caller already resolved for
-- their location/position (same list the app already fetches) rather than
-- re-deriving location/position resolution in SQL — the RPC just ranks
-- within a caller-supplied set of version ids.

ALTER TABLE sop_versions ADD COLUMN content_text text NOT NULL DEFAULT '';
ALTER TABLE sop_versions ADD COLUMN search_vector tsvector;

-- A GENERATED column can't call the two-arg to_tsvector('english', ...) form
-- directly — Postgres refuses it as "not immutable" (the config name is
-- technically a lookup, even though it never changes in practice). A
-- BEFORE INSERT OR UPDATE trigger has no such restriction and is otherwise
-- equivalent — this codebase already uses triggers for the same kind of
-- derived-column maintenance (see flag_stale_sop_questions in 009).
CREATE OR REPLACE FUNCTION update_sop_search_vector() RETURNS TRIGGER AS $$
BEGIN
  NEW.search_vector :=
    setweight(to_tsvector('english', coalesce(array_to_string(NEW.headers, ' '), '')), 'B') ||
    setweight(to_tsvector('english', coalesce(NEW.content_text, '')), 'C');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER sop_versions_search_vector_update
  BEFORE INSERT OR UPDATE ON sop_versions
  FOR EACH ROW EXECUTE FUNCTION update_sop_search_vector();

-- Backfill existing rows (trigger only fires on future writes).
UPDATE sop_versions SET search_vector =
  setweight(to_tsvector('english', coalesce(array_to_string(headers, ' '), '')), 'B') ||
  setweight(to_tsvector('english', coalesce(content_text, '')), 'C');

CREATE INDEX sop_versions_search_idx ON sop_versions USING GIN (search_vector);

-- Deliberately NOT SECURITY DEFINER: this must run with the caller's own
-- privileges so migration 024's location/position RLS on sops/sop_versions
-- applies automatically. A caller passing version_ids for SOPs outside their
-- assigned location/position gets those rows silently filtered by RLS,
-- rather than a SECURITY DEFINER bypass leaking match existence for content
-- they're not authorized to see.
CREATE OR REPLACE FUNCTION search_sops(p_version_ids uuid[], p_query text)
RETURNS TABLE(version_id uuid, sop_id uuid, rank real)
LANGUAGE sql
STABLE
AS $$
  SELECT
    sv.id,
    sv.sop_id,
    ts_rank(
      setweight(to_tsvector('english', coalesce(s.title, '')), 'A') || sv.search_vector,
      websearch_to_tsquery('english', p_query)
    ) AS rank
  FROM sop_versions sv
  JOIN sops s ON s.id = sv.sop_id
  WHERE sv.id = ANY(p_version_ids)
    AND (setweight(to_tsvector('english', coalesce(s.title, '')), 'A') || sv.search_vector)
        @@ websearch_to_tsquery('english', p_query);
$$;

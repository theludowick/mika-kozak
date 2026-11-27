-- 039_generation_rules.sql
-- Training Center Phase 2a, after the pilot review:
--
-- 1. Importance gets three levels — critical / core / background — so the
--    number of questions per fact follows how much it matters
--    (supabase/functions/_shared/questionRules.ts). Pilot units marked
--    'normal' become 'core'.
-- 2. knowledge_units.rules_key: hash of the rules version + the company's
--    content guidelines the unit was made under. On the next run of a
--    source, only units with the current key can be kept; the rest are
--    retired and re-extracted under the new rules. Pilot units have none,
--    so they'll all be regenerated.
-- 3. Company content guidelines (companies.settings.content_guidelines):
--    house rules written by the company's own admins and appended to every
--    generation step. set_content_guidelines() is the only way to write
--    them — companies has no client UPDATE policy for company admins, and
--    shouldn't get one just for this field.

-- ── 1. Importance levels ────────────────────────────────────────────────────

ALTER TABLE knowledge_units DROP CONSTRAINT unit_importance_values;
UPDATE knowledge_units SET importance = 'core' WHERE importance = 'normal';
ALTER TABLE knowledge_units ALTER COLUMN importance SET DEFAULT 'core';
ALTER TABLE knowledge_units
  ADD CONSTRAINT unit_importance_values CHECK (importance IN ('critical', 'core', 'background'));

-- ── 2. Rules key ────────────────────────────────────────────────────────────

ALTER TABLE knowledge_units ADD COLUMN rules_key text;

CREATE OR REPLACE FUNCTION apply_generation_result(p_job uuid, p_result jsonb)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_job      generation_jobs;
  v_unit     jsonb;
  v_q        jsonb;
  v_unit_id  uuid;
  v_q_id     uuid;
  v_ver_id   uuid;
  v_keep     uuid[];
  v_retired  uuid[];
BEGIN
  SELECT * INTO v_job FROM generation_jobs WHERE id = p_job FOR UPDATE;
  IF v_job IS NULL OR v_job.status <> 'running' THEN
    RAISE EXCEPTION 'job % is not running', p_job;
  END IF;

  v_keep := ARRAY(SELECT jsonb_array_elements_text(COALESCE(p_result -> 'keep_unit_ids', '[]'))::uuid);

  WITH retired AS (
    UPDATE knowledge_units
    SET status = 'retired', retired_at = now()
    WHERE source_type = v_job.source_type AND source_id = v_job.source_id
      AND status = 'active' AND NOT (id = ANY (v_keep))
    RETURNING id
  )
  SELECT COALESCE(array_agg(id), '{}') INTO v_retired FROM retired;

  UPDATE lessons SET status = 'retired' WHERE unit_id = ANY (v_retired) AND status = 'active';
  UPDATE questions SET status = 'retired', updated_at = now()
  WHERE unit_id = ANY (v_retired) AND status <> 'retired';

  UPDATE knowledge_units SET source_hash = v_job.source_hash
  WHERE id = ANY (v_keep) AND source_id = v_job.source_id;

  FOR v_unit IN SELECT * FROM jsonb_array_elements(COALESCE(p_result -> 'new_units', '[]')) LOOP
    INSERT INTO knowledge_units (
      company_id, source_type, source_id, source_hash, topic, statement, source_quote,
      locations, positions, importance, rules_key
    ) VALUES (
      v_job.company_id, v_job.source_type, v_job.source_id, v_job.source_hash,
      v_unit ->> 'topic', v_unit ->> 'statement', v_unit ->> 'source_quote',
      ARRAY(SELECT jsonb_array_elements_text(COALESCE(v_unit -> 'locations', '[]'))),
      ARRAY(SELECT jsonb_array_elements_text(COALESCE(v_unit -> 'positions', '[]'))),
      COALESCE(v_unit ->> 'importance', 'core'),
      p_result ->> 'rules_key'
    ) RETURNING id INTO v_unit_id;

    -- A missing lesson arrives as JSON null, which is not SQL NULL.
    IF jsonb_typeof(v_unit -> 'lesson') = 'object' THEN
      INSERT INTO lessons (company_id, unit_id, title, body)
      VALUES (v_job.company_id, v_unit_id, v_unit -> 'lesson' ->> 'title', v_unit -> 'lesson' ->> 'body');
    END IF;

    FOR v_q IN SELECT * FROM jsonb_array_elements(COALESCE(v_unit -> 'questions', '[]')) LOOP
      INSERT INTO questions (company_id, unit_id, type, difficulty, status)
      VALUES (v_job.company_id, v_unit_id, v_q ->> 'type', COALESCE((v_q ->> 'difficulty')::smallint, 2), v_q ->> 'status')
      RETURNING id INTO v_q_id;

      INSERT INTO question_versions (company_id, question_id, version, prompt, content, validation)
      VALUES (v_job.company_id, v_q_id, 1, v_q ->> 'prompt', COALESCE(v_q -> 'content', '{}'), v_q -> 'validation')
      RETURNING id INTO v_ver_id;

      INSERT INTO question_answer_keys (question_version_id, company_id, answer, explanation)
      VALUES (v_ver_id, v_job.company_id, v_q -> 'answer', v_q ->> 'explanation');

      UPDATE questions SET current_version_id = v_ver_id WHERE id = v_q_id;
    END LOOP;
  END LOOP;

  UPDATE generation_jobs
  SET status = 'done', finished_at = now(),
      stats = stats || COALESCE(p_result -> 'stats', '{}')
        || jsonb_build_object('units_retired', COALESCE(array_length(v_retired, 1), 0))
  WHERE id = p_job;
END;
$$;

REVOKE ALL ON FUNCTION apply_generation_result(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION apply_generation_result(uuid, jsonb) TO service_role;

-- ── 3. Content guidelines ───────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION set_content_guidelines(p_company uuid, p_text text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_company_admin(p_company) THEN
    RAISE EXCEPTION 'company admins only' USING ERRCODE = '42501';
  END IF;
  IF length(COALESCE(p_text, '')) > 4000 THEN
    RAISE EXCEPTION 'guidelines are limited to 4000 characters';
  END IF;
  UPDATE companies
  SET settings = jsonb_set(settings, '{content_guidelines}', to_jsonb(trim(COALESCE(p_text, ''))))
  WHERE id = p_company;
END;
$$;
REVOKE ALL ON FUNCTION set_content_guidelines(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION set_content_guidelines(uuid, text) TO authenticated;

-- Kozak's first guideline, from the pilot review. Editable in the app.
UPDATE companies
SET settings = jsonb_set(
  settings, '{content_guidelines}',
  to_jsonb('Use Ukrainian spellings for Ukrainian places and names (Lviv, Kyiv, Odesa, Kharkiv). Never use or accept Russian spellings (Lvov, Kiev, Odessa, Kharkov).'::text)
)
WHERE slug = 'kozak';

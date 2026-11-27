-- 040_training_content_2b.sql
-- Training Center Phase 2b: photo questions, custom questions, admin review
-- and editing, and edit-triggered regeneration.
--
-- 1. knowledge_units.kind separates what the AI engine owns ('generated')
--    from photo questions built from menu photos ('photo') and questions
--    admins write themselves ('custom'). A generation run only ever retires
--    'generated' units, so regenerating a dish never wipes its photo or
--    custom questions. Custom units stand alone (source_type 'custom',
--    source_id = their own id).
-- 2. generation_jobs.content_hash: the source text alone, without the rules.
--    Edit-triggered refreshes compare this, so an admin saving a dish
--    regenerates it only when its text actually changed — a rules or
--    guidelines change never starts spending on its own.
-- 3. sync_photo_questions(): no AI. Each dish with at least one photo gets
--    two questions — photo → name ("Which dish is this?") and name → photo
--    ("Which photo shows …?"). Wrong options are picked when the question
--    is shown (Phase 3), from other dishes in the same category.
-- 4. Admin actions on questions — approve / pull / restore, edit (a new
--    immutable version; earlier answers keep pointing at the old one), and
--    custom questions — all company-admin-only SECURITY DEFINER functions,
--    since question tables have no client write policies.
-- 5. training-media storage bucket for custom question images, one folder
--    per company (<company_id>/<file>).

-- ── 1. Unit kinds ───────────────────────────────────────────────────────────

ALTER TABLE knowledge_units ADD COLUMN kind text NOT NULL DEFAULT 'generated';
ALTER TABLE knowledge_units
  ADD CONSTRAINT unit_kind_values CHECK (kind IN ('generated', 'photo', 'custom'));

ALTER TABLE knowledge_units DROP CONSTRAINT unit_source_type_values;
ALTER TABLE knowledge_units
  ADD CONSTRAINT unit_source_type_values CHECK (source_type IN ('menu_item', 'sop', 'custom'));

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

  -- Only the engine's own units: photo and custom questions survive regeneration.
  WITH retired AS (
    UPDATE knowledge_units
    SET status = 'retired', retired_at = now()
    WHERE source_type = v_job.source_type AND source_id = v_job.source_id
      AND kind = 'generated' AND status = 'active' AND NOT (id = ANY (v_keep))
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

-- ── 2. Content hash on jobs ─────────────────────────────────────────────────

ALTER TABLE generation_jobs ADD COLUMN content_hash text;

-- ── Shared: one question with its first version and answer key ──────────────

CREATE OR REPLACE FUNCTION insert_question(
  p_company uuid, p_unit uuid, p_type text, p_difficulty smallint, p_origin text, p_status text,
  p_prompt text, p_content jsonb, p_image_paths text[], p_answer jsonb, p_explanation text
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_q uuid;
  v_ver uuid;
BEGIN
  INSERT INTO questions (company_id, unit_id, type, difficulty, origin, status)
  VALUES (p_company, p_unit, p_type, p_difficulty, p_origin, p_status)
  RETURNING id INTO v_q;

  INSERT INTO question_versions (company_id, question_id, version, prompt, content, image_paths, approved_by, approved_at)
  VALUES (
    p_company, v_q, 1, p_prompt, COALESCE(p_content, '{}'), COALESCE(p_image_paths, '{}'),
    CASE WHEN p_origin = 'custom' THEN auth.uid() END,
    CASE WHEN p_origin = 'custom' THEN now() END
  )
  RETURNING id INTO v_ver;

  INSERT INTO question_answer_keys (question_version_id, company_id, answer, explanation)
  VALUES (v_ver, p_company, p_answer, COALESCE(p_explanation, ''));

  UPDATE questions SET current_version_id = v_ver WHERE id = v_q;
  RETURN v_q;
END;
$$;
REVOKE ALL ON FUNCTION insert_question(uuid, uuid, text, smallint, text, text, text, jsonb, text[], jsonb, text)
  FROM PUBLIC, anon, authenticated;

-- ── 3. Photo questions ──────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION sync_photo_questions(p_company uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_item     record;
  v_unit     uuid;
  v_noun     text;
  v_added    integer := 0;
  v_retired  integer := 0;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT is_company_admin(p_company) THEN
    RAISE EXCEPTION 'company admins only' USING ERRCODE = '42501';
  END IF;

  -- Retire photo units whose dish is gone, excluded, or has no photos left.
  WITH gone AS (
    UPDATE knowledge_units u
    SET status = 'retired', retired_at = now()
    WHERE u.company_id = p_company AND u.kind = 'photo' AND u.status = 'active'
      AND NOT EXISTS (
        SELECT 1 FROM menu_items m
        WHERE m.id = u.source_id AND m.category IS DISTINCT FROM 'Merch'
          AND EXISTS (SELECT 1 FROM menu_item_photos p WHERE p.menu_item_id = m.id)
      )
    RETURNING u.id
  ), q AS (
    UPDATE questions SET status = 'retired', updated_at = now()
    WHERE unit_id IN (SELECT id FROM gone) AND status <> 'retired'
  )
  SELECT count(*) INTO v_retired FROM gone;

  -- Add them for photographed dishes that don't have them yet.
  FOR v_item IN
    SELECT m.id, m.name, m.category, m.locations
    FROM menu_items m
    WHERE m.company_id = p_company
      AND m.category IS DISTINCT FROM 'Merch'
      AND EXISTS (SELECT 1 FROM menu_item_photos p WHERE p.menu_item_id = m.id)
      AND NOT EXISTS (
        SELECT 1 FROM knowledge_units u
        WHERE u.source_id = m.id AND u.kind = 'photo' AND u.status = 'active'
      )
  LOOP
    v_noun := CASE WHEN v_item.category IN ('Dishes', 'Family packs', 'Bakery') THEN 'dish' ELSE 'drink' END;

    INSERT INTO knowledge_units (
      company_id, source_type, source_id, source_hash, topic, statement, source_quote,
      locations, importance, kind
    ) VALUES (
      p_company, 'menu_item', v_item.id, 'photo', 'presentation_serving',
      'What the ' || v_item.name || ' looks like.', '',
      COALESCE(v_item.locations, '{}'), 'core', 'photo'
    ) RETURNING id INTO v_unit;

    PERFORM insert_question(
      p_company, v_unit, 'image_single', 1::smallint, 'photo', 'active',
      'Which ' || v_noun || ' is this?',
      jsonb_build_object('mode', 'identify', 'menu_item_id', v_item.id),
      '{}', jsonb_build_object('menu_item_id', v_item.id),
      'This is the ' || v_item.name || '.'
    );
    PERFORM insert_question(
      p_company, v_unit, 'image_single', 2::smallint, 'photo', 'active',
      'Which photo shows the ' || v_item.name || '?',
      jsonb_build_object('mode', 'pick', 'menu_item_id', v_item.id),
      '{}', jsonb_build_object('menu_item_id', v_item.id),
      'This is what the ' || v_item.name || ' looks like.'
    );
    v_added := v_added + 1;
  END LOOP;

  RETURN jsonb_build_object('dishes_added', v_added, 'dishes_retired', v_retired);
END;
$$;
REVOKE ALL ON FUNCTION sync_photo_questions(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION sync_photo_questions(uuid) TO authenticated, service_role;

-- ── 4. Admin actions on questions ───────────────────────────────────────────

-- Approve (pending → active), pull (→ retired), reject, or restore (→ active).
CREATE OR REPLACE FUNCTION set_question_status(p_question uuid, p_status text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_q questions;
BEGIN
  SELECT * INTO v_q FROM questions WHERE id = p_question;
  IF v_q IS NULL OR NOT is_company_admin(v_q.company_id) THEN
    RAISE EXCEPTION 'company admins only' USING ERRCODE = '42501';
  END IF;
  IF p_status NOT IN ('active', 'retired', 'rejected') THEN
    RAISE EXCEPTION 'invalid status %', p_status;
  END IF;
  UPDATE questions SET status = p_status, updated_at = now() WHERE id = p_question;
  IF p_status = 'active' THEN
    UPDATE question_versions SET approved_by = auth.uid(), approved_at = now()
    WHERE id = v_q.current_version_id;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION set_question_status(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION set_question_status(uuid, text) TO authenticated;

-- Saves an edit as a new version and makes it current; the question goes
-- live (an admin wrote or checked it). Answers given to earlier versions
-- keep pointing at them.
CREATE OR REPLACE FUNCTION edit_question(
  p_question uuid, p_prompt text, p_content jsonb, p_image_paths text[], p_answer jsonb, p_explanation text
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_q    questions;
  v_next integer;
  v_ver  uuid;
BEGIN
  SELECT * INTO v_q FROM questions WHERE id = p_question FOR UPDATE;
  IF v_q IS NULL OR NOT is_company_admin(v_q.company_id) THEN
    RAISE EXCEPTION 'company admins only' USING ERRCODE = '42501';
  END IF;
  SELECT COALESCE(max(version), 0) + 1 INTO v_next FROM question_versions WHERE question_id = p_question;

  INSERT INTO question_versions (company_id, question_id, version, prompt, content, image_paths, approved_by, approved_at)
  VALUES (v_q.company_id, p_question, v_next, p_prompt, COALESCE(p_content, '{}'), COALESCE(p_image_paths, '{}'), auth.uid(), now())
  RETURNING id INTO v_ver;

  INSERT INTO question_answer_keys (question_version_id, company_id, answer, explanation)
  VALUES (v_ver, v_q.company_id, p_answer, COALESCE(p_explanation, ''));

  UPDATE questions SET current_version_id = v_ver, status = 'active', updated_at = now()
  WHERE id = p_question;
END;
$$;
REVOKE ALL ON FUNCTION edit_question(uuid, text, jsonb, text[], jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION edit_question(uuid, text, jsonb, text[], jsonb, text) TO authenticated;

-- An admin-written question. Custom questions stand alone as their own unit
-- (source_type 'custom'), scoped to the given locations/positions (empty = all).
CREATE OR REPLACE FUNCTION create_custom_question(
  p_company uuid, p_type text, p_prompt text, p_content jsonb, p_image_paths text[],
  p_answer jsonb, p_explanation text, p_locations text[], p_positions text[]
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_unit uuid := gen_random_uuid();
BEGIN
  IF NOT is_company_admin(p_company) THEN
    RAISE EXCEPTION 'company admins only' USING ERRCODE = '42501';
  END IF;
  INSERT INTO knowledge_units (
    id, company_id, source_type, source_id, source_hash, topic, statement, source_quote,
    locations, positions, importance, kind
  ) VALUES (
    v_unit, p_company, 'custom', v_unit, 'custom', 'service_standard', p_prompt, '',
    COALESCE(p_locations, '{}'), COALESCE(p_positions, '{}'), 'core', 'custom'
  );
  RETURN insert_question(
    p_company, v_unit, p_type, 2::smallint, 'custom', 'active',
    p_prompt, p_content, p_image_paths, p_answer, p_explanation
  );
END;
$$;
REVOKE ALL ON FUNCTION create_custom_question(uuid, text, text, jsonb, text[], jsonb, text, text[], text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION create_custom_question(uuid, text, text, jsonb, text[], jsonb, text, text[], text[]) TO authenticated;

-- ── 5. Media for custom questions ───────────────────────────────────────────

INSERT INTO storage.buckets (id, name, public)
VALUES ('training-media', 'training-media', true)
ON CONFLICT (id) DO NOTHING;

-- Company that owns a training-media object (path <company_id>/<file>), or NULL.
CREATE OR REPLACE FUNCTION training_media_company_id(p_name text)
RETURNS uuid
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  RETURN split_part(p_name, '/', 1)::uuid;
EXCEPTION WHEN invalid_text_representation THEN
  RETURN NULL;
END;
$$;

CREATE POLICY "company admins manage training media" ON storage.objects FOR ALL TO authenticated
  USING (bucket_id = 'training-media' AND is_company_admin(training_media_company_id(name)))
  WITH CHECK (bucket_id = 'training-media' AND is_company_admin(training_media_company_id(name)));

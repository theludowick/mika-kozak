-- 038_training_content.sql
-- Training Center rebuild, Phase 2a: the content engine's storage.
--
-- Approved menu items and SOP versions are broken into knowledge units —
-- single facts, rules or steps — each with a short lesson and a few
-- question variants (training-content edge function). The tables:
--
--   knowledge_units       one fact, tied to its source and the source's
--                         content hash at extraction
--   lessons               the 20-second card that introduces a unit
--   questions             a logical question; status decides delivery
--   question_versions     immutable wording/options as staff see them —
--                         never the answer
--   question_answer_keys  answer + explanation, readable only by company
--                         admins and the service role (scoring happens
--                         server-side in Phase 3)
--   generation_jobs       one row per (source, content hash): the same
--                         content is never processed twice; failed jobs
--                         are retried in place
--
-- All writes come from the training-content edge function via
-- apply_generation_result(), so a job's units, lessons, questions and
-- answer keys land in one transaction or not at all.

-- Per-company switches. require_critical_review: critical units' questions
-- wait for an admin instead of publishing (off for Kozak, a test unit).
ALTER TABLE companies ADD COLUMN settings jsonb NOT NULL DEFAULT '{}';
UPDATE companies SET settings = settings || '{"require_critical_review": false}' WHERE slug = 'kozak';

-- ── Units & lessons ─────────────────────────────────────────────────────────

CREATE TABLE knowledge_units (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  source_type   text NOT NULL,
  -- menu_items.id, or sop_versions.id (each SOP version is its own source).
  source_id     uuid NOT NULL,
  source_hash   text NOT NULL,
  topic         text NOT NULL,
  statement     text NOT NULL,
  -- Verbatim passage of the source that supports the statement.
  source_quote  text NOT NULL,
  -- Empty = everywhere the source applies / every position.
  locations     text[] NOT NULL DEFAULT '{}',
  positions     text[] NOT NULL DEFAULT '{}',
  importance    text NOT NULL DEFAULT 'normal',
  status        text NOT NULL DEFAULT 'active',
  created_at    timestamptz NOT NULL DEFAULT now(),
  retired_at    timestamptz,
  CONSTRAINT unit_source_type_values CHECK (source_type IN ('menu_item', 'sop')),
  CONSTRAINT unit_importance_values CHECK (importance IN ('normal', 'critical')),
  CONSTRAINT unit_status_values CHECK (status IN ('active', 'retired'))
);
CREATE INDEX ON knowledge_units (company_id, status);
CREATE INDEX ON knowledge_units (source_type, source_id, status);

CREATE TABLE lessons (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  unit_id     uuid NOT NULL REFERENCES knowledge_units(id) ON DELETE CASCADE,
  title       text NOT NULL,
  body        text NOT NULL,
  status      text NOT NULL DEFAULT 'active',
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lesson_status_values CHECK (status IN ('active', 'retired'))
);
CREATE UNIQUE INDEX lessons_one_active_per_unit ON lessons (unit_id) WHERE status = 'active';

-- ── Questions ───────────────────────────────────────────────────────────────

CREATE TABLE questions (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id          uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  unit_id             uuid NOT NULL REFERENCES knowledge_units(id) ON DELETE CASCADE,
  type                text NOT NULL,
  -- 1 recognise · 2 recall · 3 apply · 4 combine · 5 real-world problem
  difficulty          smallint NOT NULL DEFAULT 2,
  origin              text NOT NULL DEFAULT 'generated',
  status              text NOT NULL,
  current_version_id  uuid,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT question_type_values CHECK (type IN (
    'single', 'multi', 'true_false', 'fill_blank', 'order', 'scenario', 'open', 'image_single'
  )),
  CONSTRAINT question_difficulty_range CHECK (difficulty BETWEEN 1 AND 5),
  CONSTRAINT question_origin_values CHECK (origin IN ('generated', 'photo', 'custom')),
  CONSTRAINT question_status_values CHECK (status IN ('pending_review', 'active', 'rejected', 'retired'))
);
CREATE INDEX ON questions (company_id, status);
CREATE INDEX ON questions (unit_id);

-- What staff see before answering. content by type:
--   single / scenario / image_single  { options: string[] }   (correct one included, shuffled at delivery)
--   multi                             { options: string[] }
--   order                             { steps: string[] }      (stored shuffled)
--   true_false / fill_blank / open    {}                       (prompt says it all; fill_blank uses ___)
CREATE TABLE question_versions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  question_id  uuid NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  version      integer NOT NULL,
  prompt       text NOT NULL,
  content      jsonb NOT NULL DEFAULT '{}',
  image_paths  text[] NOT NULL DEFAULT '{}',
  -- Validator verdict: { ok: boolean, issue?: string }
  validation   jsonb,
  created_at   timestamptz NOT NULL DEFAULT now(),
  approved_by  uuid REFERENCES profiles(id) ON DELETE SET NULL,
  approved_at  timestamptz,
  UNIQUE (question_id, version)
);
ALTER TABLE questions
  ADD CONSTRAINT questions_current_version_fkey
  FOREIGN KEY (current_version_id) REFERENCES question_versions(id) DEFERRABLE INITIALLY DEFERRED;

-- answer by type:
--   single / scenario / image_single  { correct: string }
--   multi                             { correct: string[] }
--   true_false                        { value: boolean }
--   fill_blank                        { accepted: string[] }
--   order                             { order: string[] }
--   open                              { model_answer: string }
CREATE TABLE question_answer_keys (
  question_version_id  uuid PRIMARY KEY REFERENCES question_versions(id) ON DELETE CASCADE,
  company_id           uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  answer               jsonb NOT NULL,
  explanation          text NOT NULL
);

-- ── Jobs ────────────────────────────────────────────────────────────────────

CREATE TABLE generation_jobs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  source_type   text NOT NULL,
  source_id     uuid NOT NULL,
  source_hash   text NOT NULL,
  -- Display label (dish name / SOP title) so the admin screen needs no joins.
  label         text NOT NULL,
  status        text NOT NULL DEFAULT 'queued',
  attempts      integer NOT NULL DEFAULT 0,
  error         text,
  -- { units_kept, units_added, units_retired, questions_active, questions_rejected,
  --   questions_pending, input_tokens, output_tokens, cost_usd }
  stats         jsonb NOT NULL DEFAULT '{}',
  requested_by  uuid REFERENCES profiles(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  started_at    timestamptz,
  finished_at   timestamptz,
  CONSTRAINT job_source_type_values CHECK (source_type IN ('menu_item', 'sop')),
  CONSTRAINT job_status_values CHECK (status IN ('queued', 'running', 'done', 'failed')),
  UNIQUE (source_type, source_id, source_hash)
);
CREATE INDEX ON generation_jobs (company_id, status, created_at);

-- ── RLS ─────────────────────────────────────────────────────────────────────
-- Members read units, lessons and question wording (Phase 3 delivers through
-- the training function anyway); answer keys and jobs are admin-only; no
-- client writes — the edge function is the only writer.

ALTER TABLE knowledge_units ENABLE ROW LEVEL SECURITY;
CREATE POLICY "members read units" ON knowledge_units FOR SELECT TO authenticated
  USING (is_company_member(company_id));

ALTER TABLE lessons ENABLE ROW LEVEL SECURITY;
CREATE POLICY "members read lessons" ON lessons FOR SELECT TO authenticated
  USING (is_company_member(company_id));

ALTER TABLE questions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "members read questions" ON questions FOR SELECT TO authenticated
  USING (is_company_member(company_id));

ALTER TABLE question_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "members read question versions" ON question_versions FOR SELECT TO authenticated
  USING (is_company_member(company_id));

ALTER TABLE question_answer_keys ENABLE ROW LEVEL SECURITY;
CREATE POLICY "company admins read answer keys" ON question_answer_keys FOR SELECT TO authenticated
  USING (is_company_admin(company_id));

ALTER TABLE generation_jobs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "company admins read jobs" ON generation_jobs FOR SELECT TO authenticated
  USING (is_company_admin(company_id));

-- ── Worker functions (service role only) ────────────────────────────────────

-- Takes the oldest queued job for a company, or NULL. SKIP LOCKED lets two
-- workers run side by side without picking the same job.
CREATE OR REPLACE FUNCTION claim_generation_job(p_company uuid)
RETURNS generation_jobs
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE generation_jobs
  SET status = 'running', attempts = attempts + 1, started_at = now(), error = NULL
  WHERE id = (
    SELECT id FROM generation_jobs
    WHERE company_id = p_company AND status = 'queued'
    ORDER BY created_at
    FOR UPDATE SKIP LOCKED
    LIMIT 1
  )
  RETURNING *;
$$;

-- Applies one job's result atomically.
--
-- p_result:
--   keep_unit_ids  uuid[]   active units of this source that are still true
--   new_units      [{ topic, statement, source_quote, locations, positions, importance,
--                     lesson: { title, body },
--                     questions: [{ type, difficulty, status, prompt, content,
--                                   answer, explanation, validation }] }]
--   stats          jsonb    merged into generation_jobs.stats
--
-- Active units of the source not kept are retired with their lessons and
-- questions (history stays for audit). Kept units move to the new hash.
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
      locations, positions, importance
    ) VALUES (
      v_job.company_id, v_job.source_type, v_job.source_id, v_job.source_hash,
      v_unit ->> 'topic', v_unit ->> 'statement', v_unit ->> 'source_quote',
      ARRAY(SELECT jsonb_array_elements_text(COALESCE(v_unit -> 'locations', '[]'))),
      ARRAY(SELECT jsonb_array_elements_text(COALESCE(v_unit -> 'positions', '[]'))),
      COALESCE(v_unit ->> 'importance', 'normal')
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

REVOKE ALL ON FUNCTION claim_generation_job(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION apply_generation_result(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION claim_generation_job(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION apply_generation_result(uuid, jsonb) TO service_role;

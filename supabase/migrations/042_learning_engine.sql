-- 042_learning_engine.sql
-- Phase 3 — the learning engine behind the Train tab.
--
--   employee_knowledge  FSRS memory state per employee × knowledge unit
--   training_sessions   one planned session (~8 activities); answer keys for
--                       its items live here, server-side only
--   answer_attempts     append-only; one per session item, deduplicated by an
--                       idempotency key so a retried request can't double-count
--   learning_events     analytics log (lesson views, answers, sessions) for
--                       later experiments
--
-- Every write goes through the training edge function (service role) and
-- apply_answer(), which records the attempt and the new memory state in one
-- transaction. Clients only read their own knowledge and attempts.

-- ── Tables ──────────────────────────────────────────────────────────────────

CREATE TABLE employee_knowledge (
  user_id           uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  unit_id           uuid NOT NULL REFERENCES knowledge_units(id) ON DELETE CASCADE,
  company_id        uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  -- The ts-fsrs Card, as JSON. due/state/lapses are copied out for querying.
  card              jsonb NOT NULL,
  due               timestamptz NOT NULL,
  -- 0 new · 1 learning · 2 review · 3 relearning (ts-fsrs State)
  state             smallint NOT NULL,
  reps              integer NOT NULL DEFAULT 0,
  lapses            integer NOT NULL DEFAULT 0,
  -- 1 Again · 2 Hard · 3 Good · 4 Easy
  last_rating       smallint,
  -- So the next review uses a different variant of the same fact.
  last_question_id  uuid,
  last_reviewed_at  timestamptz,
  PRIMARY KEY (user_id, unit_id)
);
CREATE INDEX ON employee_knowledge (user_id, due);
CREATE INDEX ON employee_knowledge (company_id);

CREATE TABLE training_sessions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  mode          text NOT NULL,
  location      text NOT NULL,
  position      text NOT NULL,
  -- What the player shows, without answers: [{ kind, unitId, ... }]
  items         jsonb NOT NULL,
  -- Per item: the correct answer in delivered (shuffled) terms. Never sent
  -- to the client before that item is answered.
  answer_keys   jsonb NOT NULL,
  status        text NOT NULL DEFAULT 'active',
  -- The location's calendar day the session was started on.
  local_date    date NOT NULL,
  summary       jsonb,
  started_at    timestamptz NOT NULL DEFAULT now(),
  completed_at  timestamptz,
  CONSTRAINT session_mode_values CHECK (mode IN ('today', 'practice')),
  CONSTRAINT session_status_values CHECK (status IN ('active', 'completed', 'abandoned'))
);
CREATE INDEX ON training_sessions (user_id, status, local_date);

CREATE TABLE answer_attempts (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id           uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id              uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  session_id           uuid NOT NULL REFERENCES training_sessions(id) ON DELETE CASCADE,
  item_index           integer NOT NULL,
  unit_id              uuid NOT NULL REFERENCES knowledge_units(id) ON DELETE CASCADE,
  question_id          uuid NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  question_version_id  uuid NOT NULL REFERENCES question_versions(id) ON DELETE CASCADE,
  response             jsonb NOT NULL,
  is_correct           boolean NOT NULL,
  rating               smallint NOT NULL,
  latency_ms           integer,
  -- Delayed-reveal "Show answer options" — logged only; scoring ignores it.
  options_hidden       boolean NOT NULL DEFAULT false,
  idempotency_key      text NOT NULL UNIQUE,
  created_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, item_index)
);
CREATE INDEX ON answer_attempts (user_id, created_at DESC);
CREATE INDEX ON answer_attempts (question_id);

CREATE TABLE learning_events (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id  uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  session_id  uuid REFERENCES training_sessions(id) ON DELETE SET NULL,
  type        text NOT NULL,
  data        jsonb NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON learning_events (company_id, created_at);

-- ── RLS ─────────────────────────────────────────────────────────────────────
-- Sessions and events: no client access (answer keys live in sessions).
-- Knowledge and attempts: your own, or your company's if you're its admin.

ALTER TABLE employee_knowledge ENABLE ROW LEVEL SECURITY;
CREATE POLICY "read own or admin knowledge" ON employee_knowledge FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR is_company_admin(company_id));

ALTER TABLE answer_attempts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "read own or admin attempts" ON answer_attempts FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR is_company_admin(company_id));

ALTER TABLE training_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE learning_events ENABLE ROW LEVEL SECURITY;

-- ── apply_answer ────────────────────────────────────────────────────────────
-- Records one answer and the unit's new memory state together. Returns false
-- (and changes nothing) when this attempt was already recorded — a retried
-- request, or a second answer to the same session item.
--
-- p_attempt:   { company_id, user_id, session_id, item_index, unit_id,
--                question_id, question_version_id, response, is_correct,
--                rating, latency_ms, options_hidden, idempotency_key }
-- p_knowledge: { card, due, state, reps, lapses }

CREATE OR REPLACE FUNCTION apply_answer(p_attempt jsonb, p_knowledge jsonb)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO answer_attempts (
    company_id, user_id, session_id, item_index, unit_id, question_id, question_version_id,
    response, is_correct, rating, latency_ms, options_hidden, idempotency_key
  ) VALUES (
    (p_attempt->>'company_id')::uuid,
    (p_attempt->>'user_id')::uuid,
    (p_attempt->>'session_id')::uuid,
    (p_attempt->>'item_index')::integer,
    (p_attempt->>'unit_id')::uuid,
    (p_attempt->>'question_id')::uuid,
    (p_attempt->>'question_version_id')::uuid,
    p_attempt->'response',
    (p_attempt->>'is_correct')::boolean,
    (p_attempt->>'rating')::smallint,
    (p_attempt->>'latency_ms')::integer,
    COALESCE((p_attempt->>'options_hidden')::boolean, false),
    p_attempt->>'idempotency_key'
  )
  ON CONFLICT DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    RETURN false;
  END IF;

  INSERT INTO employee_knowledge (
    user_id, unit_id, company_id, card, due, state, reps, lapses,
    last_rating, last_question_id, last_reviewed_at
  ) VALUES (
    (p_attempt->>'user_id')::uuid,
    (p_attempt->>'unit_id')::uuid,
    (p_attempt->>'company_id')::uuid,
    p_knowledge->'card',
    (p_knowledge->>'due')::timestamptz,
    (p_knowledge->>'state')::smallint,
    (p_knowledge->>'reps')::integer,
    (p_knowledge->>'lapses')::integer,
    (p_attempt->>'rating')::smallint,
    (p_attempt->>'question_id')::uuid,
    now()
  )
  ON CONFLICT (user_id, unit_id) DO UPDATE SET
    card = EXCLUDED.card,
    due = EXCLUDED.due,
    state = EXCLUDED.state,
    reps = EXCLUDED.reps,
    lapses = EXCLUDED.lapses,
    last_rating = EXCLUDED.last_rating,
    last_question_id = EXCLUDED.last_question_id,
    last_reviewed_at = EXCLUDED.last_reviewed_at;

  INSERT INTO learning_events (company_id, user_id, session_id, type, data)
  VALUES (
    (p_attempt->>'company_id')::uuid,
    (p_attempt->>'user_id')::uuid,
    (p_attempt->>'session_id')::uuid,
    'answer',
    jsonb_build_object(
      'question_id', p_attempt->>'question_id',
      'unit_id', p_attempt->>'unit_id',
      'is_correct', (p_attempt->>'is_correct')::boolean,
      'rating', (p_attempt->>'rating')::smallint,
      'latency_ms', (p_attempt->>'latency_ms')::integer,
      'options_hidden', COALESCE((p_attempt->>'options_hidden')::boolean, false)
    )
  );
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION apply_answer(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION apply_answer(jsonb, jsonb) TO service_role;

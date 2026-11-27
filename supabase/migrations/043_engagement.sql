-- 043_engagement.sql
-- Phase 4 — XP, levels, the weekly streak and achievements for the Train tab.
-- The rules live in supabase/functions/_shared/engagement.ts; these tables
-- only record what was awarded, so everything else (level, title, streak) is
-- rebuilt from them on read.
--
--   xp_ledger            append-only XP awards; award_key is unique, so a
--                        retried answer or a second "complete" can't pay twice
--   streak_credits       one row per day a substantive session was finished
--                        (the location's calendar day); weeks are derived
--   achievement_unlocks  one row per achievement per person
--
-- Answer XP is written by apply_answer() in the same transaction as the
-- attempt; session XP, the streak credit and unlocks by finish_session().
-- Old quiz coins carry over 1:1 as one 'coins_conversion' row per person.
-- The old gamification tables stay until the old quiz code is removed.

-- ── Tables ──────────────────────────────────────────────────────────────────

CREATE TABLE xp_ledger (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id    uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  delta         integer NOT NULL,
  rule_key      text NOT NULL,
  rule_version  integer NOT NULL,
  award_key     text NOT NULL UNIQUE,
  session_id    uuid REFERENCES training_sessions(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON xp_ledger (user_id, company_id);

CREATE TABLE streak_credits (
  user_id       uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  company_id    uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  local_date    date NOT NULL,
  session_id    uuid REFERENCES training_sessions(id) ON DELETE SET NULL,
  rule_version  integer NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, company_id, local_date)
);

CREATE TABLE achievement_unlocks (
  user_id       uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  company_id    uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  code          text NOT NULL,
  rule_version  integer NOT NULL,
  -- What was true when it unlocked (streak, level, counts…).
  evidence      jsonb NOT NULL DEFAULT '{}',
  session_id    uuid REFERENCES training_sessions(id) ON DELETE SET NULL,
  unlocked_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, company_id, code)
);

-- ── RLS: read your own, or your company's if you're its admin ───────────────

ALTER TABLE xp_ledger ENABLE ROW LEVEL SECURITY;
CREATE POLICY "read own or admin xp" ON xp_ledger FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR is_company_admin(company_id));

ALTER TABLE streak_credits ENABLE ROW LEVEL SECURITY;
CREATE POLICY "read own or admin streak credits" ON streak_credits FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR is_company_admin(company_id));

ALTER TABLE achievement_unlocks ENABLE ROW LEVEL SECURITY;
CREATE POLICY "read own or admin unlocks" ON achievement_unlocks FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR is_company_admin(company_id));

-- ── apply_answer: now also writes the answer's XP award ─────────────────────
-- p_xp: null, or { delta, rule_key, rule_version }. Its award key is the
-- attempt's idempotency key, so it's paid once, with the attempt.

DROP FUNCTION apply_answer(jsonb, jsonb);

CREATE FUNCTION apply_answer(p_attempt jsonb, p_knowledge jsonb, p_xp jsonb DEFAULT NULL)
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

  IF p_xp IS NOT NULL AND (p_xp->>'delta')::integer > 0 THEN
    INSERT INTO xp_ledger (company_id, user_id, delta, rule_key, rule_version, award_key, session_id)
    VALUES (
      (p_attempt->>'company_id')::uuid,
      (p_attempt->>'user_id')::uuid,
      (p_xp->>'delta')::integer,
      p_xp->>'rule_key',
      (p_xp->>'rule_version')::integer,
      'answer:' || (p_attempt->>'idempotency_key'),
      (p_attempt->>'session_id')::uuid
    )
    ON CONFLICT (award_key) DO NOTHING;
  END IF;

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
      'options_hidden', COALESCE((p_attempt->>'options_hidden')::boolean, false),
      'xp', COALESCE((p_xp->>'delta')::integer, 0)
    )
  );
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION apply_answer(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION apply_answer(jsonb, jsonb, jsonb) TO service_role;

-- ── finish_session ──────────────────────────────────────────────────────────
-- Closes a session and records what it earned, in one transaction. Returns
-- false (and changes nothing) if the session was no longer active.
--
-- p_awards:  [{ delta, rule_key, rule_version, award_key }]
-- p_credit:  null, or { local_date, rule_version }
-- p_unlocks: [{ code, rule_version, evidence }]

CREATE FUNCTION finish_session(
  p_session_id uuid,
  p_summary jsonb,
  p_awards jsonb,
  p_credit jsonb,
  p_unlocks jsonb
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user uuid;
  v_company uuid;
BEGIN
  UPDATE training_sessions
     SET status = 'completed', completed_at = now(), summary = p_summary
   WHERE id = p_session_id AND status = 'active'
  RETURNING user_id, company_id INTO v_user, v_company;

  IF v_user IS NULL THEN
    RETURN false;
  END IF;

  INSERT INTO xp_ledger (company_id, user_id, delta, rule_key, rule_version, award_key, session_id)
  SELECT v_company, v_user, (a->>'delta')::integer, a->>'rule_key',
         (a->>'rule_version')::integer, a->>'award_key', p_session_id
    FROM jsonb_array_elements(COALESCE(p_awards, '[]')) a
   WHERE (a->>'delta')::integer > 0
  ON CONFLICT (award_key) DO NOTHING;

  IF p_credit IS NOT NULL THEN
    INSERT INTO streak_credits (user_id, company_id, local_date, session_id, rule_version)
    VALUES (v_user, v_company, (p_credit->>'local_date')::date, p_session_id,
            (p_credit->>'rule_version')::integer)
    ON CONFLICT DO NOTHING;
  END IF;

  INSERT INTO achievement_unlocks (user_id, company_id, code, rule_version, evidence, session_id)
  SELECT v_user, v_company, u->>'code', (u->>'rule_version')::integer,
         COALESCE(u->'evidence', '{}'), p_session_id
    FROM jsonb_array_elements(COALESCE(p_unlocks, '[]')) u
  ON CONFLICT DO NOTHING;

  INSERT INTO learning_events (company_id, user_id, session_id, type, data)
  VALUES (v_company, v_user, p_session_id, 'session_complete', p_summary);
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION finish_session(uuid, jsonb, jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION finish_session(uuid, jsonb, jsonb, jsonb, jsonb) TO service_role;

-- ── Coins → XP, 1:1 ─────────────────────────────────────────────────────────
-- One row per person and company they belong to, from their old points total.

INSERT INTO xp_ledger (company_id, user_id, delta, rule_key, rule_version, award_key)
SELECT m.company_id, p.user_id, sum(p.points), 'coins_conversion', 1,
       'coins:' || p.user_id || ':' || m.company_id
  FROM points_ledger p
  JOIN company_members m ON m.user_id = p.user_id
 GROUP BY m.company_id, p.user_id
HAVING sum(p.points) > 0
ON CONFLICT (award_key) DO NOTHING;

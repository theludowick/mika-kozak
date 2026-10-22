-- 020_gamification_functions.sql
-- Phase 2 gamification, part 3: the single write path for points, streaks,
-- daily quests, and achievement unlocks. Called once per completed quiz
-- attempt via supabase.rpc('record_quiz_gamification', { p_attempt_id }).
--
-- SECURITY DEFINER so it can write to tables that grant `authenticated` no
-- write policy at all (018/019) — the auth.uid() check below is what
-- actually prevents one user from awarding points against another user's
-- attempt id; RLS itself is bypassed for this function's duration.
--
-- Idempotency: the very first write is a points_ledger insert guarded by
-- UNIQUE(attempt_id, reason) with ON CONFLICT DO NOTHING. If that insert
-- finds a pre-existing row (a retry/duplicate call), FOUND is false and the
-- function short-circuits, returning current state with no further writes —
-- so a dropped/retried client call can never double-award anything.

CREATE OR REPLACE FUNCTION public.record_quiz_gamification(p_attempt_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id            uuid;
  v_correct_count      integer;
  v_answered_count     integer;
  v_is_qotd            boolean;
  v_qotd_date          date;
  v_today              date := (now() AT TIME ZONE 'utc')::date;
  v_yesterday          date := v_today - 1;
  v_points_correct     integer := 0;
  v_points_qotd_bonus  integer := 0;
  v_had_prior_qotd     boolean;
  v_gap                integer;
  v_freeze_consumed    integer := 0;
  v_points_quests      integer := 0;
  v_stats              user_stats%ROWTYPE;
  v_quest              quest_definitions%ROWTYPE;
  v_newly_unlocked     jsonb;
BEGIN
  SELECT user_id, correct_count, (correct_count + incorrect_count), is_quiz_of_day, quiz_of_day_date
    INTO v_user_id, v_correct_count, v_answered_count, v_is_qotd, v_qotd_date
  FROM quiz_attempts WHERE id = p_attempt_id;

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'attempt % not found', p_attempt_id;
  END IF;
  IF v_user_id <> auth.uid() THEN
    RAISE EXCEPTION 'not authorized for this attempt';
  END IF;

  INSERT INTO points_ledger (user_id, attempt_id, points, reason)
  VALUES (v_user_id, p_attempt_id, v_correct_count * 10, 'correct_answers')
  ON CONFLICT (attempt_id, reason) DO NOTHING;

  IF NOT FOUND THEN
    SELECT * INTO v_stats FROM user_stats WHERE user_id = v_user_id;
    RETURN jsonb_build_object(
      'already_processed', true,
      'points_awarded', 0,
      'total_points', COALESCE(v_stats.total_points, 0),
      'current_streak', COALESCE(v_stats.current_streak, 0),
      'longest_streak', COALESCE(v_stats.longest_streak, 0),
      'freeze_consumed', 0,
      'newly_unlocked', '[]'::jsonb
    );
  END IF;

  v_points_correct := v_correct_count * 10;

  -- Quiz of the Day bonus — only the first QOTD completion of that date.
  IF v_is_qotd AND v_qotd_date IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM quiz_attempts
      WHERE user_id = v_user_id AND is_quiz_of_day = true
        AND quiz_of_day_date = v_qotd_date AND id <> p_attempt_id
    ) INTO v_had_prior_qotd;

    IF NOT v_had_prior_qotd THEN
      v_points_qotd_bonus := 50;
      INSERT INTO points_ledger (user_id, attempt_id, points, reason)
      VALUES (v_user_id, p_attempt_id, v_points_qotd_bonus, 'quiz_of_day_bonus')
      ON CONFLICT (attempt_id, reason) DO NOTHING;
    END IF;
  END IF;

  INSERT INTO user_stats (user_id) VALUES (v_user_id) ON CONFLICT (user_id) DO NOTHING;
  SELECT * INTO v_stats FROM user_stats WHERE user_id = v_user_id FOR UPDATE;

  -- Streak recompute (write-time, authoritative). See user_stats_effective
  -- (018) for the read-time projection that covers the gap between "missed"
  -- and "next completed quiz" without a cron job.
  IF v_stats.last_activity_date IS NULL OR v_stats.last_activity_date < v_today THEN
    IF v_stats.last_activity_date IS NULL THEN
      v_stats.current_streak := 1;
    ELSIF v_stats.last_activity_date = v_yesterday THEN
      v_stats.current_streak := v_stats.current_streak + 1;
    ELSE
      v_gap := v_today - v_stats.last_activity_date - 1;  -- fully missed days
      IF v_gap > 0 AND v_stats.freezes_available >= v_gap THEN
        v_stats.freezes_available := v_stats.freezes_available - v_gap;
        v_stats.freezes_used_total := v_stats.freezes_used_total + v_gap;
        v_freeze_consumed := v_gap;
        v_stats.current_streak := v_stats.current_streak + 1;
      ELSE
        v_stats.current_streak := 1;
      END IF;
    END IF;
    v_stats.last_activity_date := v_today;
  END IF;
  -- else: a 2nd+ attempt on the same UTC day — streak untouched, only totals accrue.

  v_stats.longest_streak        := GREATEST(v_stats.longest_streak, v_stats.current_streak);
  v_stats.total_points          := v_stats.total_points + v_points_correct + v_points_qotd_bonus;
  v_stats.total_correct_answers := v_stats.total_correct_answers + v_correct_count;
  v_stats.total_quiz_attempts   := v_stats.total_quiz_attempts + 1;

  UPDATE user_stats SET
    total_points = v_stats.total_points, total_correct_answers = v_stats.total_correct_answers,
    total_quiz_attempts = v_stats.total_quiz_attempts, current_streak = v_stats.current_streak,
    longest_streak = v_stats.longest_streak, last_activity_date = v_stats.last_activity_date,
    freezes_available = v_stats.freezes_available, freezes_used_total = v_stats.freezes_used_total,
    updated_at = now()
  WHERE user_id = v_user_id;

  -- Daily quests
  FOR v_quest IN SELECT * FROM quest_definitions WHERE is_active = true LOOP
    INSERT INTO user_daily_quest_progress (user_id, quest_definition_id, quest_date, progress, target)
    VALUES (v_user_id, v_quest.id, v_today, 0, v_quest.target_value)
    ON CONFLICT (user_id, quest_definition_id, quest_date) DO NOTHING;

    IF v_quest.code = 'complete_quiz_of_day' AND v_is_qotd THEN
      UPDATE user_daily_quest_progress SET progress = LEAST(target, 1)
      WHERE user_id = v_user_id AND quest_definition_id = v_quest.id AND quest_date = v_today;
    ELSIF v_quest.code = 'answer_n_questions' THEN
      UPDATE user_daily_quest_progress SET progress = LEAST(target, progress + v_answered_count)
      WHERE user_id = v_user_id AND quest_definition_id = v_quest.id AND quest_date = v_today;
    END IF;

    UPDATE user_daily_quest_progress
    SET completed_at = now(), points_awarded = v_quest.points_reward
    WHERE user_id = v_user_id AND quest_definition_id = v_quest.id AND quest_date = v_today
      AND progress >= target AND completed_at IS NULL;

    IF FOUND THEN
      INSERT INTO points_ledger (user_id, attempt_id, points, reason)
      VALUES (v_user_id, p_attempt_id, v_quest.points_reward, 'quest:' || v_quest.code)
      ON CONFLICT (attempt_id, reason) DO NOTHING;
      IF FOUND THEN
        UPDATE user_stats SET total_points = total_points + v_quest.points_reward WHERE user_id = v_user_id;
        v_points_quests := v_points_quests + v_quest.points_reward;
      END IF;
    END IF;
  END LOOP;

  -- Achievement evaluation — re-reads user_stats since quests above may have
  -- added more points than the streak/correct-answer block alone.
  WITH refreshed AS (SELECT * FROM user_stats WHERE user_id = v_user_id),
  inserted AS (
    INSERT INTO user_achievements (user_id, achievement_id, attempt_id)
    SELECT v_user_id, a.id, p_attempt_id
    FROM achievements a, refreshed r
    WHERE a.is_active = true
      AND (
        (a.criteria_type = 'streak_days'   AND r.current_streak        >= a.criteria_value) OR
        (a.criteria_type = 'total_correct' AND r.total_correct_answers >= a.criteria_value) OR
        (a.criteria_type = 'total_points'  AND r.total_points          >= a.criteria_value)
      )
      AND NOT EXISTS (SELECT 1 FROM user_achievements ua WHERE ua.user_id = v_user_id AND ua.achievement_id = a.id)
    RETURNING achievement_id
  )
  SELECT jsonb_agg(jsonb_build_object('code', a.code, 'name', a.name, 'description', a.description, 'icon', a.icon))
  INTO v_newly_unlocked
  FROM inserted JOIN achievements a ON a.id = inserted.achievement_id;

  RETURN jsonb_build_object(
    'already_processed', false,
    'points_awarded', v_points_correct + v_points_qotd_bonus + v_points_quests,
    'total_points', (SELECT total_points FROM user_stats WHERE user_id = v_user_id),
    'current_streak', v_stats.current_streak,
    'longest_streak', v_stats.longest_streak,
    'freeze_consumed', v_freeze_consumed,
    'newly_unlocked', COALESCE(v_newly_unlocked, '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.record_quiz_gamification(uuid) TO authenticated;

-- 044_retire_old_quiz.sql
-- Drops the old quiz's question bank and gamification now that the Train tab
-- (042, 043) replaces both and the app no longer reads them. The question
-- tables were already empty; coins were carried over to xp_ledger by 043.
-- quiz_attempts / quiz_responses stay as an archive of old quiz history.
-- No CASCADE: anything still depending on these should stop the drop.

-- Staleness triggers that only updated the old question and guest-tag tables.
DROP TRIGGER menu_item_content_changed ON menu_items;
DROP TRIGGER menu_item_guest_tags_stale ON menu_items;
DROP TRIGGER sop_version_content_changed ON sop_versions;
DROP FUNCTION flag_stale_menu_item_questions();
DROP FUNCTION flag_stale_menu_item_guest_tags();
DROP FUNCTION flag_stale_sop_questions();

-- Old gamification (020).
DROP FUNCTION record_quiz_gamification(uuid);
DROP VIEW user_stats_effective;
DROP TABLE user_achievements, achievements, user_daily_quest_progress, quest_definitions,
  user_stats, points_ledger;

-- Old question bank (013 and later).
DROP VIEW quiz_admin_queue;
DROP TABLE sop_questions, menu_item_questions, general_questions,
  quiz_answers_legacy, quiz_questions_legacy, glossary_terms, menu_item_guest_tags;

-- 031_generated_question_sources.sql
-- Photo questions (photo → name, name → pick the photo, match pairs) are
-- built live in the client from menu_items + menu_item_photos
-- (src/features/quiz/menuVisualQuestions.ts) — there's no question row.
-- Their answers still go into quiz_responses so spaced review, accuracy and
-- the hub's coaching line see them; question_id is the menu item's id (for
-- a match, the first item of its group).
--
-- Only the CHECK constraint changes. Until this is applied the client keeps
-- the stored-question responses and drops the photo ones on a check
-- violation (see saveQuizAttempt), so nothing breaks in the meantime.

ALTER TABLE quiz_responses DROP CONSTRAINT question_source_values;

ALTER TABLE quiz_responses ADD CONSTRAINT question_source_values CHECK (
  question_source IN (
    'sop', 'menu_item', 'general',
    'menu_photo', 'menu_photo_pick', 'menu_match'
  )
);

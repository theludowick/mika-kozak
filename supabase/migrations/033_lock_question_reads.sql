-- 033_lock_question_reads.sql
-- Security hotfix ahead of the Training Center rebuild: the question tables
-- carried answer keys (correct_answer) behind `FOR SELECT TO public USING
-- (true)`, so anyone holding the publishable key could read every answer
-- without logging in. Narrow reads to signed-in users. Company scoping
-- replaces these policies in the Phase 1 RLS rewrite, and the tables
-- themselves are retired once the knowledge-unit question bank lands.

DROP POLICY IF EXISTS "Anyone can read menu item questions" ON menu_item_questions;
CREATE POLICY "Authenticated users can read menu item questions"
  ON menu_item_questions FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "Anyone can read general questions" ON general_questions;
CREATE POLICY "Authenticated users can read general questions"
  ON general_questions FOR SELECT TO authenticated USING (true);

-- Legacy CSV-era bank: only the admin import screen reads it, through the
-- admin-only policy from 013. An older blanket read policy was still live
-- in production alongside it.
DROP POLICY IF EXISTS "Anyone can read quiz questions" ON quiz_questions_legacy;

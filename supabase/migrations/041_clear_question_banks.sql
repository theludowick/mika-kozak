-- 041_clear_question_banks.sql
-- Every quiz question is cleared so the bank restarts from the content
-- engine under the current rules (questionRules.ts 2026-11-27.4): no
-- open-answer, fill-in-the-blank or spot-the-mistake questions, with
-- guardrails on choose-multiple and true/false.
--
-- Cleared: the old bank (menu_item_questions, sop_questions,
-- general_questions), the CSV-era legacy bank (quiz_questions_legacy,
-- quiz_answers_legacy) and the new bank (knowledge_units, lessons, questions,
-- question_versions, question_answer_keys) with its generation_jobs history.
-- Staff answer history (quiz_attempts, quiz_responses) is kept.
--
-- Everything is copied into the archive schema first — not exposed through
-- the API — so it can be restored if ever needed.
--
-- Open-answer types are also removed from the CHECK constraints, so they
-- can't come back through any path.

CREATE SCHEMA IF NOT EXISTS archive;
REVOKE ALL ON SCHEMA archive FROM PUBLIC, anon, authenticated;

CREATE TABLE archive.menu_item_questions_20261127   AS SELECT * FROM public.menu_item_questions;
CREATE TABLE archive.sop_questions_20261127         AS SELECT * FROM public.sop_questions;
CREATE TABLE archive.general_questions_20261127     AS SELECT * FROM public.general_questions;
CREATE TABLE archive.quiz_questions_legacy_20261127 AS SELECT * FROM public.quiz_questions_legacy;
CREATE TABLE archive.quiz_answers_legacy_20261127   AS SELECT * FROM public.quiz_answers_legacy;
CREATE TABLE archive.knowledge_units_20261127       AS SELECT * FROM public.knowledge_units;
CREATE TABLE archive.lessons_20261127               AS SELECT * FROM public.lessons;
CREATE TABLE archive.questions_20261127             AS SELECT * FROM public.questions;
CREATE TABLE archive.question_versions_20261127     AS SELECT * FROM public.question_versions;
CREATE TABLE archive.question_answer_keys_20261127  AS SELECT * FROM public.question_answer_keys;
CREATE TABLE archive.generation_jobs_20261127       AS SELECT * FROM public.generation_jobs;

TRUNCATE public.menu_item_questions, public.sop_questions, public.general_questions,
         public.quiz_answers_legacy, public.quiz_questions_legacy;

TRUNCATE public.question_answer_keys, public.question_versions, public.questions,
         public.lessons, public.knowledge_units, public.generation_jobs;

ALTER TABLE public.questions DROP CONSTRAINT question_type_values;
ALTER TABLE public.questions ADD CONSTRAINT question_type_values CHECK (type IN (
  'single', 'multi', 'true_false', 'order', 'scenario', 'image_single'
));

ALTER TABLE public.menu_item_questions DROP CONSTRAINT format_values;
ALTER TABLE public.menu_item_questions ADD CONSTRAINT format_values CHECK (format IN ('CS', 'CM', 'CI'));
ALTER TABLE public.general_questions DROP CONSTRAINT format_values;
ALTER TABLE public.general_questions ADD CONSTRAINT format_values CHECK (format IN ('CS', 'CM', 'CI'));

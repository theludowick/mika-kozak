import { z } from 'zod';

// ── Raw CSV row schema ──────────────────────────────────────────────────────

export const QuizRowSchema = z.object({
  ID: z.string().optional(),
  Format: z.string(),
  Topics: z.string().optional(),
  Positions: z.string().optional(),
  Location: z.string().optional(),
  Item: z.string().optional(),
  Question: z.string().optional(),
  OptionA: z.string().optional(),
  OptionB: z.string().optional(),
  OptionC: z.string().optional(),
  OptionD: z.string().optional(),
  Correct: z.string().optional(),
  ModelAnswer: z.string().optional(),
  Image: z.string().optional(),
  Status: z.string(),
});

export type QuizRow = z.infer<typeof QuizRowSchema>;

// ── Question formats ────────────────────────────────────────────────────────

export type QuestionFormat = 'CS' | 'CM' | 'CI' | 'OA' | 'MP';
/** Formats a stored (DB) question can have — match pairs only exist as generated questions. */
export type StoredQuestionFormat = Exclude<QuestionFormat, 'MP'>;

export const FORMAT_LABELS: Record<QuestionFormat, string> = {
  CS: 'Choose One',
  CM: 'Choose Multiple',
  CI: 'Choose the Incorrect',
  OA: 'Open Answer',
  MP: 'Match Pairs',
};

// ── Question sources ────────────────────────────────────────────────────────
// DB sources are rows in sop_questions / menu_item_questions /
// general_questions. Generated sources are built live from menu data (see
// features/quiz/menuVisualQuestions.ts); their question_id is a menu item id.

export type DbQuestionSource = 'sop' | 'menu_item' | 'general';
export type GeneratedQuestionSource =
  | 'menu_photo'
  | 'menu_photo_pick'
  | 'menu_match'
  | 'menu_guest';
export type QuestionSource = DbQuestionSource | GeneratedQuestionSource;

export const DB_QUESTION_SOURCES: readonly DbQuestionSource[] = ['sop', 'menu_item', 'general'];
export function isDbQuestionSource(s: string): s is DbQuestionSource {
  return (DB_QUESTION_SOURCES as readonly string[]).includes(s);
}

// ── Parsed question (used at runtime) ──────────────────────────────────────

export interface QuizOption {
  text: string;
  /** Whether this option is a correct answer */
  isCorrect: boolean;
  /** Picture options ("Which one is the Borsch?") — shown as a photo grid, text revealed after answering. */
  imageUrl?: string | null;
  /** Shown under this option once answered — e.g. why a recommendation is wrong ("Contains nuts"). */
  note?: string;
}

export interface BaseQuestion {
  id: string;
  /** Which source table (or live generator) this question came from — needed to record quiz_responses correctly. */
  sourceType: QuestionSource;
  format: QuestionFormat;
  topics: string[];
  positions: string[];
  locations: string[];
  item: string;
  question: string;
  imageUrl: string | null;
  /** Natural size of imageUrl, when known — lets the photo fill its frame instead of letterboxing. */
  imageWidth?: number | null;
  imageHeight?: number | null;
  /**
   * Spot the mistake: a short passage with one wrong detail — the options
   * are phrases from it and the correct option is the wrong phrase.
   */
  passage?: string;
}

/** Marker on stored question text for spot-the-mistake rows — must match supabase/functions/_shared/generateQuestions.ts. */
export const SPOT_THE_MISTAKE_PREFIX = 'Spot the mistake: ';

export interface MultipleChoiceQuestion extends BaseQuestion {
  format: 'CS' | 'CM' | 'CI';
  /** Options with correct flags — already shuffled at parse time */
  options: QuizOption[];
}

export interface OpenAnswerQuestion extends BaseQuestion {
  format: 'OA';
  modelAnswer: string;
}

export interface MatchPair {
  /** Menu item id — what a correct match is checked against. */
  id: string;
  imageUrl: string;
  label: string;
}

export interface MatchPairsQuestion extends BaseQuestion {
  format: 'MP';
  pairs: MatchPair[];
}

export type ParsedQuestion = MultipleChoiceQuestion | OpenAnswerQuestion | MatchPairsQuestion;

// ── Session types ───────────────────────────────────────────────────────────

/** Result of grade-open-answer (Jev, with a Claude fallback). */
export interface OpenAnswerGrade {
  /** 0–100 */
  score: number;
  verdict: 'nailed' | 'close' | 'partial' | 'missed';
  grader: 'jev' | 'claude';
  /** Key points the answer missed — only the Claude fallback provides these. */
  missedPoints: string[];
}

/** A graded open answer at or above this score counts as correct (coins, accuracy, spaced review). */
export const OPEN_ANSWER_PASS_SCORE = 60;

/** true/false for anything auto-graded; null for skipped, unanswered or ungraded open answers. */
export function gradedCorrectness(a: AnswerState | undefined): boolean | null {
  if (!a) return null;
  if (a.status === 'answered_mc') return a.isCorrect;
  if (a.status === 'answered_open' && a.grade) return a.grade.score >= OPEN_ANSWER_PASS_SCORE;
  return null;
}

export type AnswerState =
  | { status: 'unanswered' }
  // Match pairs record as answered_mc with selectedIndices [] — graded like
  // any choice question (all matched with no slips = correct), so scoring,
  // tallies and quiz_responses need no special case.
  | { status: 'answered_mc'; selectedIndices: number[]; isCorrect: boolean }
  /** grade is absent when grading was unavailable (offline, error) — then it's ungraded, as before. */
  | { status: 'answered_open'; writtenAnswer: string; revealed: boolean; grade?: OpenAnswerGrade }
  | { status: 'skipped' };

export interface QuizSession {
  sessionId: string;
  questions: ParsedQuestion[];
  currentIndex: number;
  answers: AnswerState[];
  /** Time spent on each question before answering/skipping — null until answered. IRT groundwork, not yet surfaced in UI. */
  responseTimesMs: (number | null)[];
  startedAt: string;
  completedAt: string | null;
  filters: QuizFilters;
  /** True when this session was started from the Home screen's Quiz of the Day card, not the regular setup flow. */
  isQuizOfDay: boolean;
  /** UTC date string (YYYY-MM-DD) this session's Quiz of the Day set was seeded for — null when isQuizOfDay is false. */
  quizOfDayDate: string | null;
  /** Set when this session is one set of the continuous stream; absent for custom practice / missed-question rounds. */
  stream?: StreamMeta;
}

/** Where a set sits in the continuous stream — persisted with the session so a paused stream resumes as one. */
export interface StreamMeta {
  /** 1-based set number within this run of the stream. */
  setNumber: number;
  /** Correct/graded answers from earlier sets in this run, for the running tally. */
  priorCorrect: number;
  priorAnswered: number;
  /** Every question key asked so far in this run (including this set), so later sets don't repeat them. */
  askedKeys: string[];
  /** Keys in this set that are spaced-review repeats of earlier misses. */
  reviewKeys: string[];
}

export interface QuizFilters {
  topics: string[];
  positions: string[];
  locations: string[];
  item: string;
  randomizeOrder: boolean;
}

export interface QuizResults {
  totalQuestions: number;
  answeredQuestions: number;
  correctCount: number;
  incorrectCount: number;
  skippedCount: number;
  score: number;
  incorrectIndices: number[];
}

// The content engine's three model calls, each with a structured-output
// schema so responses are validated before any code reads them:
//
//   extractUnits      source text (+ the source's current units) → atomic facts
//   generateMaterial  new units → a lesson and question variants each
//   validateQuestions every question + answer re-checked against the source
//   reviseQuestions   rejected questions rewritten with the checker's reason
//
// The instructions themselves live in questionRules.ts (edit there, bump
// RULES_VERSION); company guidelines are appended to every step.
//
// Pure model logic: no database access. training-content/index.ts loads the
// source, calls these, and hands the result to apply_generation_result().
import Anthropic from 'npm:@anthropic-ai/sdk';
import { zodOutputFormat } from 'npm:@anthropic-ai/sdk/helpers/zod';
import { z } from 'npm:zod@4';
import {
  EXTRACT_RULES,
  GENERATE_RULES,
  REVISE_RULES,
  VALIDATE_RULES,
  withCompanyGuidelines,
} from './questionRules.ts';

const anthropic = new Anthropic({ apiKey: Deno.env.get('ANTHROPIC_API_KEY')! });

const MODEL = 'claude-sonnet-5-5';
// Claude Sonnet 5.5 list price, USD per million tokens (output includes thinking).
const INPUT_PRICE = 2;
const OUTPUT_PRICE = 10;

/** Units per generation call — keeps each response well inside max_tokens. */
const GENERATE_BATCH = 10;

export const TOPICS = [
  // menu
  'ingredients',
  'allergens_diet',
  'taste_description',
  'presentation_serving',
  'takeout',
  'pairing_upsell',
  'story_origin',
  // SOP
  'procedure',
  'policy',
  'safety',
  'service_standard',
  'equipment',
  'escalation',
] as const;

export const IMPORTANCE = ['critical', 'core', 'background'] as const;
export type Importance = (typeof IMPORTANCE)[number];

// Open-answer and fill-in-the-blank are not supported; the schema can't produce them.
export const GENERATED_TYPES = ['single', 'multi', 'true_false', 'order', 'scenario'] as const;
export type GeneratedType = (typeof GENERATED_TYPES)[number];

export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

export function costUsd(u: Usage): number {
  return (
    Math.round(
      ((u.inputTokens * INPUT_PRICE + u.outputTokens * OUTPUT_PRICE) / 1_000_000) * 10000,
    ) / 10000
  );
}

class GenerationError extends Error {}

async function call<T extends z.ZodType>(
  schema: T,
  system: string,
  user: string,
  effort: 'low' | 'medium',
  usage: Usage,
): Promise<z.infer<T>> {
  const response = await anthropic.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    system,
    messages: [{ role: 'user', content: user }],
    output_config: { effort, format: zodOutputFormat(schema) },
  });
  usage.inputTokens +=
    response.usage.input_tokens +
    (response.usage.cache_creation_input_tokens ?? 0) +
    (response.usage.cache_read_input_tokens ?? 0);
  usage.outputTokens += response.usage.output_tokens;

  if (response.stop_reason === 'refusal') {
    throw new GenerationError(
      `model declined (${response.stop_details?.category ?? 'no category'})`,
    );
  }
  if (response.stop_reason === 'max_tokens') throw new GenerationError('response hit max_tokens');
  if (!response.parsed_output) throw new GenerationError('response did not match the schema');
  return response.parsed_output;
}

// ── 1. Extract ───────────────────────────────────────────────────────────────

const ExtractSchema = z.object({
  keep_ids: z.array(z.string()),
  units: z.array(
    z.object({
      topic: z.enum(TOPICS),
      statement: z.string(),
      source_quote: z.string(),
      locations: z.array(z.string()),
      importance: z.enum(IMPORTANCE),
    }),
  ),
});
export type ExtractedUnit = z.infer<typeof ExtractSchema>['units'][number];

const EXISTING_UNITS_RULES = `EXISTING UNITS
You may be given units already extracted from this source, with their ids. If one still says the same thing as the source (same meaning, even if you'd word it differently), put its id in keep_ids and do NOT write it again in units. Leave out ids whose fact is gone or changed; write the changed fact as a new unit.`;

/**
 * Extracts units from one source or one section chunk of it. maxUnits caps
 * how many new units this call may write (the per-source question cap,
 * shared across chunks by length).
 */
export async function extractUnits(
  sourceText: string,
  existing: { id: string; statement: string }[],
  maxUnits: number,
  guidelines: string | null,
  usage: Usage,
): Promise<z.infer<typeof ExtractSchema>> {
  const existingText = existing.length
    ? existing.map((u) => `[${u.id}] ${u.statement}`).join('\n')
    : '(none — this source has not been processed before)';
  const result = await call(
    ExtractSchema,
    withCompanyGuidelines(`${EXTRACT_RULES}\n\n${EXISTING_UNITS_RULES}`, guidelines),
    `<source>\n${sourceText}\n</source>\n\n<existing_units>\n${existingText}\n</existing_units>\n\n` +
      `<unit_budget>Write at most ${maxUnits} new units. If the material has more, keep the ones that matter most to guests and to the shift.</unit_budget>`,
    'medium',
    usage,
  );
  return { keep_ids: result.keep_ids, units: result.units.slice(0, maxUnits) };
}

// ── 2. Generate ──────────────────────────────────────────────────────────────

const GeneratedQuestionSchema = z.object({
  type: z.enum(GENERATED_TYPES),
  difficulty: z.number().int(),
  prompt: z.string(),
  options: z.array(z.string()),
  correct: z.array(z.string()),
  steps_in_order: z.array(z.string()),
  true_false_answer: z.boolean().nullable(),
  explanation: z.string(),
});
export type GeneratedQuestion = z.infer<typeof GeneratedQuestionSchema>;

const GenerateSchema = z.object({
  items: z.array(
    z.object({
      unit_index: z.number().int(),
      lesson: z.object({ title: z.string(), body: z.string() }),
      questions: z.array(GeneratedQuestionSchema),
    }),
  ),
});

export async function generateMaterial(
  sourceText: string,
  units: ExtractedUnit[],
  guidelines: string | null,
  usage: Usage,
): Promise<z.infer<typeof GenerateSchema>['items']> {
  const system = withCompanyGuidelines(GENERATE_RULES, guidelines);
  const items: z.infer<typeof GenerateSchema>['items'] = [];
  for (let start = 0; start < units.length; start += GENERATE_BATCH) {
    const batch = units.slice(start, start + GENERATE_BATCH);
    const unitText = batch
      .map(
        (u, i) =>
          `[${start + i}] (${u.importance}, ${u.topic}${u.locations.length ? `, only at ${u.locations.join(', ')}` : ''}) ${u.statement}`,
      )
      .join('\n');
    const result = await call(
      GenerateSchema,
      system,
      `<source>\n${sourceText}\n</source>\n\n<units>\n${unitText}\n</units>`,
      'medium',
      usage,
    );
    items.push(
      ...result.items.filter(
        (it) => it.unit_index >= start && it.unit_index < start + batch.length,
      ),
    );
  }
  return items;
}

// ── Structural checks + delivery shape ───────────────────────────────────────

export interface ShapedQuestion {
  type: GeneratedType;
  difficulty: number;
  prompt: string;
  content: Record<string, unknown>;
  answer: Record<string, unknown>;
  explanation: string;
  /** Why the question can't be used as generated, if it can't. */
  structuralIssue?: string;
}

function shuffled<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

const SAYS_HOW_MANY = /\b(two|three|2|3)\b/i;
const NEGATION = /\b(not|never|no|none|nothing|nobody|cannot|without)\b|n't\b/i;

/** Share of a source's questions that may be true/false (rules: "about a quarter"). */
export const MAX_TRUE_FALSE_SHARE = 0.25;

/** Converts a generated question into what's stored, flagging malformed ones. */
export function shapeQuestion(q: GeneratedQuestion): ShapedQuestion {
  const base = {
    type: q.type,
    difficulty: Math.min(5, Math.max(1, Math.round(q.difficulty))),
    prompt: q.prompt.trim(),
    explanation: q.explanation.trim(),
  };
  const issue = (structuralIssue: string): ShapedQuestion => ({
    ...base,
    content: {},
    answer: {},
    structuralIssue,
  });
  if (!base.prompt) return issue('empty prompt');
  if (!base.explanation) return issue('missing explanation');

  const options = q.options.map((o) => o.trim()).filter(Boolean);
  switch (q.type) {
    case 'single':
    case 'scenario': {
      if (options.length < 3 || options.length > 5) return issue(`${options.length} options`);
      if (new Set(options).size !== options.length) return issue('duplicate options');
      if (q.correct.length !== 1 || !options.includes(q.correct[0]!.trim()))
        return issue('correct answer is not one of the options');
      return { ...base, content: { options }, answer: { correct: q.correct[0]!.trim() } };
    }
    case 'multi': {
      // Guardrail: 4–5 options, 2–3 correct, never all or all-but-one, and
      // the prompt says how many to pick.
      const correct = q.correct.map((c) => c.trim());
      if (options.length < 4 || options.length > 5) return issue(`${options.length} options`);
      if (new Set(options).size !== options.length) return issue('duplicate options');
      if (correct.length < 2 || correct.length > 3 || correct.length > options.length - 2)
        return issue(`${correct.length} correct of ${options.length}`);
      if (!correct.every((c) => options.includes(c)))
        return issue('a correct answer is not one of the options');
      if (!SAYS_HOW_MANY.test(base.prompt)) return issue("doesn't say how many to choose");
      return { ...base, content: { options }, answer: { correct } };
    }
    case 'true_false':
      // Guardrail: one positive claim — negated statements read as trick questions.
      if (q.true_false_answer === null) return issue('no true/false answer');
      if (NEGATION.test(base.prompt)) return issue('negated true/false statement');
      return { ...base, content: {}, answer: { value: q.true_false_answer } };
    case 'order': {
      const steps = q.steps_in_order.map((s) => s.trim()).filter(Boolean);
      if (steps.length < 3 || steps.length > 7) return issue(`${steps.length} steps`);
      if (new Set(steps).size !== steps.length) return issue('duplicate steps');
      // Never store the steps already in the right order.
      let display = shuffled(steps);
      while (display.every((s, i) => s === steps[i])) display = shuffled(steps);
      return { ...base, content: { steps: display }, answer: { order: steps } };
    }
  }
}

// ── 3. Validate ──────────────────────────────────────────────────────────────

const ValidateSchema = z.object({
  verdicts: z.array(z.object({ index: z.number().int(), ok: z.boolean(), issue: z.string() })),
});

function describeAnswer(q: ShapedQuestion): string {
  const a = q.answer as Record<string, unknown>;
  switch (q.type) {
    case 'single':
    case 'scenario':
      return `options: ${JSON.stringify((q.content as { options: string[] }).options)}\nmarked correct: ${a.correct}`;
    case 'multi':
      return `options: ${JSON.stringify((q.content as { options: string[] }).options)}\nmarked correct: ${JSON.stringify(a.correct)}`;
    case 'true_false':
      return `marked answer: ${a.value ? 'true' : 'false'}`;
    case 'order':
      return `correct order: ${JSON.stringify(a.order)}`;
  }
}

export interface ValidationInput {
  q: ShapedQuestion;
  locations: string[];
  fact: number;
}

/**
 * Returns a verdict per input index; questions the model skipped count as
 * failed. `approved` questions are shown only so new ones can be checked for
 * duplicates against them.
 */
export async function validateQuestions(
  sourceText: string,
  questions: ValidationInput[],
  guidelines: string | null,
  usage: Usage,
  approved: ValidationInput[] = [],
): Promise<{ ok: boolean; issue: string }[]> {
  if (questions.length === 0) return [];
  const approvedListing = approved.length
    ? `<approved>\n${approved.map(({ q, fact }) => `[fact ${fact + 1}] ${q.prompt}`).join('\n')}\n</approved>\n\n`
    : '';
  const listing = questions
    .map(({ q, locations, fact }, i) => {
      const scope = locations.length ? `shown only at: ${locations.join(', ')}\n` : '';
      // Same fact = intentional variants; the validator must not call them duplicates.
      return `<question index="${i}" type="${q.type}" fact="${fact + 1}">\n${scope}${q.prompt}\n${describeAnswer(q)}\nexplanation: ${q.explanation}\n</question>`;
    })
    .join('\n\n');
  const result = await call(
    ValidateSchema,
    withCompanyGuidelines(VALIDATE_RULES, guidelines),
    `<source>\n${sourceText}\n</source>\n\n${approvedListing}${listing}`,
    'low',
    usage,
  );
  const byIndex = new Map(result.verdicts.map((v) => [v.index, v]));
  return questions.map((_, i) => {
    const v = byIndex.get(i);
    return v ? { ok: v.ok, issue: v.issue } : { ok: false, issue: 'not reviewed by the validator' };
  });
}

// ── 4. Revise ────────────────────────────────────────────────────────────────

const ReviseSchema = z.object({
  revisions: z.array(z.object({ index: z.number().int(), question: GeneratedQuestionSchema })),
});

export interface RevisionRequest {
  unit: ExtractedUnit;
  q: ShapedQuestion;
  /** Why it failed, oldest first; the last one is the current reason. */
  issues: string[];
}

/** Rewrites rejected questions using the checker's reasons; null where the model skipped one. */
export async function reviseQuestions(
  sourceText: string,
  requests: RevisionRequest[],
  allowTrueFalse: boolean,
  guidelines: string | null,
  usage: Usage,
): Promise<(GeneratedQuestion | null)[]> {
  const system = withCompanyGuidelines(`${GENERATE_RULES}\n\n${REVISE_RULES}`, guidelines);
  const out: (GeneratedQuestion | null)[] = requests.map(() => null);
  for (let start = 0; start < requests.length; start += GENERATE_BATCH * 2) {
    const batch = requests.slice(start, start + GENERATE_BATCH * 2);
    const listing = batch
      .map(({ unit, q, issues }, i) => {
        const scope = unit.locations.length ? ` (only at ${unit.locations.join(', ')})` : '';
        const earlier = issues.slice(0, -1);
        return [
          `<rejected index="${start + i}">`,
          `fact${scope}: ${unit.statement}`,
          `question (${q.type}): ${q.prompt}`,
          describeAnswer(q),
          `explanation: ${q.explanation}`,
          `failed because: ${issues[issues.length - 1]}`,
          ...(earlier.length ? [`earlier attempts failed because: ${earlier.join(' | ')}`] : []),
          ...(allowTrueFalse ? [] : ['true/false is not allowed for this replacement']),
          `</rejected>`,
        ].join('\n');
      })
      .join('\n\n');
    const result = await call(
      ReviseSchema,
      system,
      `<source>\n${sourceText}\n</source>\n\n${listing}`,
      'medium',
      usage,
    );
    for (const r of result.revisions) {
      if (r.index >= start && r.index < start + batch.length) out[r.index] = r.question;
    }
  }
  return out;
}

export { GenerationError };

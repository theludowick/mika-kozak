// Shared quiz-question generation used by generate-quiz-questions/index.ts.
// Pure Claude-calling + validation logic — no DB access here (the caller
// injects a getSopContent callback for the get_sop_content tool, mirroring
// the ImageResolver dependency-injection pattern in blocksToText.ts).
import Anthropic from "npm:@anthropic-ai/sdk";
import { z } from "npm:zod@4";

const anthropic = new Anthropic({ apiKey: Deno.env.get("ANTHROPIC_API_KEY")! });

// Stronger model than captionImage.ts's Haiku — this is an infrequent
// admin-triggered action, not a hot path, and distractor/question quality
// benefits from it.
const MODEL = "claude-sonnet-4-5";

export type GenerationFormat = "CS" | "CM" | "CI" | "OA" | "SM";

/**
 * "Spot the mistake" questions are stored as ordinary single-choice rows
 * (the question tables' format CHECK only allows CS/CM/CI/OA, and
 * sop_questions has no format column at all) with this prefix on the
 * question text. The client (src/services/quizService.ts) recognises it and
 * renders the passage as a quote to read. Keep the two copies in sync.
 */
export const SPOT_THE_MISTAKE_PREFIX = "Spot the mistake: ";

export const GeneratedQuestionSchema = z.object({
  question: z.string().min(1),
  format: z.enum(["CS", "CM", "CI", "OA", "SM"]),
  correctAnswer: z.string().min(1),
  wrongOptions: z.array(z.string()).default([]),
  // The exact passage (quoted verbatim from the given source text) this
  // question is based on — stored per-question so the Review Queue can
  // later do a precise "is my anchor still there?" staleness re-check
  // instead of treating any whole-document edit as invalidating everything.
  sourceSnippet: z.string().min(1),
});
export type GeneratedQuestion = z.infer<typeof GeneratedQuestionSchema>;

const GenerationResponseSchema = z.object({
  questions: z.array(GeneratedQuestionSchema),
});

const SYSTEM_PROMPT = `You write quiz questions for restaurant staff training, testing comprehension of the exact source material given to you.

RULES
- Only ask about facts explicitly present in the given source text. Never invent details, numbers, or claims not stated there.
- Prefer "CS" (single-select multiple choice) for concrete, auto-gradable facts. Use "CM" (multi-select) only when multiple distinct facts naturally group into one question. Use "OA" (open-answer) only when a fact genuinely resists multiple-choice framing.
- "CI" means "choose the incorrect": the question asks which statement is FALSE (e.g. "Which of these is NOT true about…?"). correctAnswer is the one false statement; wrongOptions are 3 statements that ARE true according to the source. Use CI sparingly — at most one per set.
- "SM" means "spot the mistake": the question field is a short passage (1–3 sentences) that restates facts from the source in plain language, with exactly ONE detail changed so it's wrong (a swapped ingredient, a wrong number, a wrong step). correctAnswer is the wrong phrase, copied exactly as it appears in the passage (2–6 words). wrongOptions are 3 other phrases, also copied exactly from the passage, that are accurate. Every option must be a verbatim substring of the passage. Don't start the passage with "Spot the mistake" — that's added for you. Include at most one SM per set, and only when the source has enough concrete detail to alter one believably.
- For CS/CI/CM: write 3 plausible wrong options (wrongOptions) that are clearly wrong to someone who read the material, not trick questions or near-duplicates of the correct answer.
- For OA: correctAnswer is the model answer a grader would compare against; wrongOptions must be an empty array.
- sourceSnippet must be an exact, verbatim quote (a sentence or short passage, not the whole document) copied from the source text that directly supports the question's answer — this is used later to detect when the source has changed enough to invalidate the question, so it must be a real substring of what you were given, not a paraphrase.
- If you encounter an abbreviation, internal term, or reference you're not confident about, use the get_sop_content tool to check related SOPs before finalizing a question about it — never guess at what an abbreviation means. Once you've figured out what it means (from the SOP catalog, a lookup, or it's stated directly in the source text), call propose_glossary_term so it's captured for next time — but only for genuine internal jargon/abbreviations, not everyday words.
- Never ask about information outside the exact scope you were given (for menu items scoped to specific locations, never ask about details from other locations' variants).

Respond by calling the submit_questions tool exactly once with your finished set.`;

export interface GenerateQuestionsParams {
  /** The resolved source text to generate questions from (SOP content or a menu item's resolved fields). */
  sourceText: string;
  /** Short description of what sourceText is, for the model's framing (e.g. "SOP: Allergy Protocol" or "Menu item: Beef Borsch (locations: GT, NW)"). */
  sourceLabel: string;
  /** Auto-maintained glossary of terms/abbreviations already known, given as background context. */
  glossaryContext: string;
  /** Compact catalog of other SOP titles (+ headers), so the model knows what it can look up via the tool. */
  sopCatalogContext: string;
  /** Fetches a SOP's full text by its exact title — backs the get_sop_content tool. */
  getSopContent: (title: string) => Promise<string>;
  /** Records a newly-resolved glossary term as a draft entry — backs the propose_glossary_term tool. */
  proposeGlossaryTerm: (term: string, definition: string) => Promise<void>;
  /** How many questions to aim for. */
  targetCount?: number;
  /**
   * Formats the destination table can store. sop_questions has no format
   * column (every row with options is read back as single-choice), so SOP
   * generation must not produce CM — its "a; b" correct answer would become
   * one glued-together option.
   */
  allowedFormats?: GenerationFormat[];
}

/** Spot-the-mistake output → a storable single-choice row; null if the model broke the verbatim-phrase rule. */
export function toStorableQuestion(q: GeneratedQuestion): GeneratedQuestion | null {
  if (q.format !== "SM") return q;
  const passage = q.question.replace(/^spot the mistake:\s*/i, "").trim();
  const phrases = [q.correctAnswer, ...q.wrongOptions];
  if (q.wrongOptions.length !== 3 || !phrases.every((p) => p && passage.includes(p))) return null;
  return { ...q, format: "CS", question: `${SPOT_THE_MISTAKE_PREFIX}${passage}` };
}

const MAX_TOOL_ITERATIONS = 5;

export async function generateQuestions(params: GenerateQuestionsParams): Promise<GeneratedQuestion[]> {
  const {
    sourceText,
    sourceLabel,
    glossaryContext,
    sopCatalogContext,
    getSopContent,
    proposeGlossaryTerm,
    targetCount = 6,
    allowedFormats = ["CS", "CM", "CI", "OA", "SM"],
  } = params;

  const userMessage = [
    `Source: ${sourceLabel}`,
    ``,
    `--- SOURCE TEXT ---`,
    sourceText,
    `--- END SOURCE TEXT ---`,
    ``,
    glossaryContext ? `Known glossary/abbreviations:\n${glossaryContext}` : ``,
    sopCatalogContext ? `Other available SOPs (title: headers) you can look up with get_sop_content if you hit an unfamiliar term:\n${sopCatalogContext}` : ``,
    ``,
    `Generate about ${targetCount} questions from the source text above.`,
    `Allowed formats for this source: ${allowedFormats.join(", ")}.`,
  ].filter(Boolean).join("\n");

  let messages: Anthropic.MessageParam[] = [{ role: "user", content: userMessage }];

  const tools: Anthropic.Tool[] = [
    {
      name: "get_sop_content",
      description: "Fetch the full text of one SOP by its exact title, to resolve an unfamiliar abbreviation or reference before finalizing a question.",
      input_schema: {
        type: "object",
        properties: { title: { type: "string", description: "The exact SOP title from the catalog." } },
        required: ["title"],
      },
    },
    {
      name: "propose_glossary_term",
      description: "Record a newly-resolved internal term or abbreviation and its definition, so future generation/chat requests already know it.",
      input_schema: {
        type: "object",
        properties: {
          term: { type: "string", description: "The term or abbreviation, as it appears in source text (e.g. \"BB\")." },
          definition: { type: "string", description: "A short, factual definition." },
        },
        required: ["term", "definition"],
      },
    },
    {
      name: "submit_questions",
      description: "Submit the finished set of quiz questions. Call this exactly once when done.",
      input_schema: {
        type: "object",
        properties: {
          questions: {
            type: "array",
            items: {
              type: "object",
              properties: {
                question: { type: "string" },
                format: { type: "string", enum: allowedFormats },
                correctAnswer: { type: "string" },
                wrongOptions: { type: "array", items: { type: "string" } },
                sourceSnippet: { type: "string" },
              },
              required: ["question", "format", "correctAnswer", "wrongOptions", "sourceSnippet"],
            },
          },
        },
        required: ["questions"],
      },
    },
  ];

  for (let i = 0; i < MAX_TOOL_ITERATIONS; i++) {
    const response = await anthropic.messages.create({
      model: MODEL,
      max_tokens: 4096,
      system: SYSTEM_PROMPT,
      tools,
      messages,
    });

    const submitBlock = response.content.find(
      (b): b is Anthropic.ToolUseBlock => b.type === "tool_use" && b.name === "submit_questions",
    );
    if (submitBlock) {
      const parsed = GenerationResponseSchema.safeParse(submitBlock.input);
      if (!parsed.success) throw new Error(`Model returned invalid question data: ${parsed.error.message}`);
      // Defensive: reject any snippet that isn't actually a substring of the
      // given source text — the model is instructed to quote verbatim, but
      // don't trust it blindly since staleness detection depends on this.
      return parsed.data.questions
        .filter((q) => sourceText.includes(q.sourceSnippet) && allowedFormats.includes(q.format))
        .map(toStorableQuestion)
        .filter((q): q is GeneratedQuestion => q !== null);
    }

    if (response.stop_reason !== "tool_use") {
      throw new Error("Model finished without submitting questions");
    }

    messages = [...messages, { role: "assistant", content: response.content }];
    const toolResults: Anthropic.ToolResultBlockParam[] = [];
    for (const block of response.content) {
      if (block.type === "tool_use" && block.name === "get_sop_content") {
        const title = (block.input as { title?: string }).title ?? "";
        const content = await getSopContent(title);
        toolResults.push({ type: "tool_result", tool_use_id: block.id, content });
      }
      if (block.type === "tool_use" && block.name === "propose_glossary_term") {
        const { term, definition } = block.input as { term?: string; definition?: string };
        if (term && definition) await proposeGlossaryTerm(term, definition);
        toolResults.push({ type: "tool_result", tool_use_id: block.id, content: "Noted." });
      }
    }
    messages = [...messages, { role: "user", content: toolResults }];
  }

  throw new Error("Generation did not complete within the tool-call iteration limit");
}

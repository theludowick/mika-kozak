// What staff are shown, and how — shared by the current Quiz player and the
// Phase 3 Train player.
//
// 1. Retired types. Open-answer and typed fill-in-the-blank questions are no
//    longer delivered, including ones generated before the rules dropped
//    them (the engine no longer writes them; old rows may still exist).
//
// 2. Delayed reveal. For about a third of the questions that can stand on
//    their own, the player first shows only the question and a "Show answer
//    options" button, so the employee recalls the answer before seeing
//    choices. One tap reveals them — no waiting, typing or extra grading.
//    It is presentation only: the answer submitted, scoring, XP, mastery and
//    review scheduling are identical whether or not the options were hidden.

/** Target share of eligible questions shown with options hidden at first. */
export const DELAYED_REVEAL_ELIGIBLE_FRACTION = 1 / 3;

/** New-bank question types that are never delivered to staff. */
const RETIRED_TYPES = new Set(['open', 'fill_blank']);

/** Old-bank (Quiz tab) formats that are never delivered to staff. */
const RETIRED_LEGACY_FORMATS = new Set(['OA']);

export function isDeliverableType(type: string): boolean {
  return !RETIRED_TYPES.has(type);
}

export function isDeliverableLegacyFormat(format: string): boolean {
  return !RETIRED_LEGACY_FORMATS.has(format);
}

// Wording that only makes sense with the choices in view ("Which of these…",
// "the following", any mention of an option or choice). When in doubt, the
// options are shown.
const NEEDS_OPTIONS =
  /\b(which of (these|the following|those)|the following|(listed|shown) below|any of these|options?|choices?)\b/i;

/**
 * Whether a question may start with its options hidden: single-answer and
 * scenario questions whose prompt stands on its own. Multi-select,
 * true/false, ordering, photo, "choose the incorrect" and spot-the-mistake
 * questions always show their options.
 */
export function isDelayedRevealEligible(
  kind: 'single' | 'scenario' | 'other',
  prompt: string,
): boolean {
  if (kind === 'other') return false;
  const text = prompt.trim();
  return text.length > 0 && !NEEDS_OPTIONS.test(text);
}

// FNV-1a: small, stable, good enough to spread keys evenly over [0, 1).
function unitHash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) / 0x100000000;
}

/**
 * Picks ~DELAYED_REVEAL_ELIGIBLE_FRACTION of eligible questions to hide
 * options for. Deterministic in (questionKey, sessionSeed): the choice holds
 * across re-renders and resumes within a session, and changes between
 * sessions so the same question isn't always hidden.
 */
export function shouldDelayReveal(
  questionKey: string,
  sessionSeed: string,
  fraction: number = DELAYED_REVEAL_ELIGIBLE_FRACTION,
): boolean {
  return unitHash(`${sessionSeed}:${questionKey}`) < fraction;
}

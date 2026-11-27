import {
  DELAYED_REVEAL_ELIGIBLE_FRACTION,
  isDelayedRevealEligible,
  isDeliverableLegacyFormat,
  isDeliverableType,
  shouldDelayReveal,
} from '../src/features/training/deliveryPolicy';

describe('deliverable types', () => {
  it('drops open-answer and fill-in-the-blank', () => {
    expect(isDeliverableType('open')).toBe(false);
    expect(isDeliverableType('fill_blank')).toBe(false);
    for (const t of ['single', 'multi', 'true_false', 'order', 'scenario', 'image_single']) {
      expect(isDeliverableType(t)).toBe(true);
    }
  });

  it('drops legacy open-answer (OA)', () => {
    expect(isDeliverableLegacyFormat('OA')).toBe(false);
    for (const f of ['CS', 'CM', 'CI', 'MP']) expect(isDeliverableLegacyFormat(f)).toBe(true);
  });
});

describe('isDelayedRevealEligible', () => {
  it('allows single and scenario questions that stand on their own', () => {
    expect(isDelayedRevealEligible('single', 'How strong is the Ukrainian Dark Beer?')).toBe(true);
    expect(
      isDelayedRevealEligible(
        'scenario',
        'A guest asks why our dark beer is special. What do you tell them?',
      ),
    ).toBe(true);
  });

  it('never applies to other types', () => {
    expect(isDelayedRevealEligible('other', 'Put the steps in order.')).toBe(false);
  });

  it('keeps options visible when the wording refers to them', () => {
    expect(isDelayedRevealEligible('single', 'Which of these is served with the Borsch?')).toBe(
      false,
    );
    expect(isDelayedRevealEligible('single', 'Which of the following is true?')).toBe(false);
    expect(isDelayedRevealEligible('scenario', 'Pick the best option for the guest.')).toBe(false);
    expect(isDelayedRevealEligible('single', '')).toBe(false);
  });
});

describe('shouldDelayReveal', () => {
  it('is stable for the same question and session', () => {
    const a = shouldDelayReveal('menu_item:abc', 'session-1');
    for (let i = 0; i < 5; i++) expect(shouldDelayReveal('menu_item:abc', 'session-1')).toBe(a);
  });

  it('hides about a third of questions', () => {
    let hidden = 0;
    const n = 6000;
    for (let i = 0; i < n; i++) if (shouldDelayReveal(`q:${i}`, 'seed')) hidden++;
    expect(hidden / n).toBeGreaterThan(DELAYED_REVEAL_ELIGIBLE_FRACTION - 0.03);
    expect(hidden / n).toBeLessThan(DELAYED_REVEAL_ELIGIBLE_FRACTION + 0.03);
  });

  it('varies between sessions', () => {
    let differs = 0;
    for (let i = 0; i < 300; i++) {
      if (shouldDelayReveal(`q:${i}`, 'monday') !== shouldDelayReveal(`q:${i}`, 'tuesday'))
        differs++;
    }
    expect(differs).toBeGreaterThan(50);
  });
});

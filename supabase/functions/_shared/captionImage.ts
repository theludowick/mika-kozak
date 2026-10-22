// Shared image captioning used by the chat function (on-demand, SOP images
// only) and the caption-image function (eager, fired after any upload).
// Both cache results in the `image_captions` table — this module only does
// the vision call.
import Anthropic from 'npm:@anthropic-ai/sdk';

const anthropic = new Anthropic({ apiKey: Deno.env.get('ANTHROPIC_API_KEY')! });

export interface CaptionContext {
  sopTitle?: string;
  heading?: string;
}

export async function captionImage(url: string, context?: CaptionContext): Promise<string> {
  const contextLine = context?.sopTitle
    ? `This image is from the SOP "${context.sopTitle}"${context.heading ? `, in the section "${context.heading}"` : ''}. Describe what's relevant to that specific procedure — the same photo could mean something different in a different SOP, so don't write a generic description that ignores which procedure it illustrates.`
    : '';
  const response = await anthropic.messages.create({
    model: 'claude-haiku-4-5',
    max_tokens: 256,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'url', url } },
          {
            type: 'text',
            text: [
              "Describe this image in 1-3 short factual sentences for a restaurant staff training document. Focus on concrete, useful detail (what's shown, key steps/positions/quantities visible, any labels or text). No preamble, no opinions.",
              contextLine,
            ]
              .filter(Boolean)
              .join(' '),
          },
        ],
      },
    ],
  });
  const textBlock = response.content.find((b) => b.type === 'text');
  const caption = textBlock && 'text' in textBlock ? textBlock.text.trim() : '';
  return caption || '(no description available)';
}

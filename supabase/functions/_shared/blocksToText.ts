// BlockNote → plain text, shared by the chat function (grounding SOP content
// for the model) and the quiz-generation function (converting SOP content
// into text to generate questions from). Kept as a pure text transform —
// image handling is injected via a callback so callers decide how/whether
// to resolve captions.

export interface BnInlineNode {
  type: string;
  text?: string;
  content?: BnInlineNode[];
}
export interface BnBlock {
  type: string;
  props?: Record<string, unknown>;
  content?: BnInlineNode[] | { rows?: { cells?: BnInlineNode[][] }[] } | unknown;
  children?: BnBlock[];
}

export function inlineToText(nodes: BnInlineNode[] | undefined): string {
  if (!nodes) return '';
  return nodes.map((n) => n.text ?? inlineToText(n.content)).join('');
}

export interface ImageContext {
  sopTitle?: string;
  heading?: string;
}
export type ImageResolver = (url: string, context: ImageContext) => Promise<string>;

// Walks in document order tracking the most recent heading seen, so each
// image can be resolved with "which section of the SOP is this in" context
// instead of just the bare URL — the same photo can mean different things
// under different headings.
function collectImageEntries(
  blocks: BnBlock[] | undefined,
  headingRef: { current: string | undefined },
  entries: { url: string; heading: string | undefined }[],
): void {
  if (!blocks) return;
  for (const block of blocks) {
    if (block.type === 'heading' && Array.isArray(block.content)) {
      const text = inlineToText(block.content as BnInlineNode[]).trim();
      if (text) headingRef.current = text;
    }
    if (block.type === 'image') {
      const url = block.props?.url as string | undefined;
      if (url) entries.push({ url, heading: headingRef.current });
    }
    if (block.children?.length) collectImageEntries(block.children, headingRef, entries);
  }
}

function buildText(blocks: BnBlock[] | undefined, captions: Map<string, string>): string {
  if (!blocks) return '';
  const lines: string[] = [];
  for (const block of blocks) {
    if (block.type === 'image') {
      const url = block.props?.url as string | undefined;
      if (url) lines.push(`[Image: ${captions.get(url) ?? ''}]`);
      continue;
    }
    if (block.type === 'video') {
      // Manual entry only — Claude can't process video directly, so this is
      // whatever description an admin wrote (see VideoCaptionModal).
      const caption = block.props?.caption as string | undefined;
      if (caption?.trim()) lines.push(`[Video: ${caption.trim()}]`);
      continue;
    }
    if (Array.isArray(block.content)) {
      const text = inlineToText(block.content as BnInlineNode[]);
      if (text.trim()) lines.push(text.trim());
    }
    if (block.children?.length) {
      const childText = buildText(block.children, captions);
      if (childText.trim()) lines.push(childText.trim());
    }
  }
  return lines.join('\n');
}

// Resolves every image caption in the tree concurrently (one Promise.all)
// instead of one at a time in document order — a SOP with many uncached
// images no longer pays for each vision-model call sequentially. Each image
// is resolved with the SOP title + its nearest preceding heading so captions
// (and fresh vision calls on cache miss) reflect which procedure it's in.
export async function blocksToText(
  blocks: BnBlock[] | undefined,
  resolveImage: ImageResolver,
  sopTitle?: string,
): Promise<string> {
  if (!blocks) return '';
  const headingRef = { current: undefined as string | undefined };
  const entries: { url: string; heading: string | undefined }[] = [];
  collectImageEntries(blocks, headingRef, entries);
  const captions = new Map<string, string>();
  if (entries.length > 0) {
    // First-seen heading wins if the same image URL repeats under multiple
    // headings (rare, but resolveImage is keyed by URL so only one caption
    // can be cached per image).
    const byUrl = new Map<string, string | undefined>();
    for (const e of entries) if (!byUrl.has(e.url)) byUrl.set(e.url, e.heading);
    const urlList = [...byUrl.keys()];
    const results = await Promise.all(
      urlList.map((url) => resolveImage(url, { sopTitle, heading: byUrl.get(url) })),
    );
    urlList.forEach((url, i) => captions.set(url, results[i]));
  }
  return buildText(blocks, captions);
}

// Section headings (H1/H2-style BlockNote heading blocks), extracted for
// the SOP catalog/generation-context header-caching improvement — much
// cheaper signal than full content for "which document has what I need."
export function extractHeaders(blocks: BnBlock[] | undefined): string[] {
  if (!blocks) return [];
  const headers: string[] = [];
  for (const block of blocks) {
    if (block.type === 'heading' && Array.isArray(block.content)) {
      const text = inlineToText(block.content as BnInlineNode[]).trim();
      if (text) headers.push(text);
    }
    if (block.children?.length) headers.push(...extractHeaders(block.children));
  }
  return headers;
}

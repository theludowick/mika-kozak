import type { BnBlock, BnInlineNode } from '../types/sop';

function inlineToText(nodes: BnInlineNode[]): string {
  return nodes.map((n) => (n.type === 'text' ? n.text : inlineToText(n.content))).join('');
}

// Plain-text mirror of a block tree, for search/preview contexts that can't
// render rich content — mirrors sopService.ts's extractBodyText and
// supabase/functions/_shared/blocksToText.ts's blocksToText (server-side,
// image-caption-aware). Skips images: no caption available synchronously.
export function blocksToPlainText(blocks: BnBlock[]): string {
  const lines: string[] = [];
  for (const block of blocks) {
    if (Array.isArray(block.content)) {
      const text = inlineToText(block.content as BnInlineNode[]).trim();
      if (text) lines.push(text);
    }
    if (block.children?.length) {
      const childText = blocksToPlainText(block.children);
      if (childText) lines.push(childText);
    }
  }
  return lines.join('\n');
}

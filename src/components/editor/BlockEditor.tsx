import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TextInput,
  Pressable,
  ActivityIndicator,
  Image,
  Modal,
  Linking,
  Platform,
  GestureResponderEvent,
  useWindowDimensions,
  PanResponder,
} from 'react-native';
import { Touchable } from '../ui/Touchable';
import { EmojiKeyboard } from 'rn-emoji-keyboard';
import type { EmojiType } from 'rn-emoji-keyboard';
import type { BnBlock, BnInlineNode, BnInlineStyle, BnTableContent } from '../../types/sop';
import { C, FONT } from '../../constants/theme';
import { ImageCaptionModal } from '../../features/sop/ImageCaptionModal';
import { VideoCaptionModal } from '../../features/sop/VideoCaptionModal';

// This module holds the reusable, block-content-driven parts of the Notion-style
// rich-text block editor: types, pure helpers, and the InlineBlock/FormatToolbar/
// ReadOnlyBlock React components. It was extracted from SopViewerScreen.tsx so a
// second host (a lighter-weight editor for menu-item text fields) can reuse the
// exact same editing primitives instead of a reimplementation. Anything that
// reaches into SOP-only state (version/save/history, edit-lock, quiz panel,
// SOP categories/assignments) stays in SopViewerScreen.tsx and is wired in via
// props/callbacks, same as before the move.

// ── Types ─────────────────────────────────────────────────────────────────────

export interface BlockCommand {
  type: string;
  props?: Record<string, unknown>;
  label: string;
  icon: string;
  keywords: string[];
}

export type StyleAction =
  | { key: 'bold' | 'italic' | 'underline' | 'strikethrough' | 'code' }
  | { key: 'textColor'; value: string }
  | { key: 'backgroundColor'; value: string };

// ── Block command definitions ─────────────────────────────────────────────────

export const BLOCK_COMMANDS: BlockCommand[] = [
  { type: 'paragraph', label: 'Text', icon: '¶', keywords: ['text', 'paragraph', 'p'] },
  {
    type: 'heading',
    props: { level: 1 },
    label: 'Heading 1',
    icon: 'H1',
    keywords: ['h1', 'heading', 'title'],
  },
  {
    type: 'heading',
    props: { level: 2 },
    label: 'Heading 2',
    icon: 'H2',
    keywords: ['h2', 'heading'],
  },
  {
    type: 'heading',
    props: { level: 3 },
    label: 'Heading 3',
    icon: 'H3',
    keywords: ['h3', 'heading', 'sub'],
  },
  { type: 'bulletListItem', label: 'Bullet list', icon: '•', keywords: ['bullet', 'list', 'ul'] },
  {
    type: 'numberedListItem',
    label: 'Numbered list',
    icon: '1.',
    keywords: ['numbered', 'list', 'ol', 'number'],
  },
  {
    type: 'checkListItem',
    label: 'To-do',
    icon: '☐',
    keywords: ['todo', 'check', 'task', 'checkbox'],
  },
  { type: 'callout', label: 'Callout', icon: '💡', keywords: ['callout', 'info', 'note', 'tip'] },
  { type: 'quote', label: 'Quote', icon: '"', keywords: ['quote', 'blockquote'] },
  {
    type: 'divider',
    label: 'Divider',
    icon: '──',
    keywords: ['divider', 'separator', 'line', 'hr'],
  },
  { type: 'image', label: 'Image', icon: '🖼', keywords: ['image', 'photo', 'picture', 'upload'] },
  {
    type: 'video',
    label: 'Video',
    icon: '▶',
    keywords: ['video', 'mp4', 'movie', 'film', 'media'],
  },
  { type: 'sop-link', label: 'Link to SOP', icon: '↗', keywords: ['link', 'sop', 'page', 'refer'] },
];

export function filterCommands(searchTerm: string): BlockCommand[] {
  if (!searchTerm) return BLOCK_COMMANDS;
  const q = searchTerm.toLowerCase();
  return BLOCK_COMMANDS.filter(
    (c) => c.label.toLowerCase().includes(q) || c.keywords.some((k) => k.includes(q)),
  );
}

// ── Web video renderer ────────────────────────────────────────────────────────

function renderWebVideo(url: string): React.ReactNode {
  if (Platform.OS !== 'web') return null;
  return (
    React.createElement as unknown as (
      tag: string,
      props: Record<string, unknown>,
    ) => React.ReactNode
  )('video', {
    src: url,
    controls: true,
    style: {
      width: '100%',
      maxHeight: 280,
      borderRadius: 10,
      background: '#000',
      display: 'block',
    },
  });
}

// ── Prevent TextInput blur when tapping toolbar buttons (web only) ────────────

export function stopBlur(e: GestureResponderEvent): void {
  if (Platform.OS === 'web') {
    (e.nativeEvent as unknown as { preventDefault?: () => void }).preventDefault?.();
  }
}

// ── Get caret character offset at a click point (web only) ───────────────────
// Uses Range.toString() from the text container start to the click position.
// container must be the exact DOM element the onMouseDown fired on (e.currentTarget).

// Safari-safe caret offset calculation. Uses getElementById to find the block's
// text container by its nativeID (set per-block on the unfocused View), then
// measures the character offset from container start to the clicked position.
//
// Safari's caretRangeFromPoint SKIPS text with user-select:none (it snaps to
// the nearest selectable text anywhere on the page — e.g. the title input),
// and RNW's Pressable-based Touchable sets user-select:none which inherits into our
// text. So we temporarily force user-select:text on the container for the
// probe; style changes apply synchronously to hit-testing, so this is
// invisible to the user. Chrome ignores user-select here, hence it worked.
function getCaretOffset(x: number, y: number, container: HTMLElement): number {
  const style = container.style;
  const prevWebkit = style.getPropertyValue('-webkit-user-select');
  const prevPlain = style.getPropertyValue('user-select');
  style.setProperty('-webkit-user-select', 'text', 'important');
  style.setProperty('user-select', 'text', 'important');
  try {
    return probeCaretOffset(x, y, container);
  } finally {
    if (prevWebkit) style.setProperty('-webkit-user-select', prevWebkit);
    else style.removeProperty('-webkit-user-select');
    if (prevPlain) style.setProperty('user-select', prevPlain);
    else style.removeProperty('user-select');
  }
}

function probeCaretOffset(x: number, y: number, container: HTMLElement): number {
  const doc = document as unknown as Record<string, unknown>;
  let clickNode: Node | null = null;
  let clickOffset = 0;
  if (typeof doc.caretRangeFromPoint === 'function') {
    const r = (doc.caretRangeFromPoint as (x: number, y: number) => Range | null)(x, y);
    if (r) {
      clickNode = r.startContainer as unknown as Node;
      clickOffset = r.startOffset;
    }
  } else if (typeof doc.caretPositionFromPoint === 'function') {
    const cp = (
      doc.caretPositionFromPoint as (
        x: number,
        y: number,
      ) => { offsetNode: Node; offset: number } | null
    )(x, y);
    if (cp) {
      clickNode = cp.offsetNode;
      clickOffset = cp.offset;
    }
  }
  if (!clickNode) return 0;
  // Guard: caretRangeFromPoint in Safari can return a node from a different
  // element entirely (e.g. the save-status bar). Skip it if not in our block.
  if (!container.contains(clickNode)) return 0;
  try {
    const measureRange = document.createRange();
    measureRange.selectNodeContents(container);
    measureRange.setEnd(clickNode, clickOffset);
    return measureRange.toString().length;
  } catch {
    return 0;
  }
}

// ── Markdown helpers for bold (*text*) and italic (_text_) ───────────────────

export function nodesToMarkdown(nodes: BnInlineNode[]): string {
  return nodes
    .map((n) => {
      if (n.type === 'link') return n.content.map((t) => t.text).join('');
      let t = n.text;
      if (n.styles.italic) t = `_${t}_`;
      if (n.styles.bold) t = `*${t}*`;
      return t;
    })
    .join('');
}

function parseMdInner(text: string, base: BnInlineStyle): BnInlineNode[] {
  const out: BnInlineNode[] = [];
  let j = 0;
  let cur = '';
  while (j < text.length) {
    const ch = text[j]!;
    if (ch === '*') {
      const end = text.indexOf('*', j + 1);
      if (end === -1) {
        cur += ch;
        j++;
        continue;
      }
      if (cur) out.push({ type: 'text', text: cur, styles: { ...base } });
      cur = '';
      out.push(...parseMdInner(text.slice(j + 1, end), { ...base, bold: true }));
      j = end + 1;
    } else if (ch === '_') {
      const end = text.indexOf('_', j + 1);
      if (end === -1) {
        cur += ch;
        j++;
        continue;
      }
      if (cur) out.push({ type: 'text', text: cur, styles: { ...base } });
      cur = '';
      out.push(...parseMdInner(text.slice(j + 1, end), { ...base, italic: true }));
      j = end + 1;
    } else {
      cur += ch;
      j++;
    }
  }
  if (cur) out.push({ type: 'text', text: cur, styles: { ...base } });
  return out;
}

export function parseMdNodes(mdText: string): BnInlineNode[] {
  const parsed = parseMdInner(mdText, {});
  return parsed.length ? parsed : [{ type: 'text', text: '', styles: {} }];
}

// ── Web WYSIWYG editing helpers ──────────────────────────────────────────────
// On web the focused block is a contentEditable div managed imperatively:
// React renders it empty and never touches its children, so the caret is never
// disturbed by re-renders. Content is written via buildEditableDom (on focus
// and on external changes like undo) and read back as plain text; styles are
// preserved through the char-level diff in updateContentFromText.

export function nodesPlainText(nodes: BnInlineNode[]): string {
  return nodes
    .map((n) => (n.type === 'text' ? n.text : n.content.map((t) => t.text).join('')))
    .join('');
}

function styledSpan(text: string, st: BnInlineStyle): HTMLElement {
  const span = document.createElement('span');
  span.textContent = text;
  if (st.bold) span.style.fontFamily = FONT.bold;
  if (st.italic) span.style.fontStyle = 'italic';
  const deco: string[] = [];
  if (st.underline) deco.push('underline');
  if (st.strikethrough) deco.push('line-through');
  if (deco.length) span.style.textDecoration = deco.join(' ');
  if (st.code) {
    span.style.fontFamily = 'monospace';
    span.style.fontSize = '13px';
    span.style.backgroundColor = C.track;
    span.style.color = C.greenLabel;
  }
  if (st.textColor && st.textColor !== 'default') span.style.color = st.textColor;
  if (st.backgroundColor && st.backgroundColor !== 'default')
    span.style.backgroundColor = highlightBg(st.backgroundColor);
  return span;
}

function buildEditableDom(nodes: BnInlineNode[]): DocumentFragment {
  const frag = document.createDocumentFragment();
  for (const n of nodes) {
    if (n.type === 'link') {
      const wrap = document.createElement('span');
      wrap.style.color = C.primary;
      wrap.style.textDecoration = 'underline';
      for (const t of n.content) wrap.appendChild(styledSpan(t.text, t.styles));
      frag.appendChild(wrap);
    } else if (n.text) {
      frag.appendChild(styledSpan(n.text, n.styles));
    }
  }
  return frag;
}

function domPlainText(root: Node): string {
  let out = '';
  root.childNodes.forEach((c) => {
    if (c.nodeType === 3) out += c.nodeValue ?? '';
    else if ((c as Element).tagName === 'BR') out += '\n';
    else out += domPlainText(c);
  });
  return out;
}

function resolveTextPosition(root: HTMLElement, offset: number): { node: Node; offset: number } {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let remaining = offset;
  let last: Node | null = null;
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const len = node.nodeValue?.length ?? 0;
    if (remaining <= len) return { node, offset: remaining };
    remaining -= len;
    last = node;
  }
  if (last) return { node: last, offset: last.nodeValue?.length ?? 0 };
  return { node: root, offset: 0 };
}

function setCaretAtOffset(root: HTMLElement, offset: number): void {
  const sel = window.getSelection();
  if (!sel) return;
  const pos = resolveTextPosition(root, offset);
  sel.collapse(pos.node, pos.offset);
}

let editorCssInjected = false;
function injectEditorCss(): void {
  if (editorCssInjected) return;
  editorCssInjected = true;
  const s = document.createElement('style');
  s.textContent =
    '.sop-rich-edit:focus{outline:none}' +
    `.sop-rich-edit:empty::before{content:attr(data-ph);color:${C.textMuted};font-style:italic;pointer-events:none}`;
  document.head.appendChild(s);
}

function editableWebStyle(type: string, props: Record<string, unknown>): React.CSSProperties {
  const flat = StyleSheet.flatten([styles.inlineInput, inlineTextStyle(type, props)]) as Record<
    string,
    unknown
  >;
  const css: React.CSSProperties = {
    flex: 1,
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
    backgroundColor: 'transparent',
    border: 'none',
    padding: '0 4px',
    cursor: 'text',
    WebkitUserSelect: 'text',
    userSelect: 'text',
  };
  if (typeof flat.fontSize === 'number') css.fontSize = flat.fontSize;
  if (typeof flat.lineHeight === 'number') css.lineHeight = `${flat.lineHeight}px`;
  if (typeof flat.color === 'string') css.color = flat.color;
  if (typeof flat.fontFamily === 'string') css.fontFamily = flat.fontFamily;
  if (typeof flat.fontStyle === 'string')
    css.fontStyle = flat.fontStyle as React.CSSProperties['fontStyle'];
  if (typeof flat.marginBottom === 'number') css.marginBottom = flat.marginBottom;
  return css;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

export function newId(): string {
  return `b-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function makeBlock(type: string, props?: Record<string, unknown>, text = ''): BnBlock {
  return {
    id: newId(),
    type,
    props: props ?? {},
    content: type === 'divider' ? [] : [{ type: 'text', text, styles: {} }],
    children: [],
  };
}

export function blockText(block: BnBlock): string {
  if (!Array.isArray(block.content)) return '';
  return (block.content as BnInlineNode[])
    .map((n) =>
      n.type === 'text'
        ? n.text
        : (n.content ?? []).map((t: { text?: string }) => t.text ?? '').join(''),
    )
    .join('');
}

export function continueType(type: string): string {
  if (type === 'bulletListItem' || type === 'numberedListItem' || type === 'checkListItem')
    return type;
  return 'paragraph';
}

// ── Style-preserving text diff ────────────────────────────────────────────────

export interface CharEntry {
  char: string;
  styles: BnInlineStyle;
}

export function charsFromNodes(nodes: BnInlineNode[]): CharEntry[] {
  const chars: CharEntry[] = [];
  for (const n of nodes) {
    if (n.type === 'text') {
      for (const ch of n.text) chars.push({ char: ch, styles: n.styles });
    } else if (n.type === 'link') {
      for (const sub of n.content) {
        for (const ch of sub.text) chars.push({ char: ch, styles: sub.styles });
      }
    }
  }
  return chars;
}

export function charsToNodes(chars: CharEntry[]): BnInlineNode[] {
  if (chars.length === 0) return [{ type: 'text', text: '', styles: {} }];
  const result: BnInlineNode[] = [];
  let group: CharEntry[] = [];
  for (const c of chars) {
    const same = group.length > 0 && JSON.stringify(group[0]!.styles) === JSON.stringify(c.styles);
    if (same) {
      group.push(c);
    } else {
      if (group.length > 0)
        result.push({
          type: 'text',
          text: group.map((g) => g.char).join(''),
          styles: group[0]!.styles,
        });
      group = [c];
    }
  }
  if (group.length > 0)
    result.push({
      type: 'text',
      text: group.map((g) => g.char).join(''),
      styles: group[0]!.styles,
    });
  return result;
}

export function updateContentFromText(
  oldNodes: BnInlineNode[],
  oldText: string,
  newText: string,
): BnInlineNode[] {
  let prefixLen = 0;
  const minLen = Math.min(oldText.length, newText.length);
  while (prefixLen < minLen && oldText[prefixLen] === newText[prefixLen]) prefixLen++;
  let suffixLen = 0;
  while (
    suffixLen < oldText.length - prefixLen &&
    suffixLen < newText.length - prefixLen &&
    oldText[oldText.length - 1 - suffixLen] === newText[newText.length - 1 - suffixLen]
  )
    suffixLen++;
  const removeStart = prefixLen;
  const removeEnd = oldText.length - suffixLen;
  const insertText = newText.slice(prefixLen, newText.length - suffixLen);
  const chars = charsFromNodes(oldNodes);
  const insertStyles: BnInlineStyle = removeStart > 0 ? (chars[removeStart - 1]?.styles ?? {}) : {};
  const insertChars: CharEntry[] = [...insertText].map((ch) => ({
    char: ch,
    styles: { ...insertStyles },
  }));
  const newChars: CharEntry[] = [
    ...chars.slice(0, removeStart),
    ...insertChars,
    ...chars.slice(removeEnd),
  ];
  return charsToNodes(newChars);
}

export function applyStyleToRange(
  nodes: BnInlineNode[],
  selStart: number,
  selEnd: number,
  action: StyleAction,
): BnInlineNode[] {
  if (selStart >= selEnd) return nodes;
  const chars = charsFromNodes(nodes);
  if (chars.length === 0) return nodes;
  const slice = chars.slice(selStart, selEnd);
  let toggleOff = false;
  if (
    action.key === 'bold' ||
    action.key === 'italic' ||
    action.key === 'underline' ||
    action.key === 'strikethrough' ||
    action.key === 'code'
  ) {
    toggleOff = slice.length > 0 && slice.every((c) => !!c.styles[action.key]);
  }
  for (let i = selStart; i < Math.min(selEnd, chars.length); i++) {
    const c = chars[i]!;
    switch (action.key) {
      case 'bold':
        c.styles = { ...c.styles, bold: toggleOff ? undefined : true };
        break;
      case 'italic':
        c.styles = { ...c.styles, italic: toggleOff ? undefined : true };
        break;
      case 'underline':
        c.styles = { ...c.styles, underline: toggleOff ? undefined : true };
        break;
      case 'strikethrough':
        c.styles = { ...c.styles, strikethrough: toggleOff ? undefined : true };
        break;
      case 'code':
        c.styles = { ...c.styles, code: toggleOff ? undefined : true };
        break;
      case 'textColor':
        c.styles = {
          ...c.styles,
          textColor: action.value === 'default' ? undefined : action.value,
        };
        break;
      case 'backgroundColor':
        c.styles = {
          ...c.styles,
          backgroundColor: action.value === 'default' ? undefined : action.value,
        };
        break;
    }
  }
  return charsToNodes(chars);
}

// ── Callout colors ────────────────────────────────────────────────────────────

export const CALLOUT_COLORS: Array<{ key: string; color: string; label: string }> = [
  { key: 'default', color: C.goldMuted, label: 'None' },
  { key: 'yellow', color: 'rgba(255,220,50,0.30)', label: 'Yellow' },
  { key: 'amber', color: 'rgba(255,165,0,0.30)', label: 'Amber' },
  { key: 'orange', color: 'rgba(255,120,40,0.30)', label: 'Orange' },
  { key: 'red', color: 'rgba(255,70,70,0.30)', label: 'Red' },
  { key: 'pink', color: 'rgba(255,100,170,0.30)', label: 'Pink' },
  { key: 'magenta', color: 'rgba(230,0,180,0.30)', label: 'Magenta' },
  { key: 'purple', color: 'rgba(180,80,255,0.30)', label: 'Purple' },
  { key: 'indigo', color: 'rgba(80,100,240,0.30)', label: 'Indigo' },
  { key: 'blue', color: 'rgba(60,140,255,0.30)', label: 'Blue' },
  { key: 'sky', color: 'rgba(14,180,255,0.30)', label: 'Sky' },
  { key: 'teal', color: 'rgba(0,200,170,0.30)', label: 'Teal' },
  { key: 'green', color: 'rgba(40,210,100,0.30)', label: 'Green' },
  { key: 'lime', color: 'rgba(130,220,0,0.30)', label: 'Lime' },
  { key: 'brown', color: 'rgba(180,120,60,0.30)', label: 'Brown' },
  { key: 'gray', color: 'rgba(140,150,165,0.30)', label: 'Gray' },
];

export function calloutBg(bg?: string): string {
  if (!bg || bg === 'default') return C.goldMuted;
  const preset = CALLOUT_COLORS.find((c) => c.key === bg);
  return preset ? preset.color : bg; // fallback: treat as direct hex/rgba
}

// ── Format toolbar color palettes ────────────────────────────────────────────

export const TEXT_COLORS = [
  { key: 'default', display: '#999', label: 'Default' },
  { key: '#E03131', display: '#E03131', label: 'Red' },
  { key: '#F06595', display: '#F06595', label: 'Pink' },
  { key: '#D6336C', display: '#D6336C', label: 'Magenta' },
  { key: '#E67700', display: '#E67700', label: 'Orange' },
  { key: '#F59F00', display: '#F59F00', label: 'Yellow' },
  { key: '#82C91E', display: '#82C91E', label: 'Lime' },
  { key: '#2F9E44', display: '#2F9E44', label: 'Green' },
  { key: '#0CA678', display: '#0CA678', label: 'Teal' },
  { key: '#15AABF', display: '#15AABF', label: 'Cyan' },
  { key: '#4DABF7', display: '#4DABF7', label: 'Sky' },
  { key: '#1971C2', display: '#1971C2', label: 'Blue' },
  { key: '#5C7CFA', display: '#5C7CFA', label: 'Indigo' },
  { key: '#7048E8', display: '#7048E8', label: 'Purple' },
  { key: '#A9744F', display: '#A9744F', label: 'Brown' },
  { key: '#868E96', display: '#868E96', label: 'Gray' },
];

// Keys are stored in block content; bg is the rendered tint. Keys match
// CALLOUT_COLORS hues (and Notion named colors) so migrated content maps too.
export const HIGHLIGHT_COLORS = [
  { key: 'default', bg: 'transparent' },
  { key: 'yellow', bg: 'rgba(255,220,50,0.30)' },
  { key: 'amber', bg: 'rgba(255,165,0,0.30)' },
  { key: 'orange', bg: 'rgba(255,120,40,0.30)' },
  { key: 'red', bg: 'rgba(255,70,70,0.30)' },
  { key: 'pink', bg: 'rgba(255,100,170,0.30)' },
  { key: 'magenta', bg: 'rgba(230,0,180,0.30)' },
  { key: 'purple', bg: 'rgba(180,80,255,0.30)' },
  { key: 'indigo', bg: 'rgba(80,100,240,0.30)' },
  { key: 'blue', bg: 'rgba(60,140,255,0.30)' },
  { key: 'sky', bg: 'rgba(14,180,255,0.30)' },
  { key: 'teal', bg: 'rgba(0,200,170,0.30)' },
  { key: 'green', bg: 'rgba(40,210,100,0.30)' },
  { key: 'lime', bg: 'rgba(130,220,0,0.30)' },
  { key: 'brown', bg: 'rgba(180,120,60,0.30)' },
  { key: 'gray', bg: 'rgba(140,150,165,0.30)' },
];

// Stored highlight values are keys ('yellow') — map to the soft tint at render
// time. Unknown values (direct hex/rgba) pass through unchanged.
export function highlightBg(value: string): string {
  const preset = HIGHLIGHT_COLORS.find((h) => h.key === value);
  return preset ? preset.bg : value;
}

// ── Image size ────────────────────────────────────────────────────────────────
// Notion-style: images render at their true aspect ratio, scaled to a percentage
// of the available column width, resized by dragging a handle on the right edge.

const MIN_IMAGE_PCT = 20;
const MAX_IMAGE_PCT = 100;

function parseImagePct(size: string | undefined): number {
  const n = parseInt(size ?? '100', 10);
  if (Number.isNaN(n)) return 100;
  return Math.min(MAX_IMAGE_PCT, Math.max(MIN_IMAGE_PCT, n));
}

// ── Format toolbar ────────────────────────────────────────────────────────────

export function FormatToolbar({ onFormat }: { onFormat: (action: StyleAction) => void }) {
  const [showColors, setShowColors] = useState<'text' | 'highlight' | null>(null);
  const toolbarRef = useRef<View>(null);

  // On web, prevent the toolbar's mousedown from blurring the TextInput
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const el = toolbarRef.current as unknown as HTMLElement | null;
    if (!el) return;
    const prevent = (e: Event) => e.preventDefault();
    el.addEventListener('mousedown', prevent);
    return () => el.removeEventListener('mousedown', prevent);
  }, []);

  const fmt = (e: GestureResponderEvent, action: StyleAction) => {
    stopBlur(e);
    onFormat(action);
  };

  return (
    <View ref={toolbarRef} style={styles.formatToolbar}>
      <Touchable style={styles.fmtBtn} onPressIn={(e) => fmt(e, { key: 'bold' })}>
        <Text style={[styles.fmtBtnText, { fontFamily: FONT.bold }]}>B</Text>
      </Touchable>
      <Touchable style={styles.fmtBtn} onPressIn={(e) => fmt(e, { key: 'italic' })}>
        <Text style={[styles.fmtBtnText, { fontStyle: 'italic' }]}>I</Text>
      </Touchable>
      <Touchable style={styles.fmtBtn} onPressIn={(e) => fmt(e, { key: 'underline' })}>
        <Text style={[styles.fmtBtnText, { textDecorationLine: 'underline' }]}>U</Text>
      </Touchable>
      <Touchable style={styles.fmtBtn} onPressIn={(e) => fmt(e, { key: 'strikethrough' })}>
        <Text style={[styles.fmtBtnText, { textDecorationLine: 'line-through' }]}>S</Text>
      </Touchable>
      <View style={styles.fmtSep} />
      <Touchable
        style={styles.fmtBtn}
        onPressIn={(e) => {
          stopBlur(e);
          setShowColors((v) => (v === 'text' ? null : 'text'));
        }}
      >
        <Text style={styles.fmtBtnText}>A▾</Text>
      </Touchable>
      <Touchable
        style={styles.fmtBtn}
        onPressIn={(e) => {
          stopBlur(e);
          setShowColors((v) => (v === 'highlight' ? null : 'highlight'));
        }}
      >
        <Text style={styles.fmtBtnText}>H▾</Text>
      </Touchable>
      {showColors === 'text' && (
        <View style={styles.colorRow}>
          {TEXT_COLORS.map((tc) => (
            <Touchable
              key={tc.key}
              style={[
                styles.colorDot,
                { backgroundColor: tc.display, borderWidth: tc.key === 'default' ? 1 : 0 },
              ]}
              onPressIn={(e) => {
                stopBlur(e);
                onFormat({ key: 'textColor', value: tc.key });
                setShowColors(null);
              }}
            >
              {tc.key === 'default' && <Text style={{ fontSize: 8, color: C.textMuted }}>✕</Text>}
            </Touchable>
          ))}
        </View>
      )}
      {showColors === 'highlight' && (
        <View style={styles.colorRow}>
          {HIGHLIGHT_COLORS.map((hc) => (
            <Touchable
              key={hc.key}
              style={[
                styles.colorDot,
                {
                  backgroundColor: hc.bg,
                  borderWidth: 1,
                  borderColor: hc.key === 'default' ? C.border : hc.bg,
                },
              ]}
              onPressIn={(e) => {
                stopBlur(e);
                onFormat({ key: 'backgroundColor', value: hc.key });
                setShowColors(null);
              }}
            >
              {hc.key === 'default' && <Text style={{ fontSize: 8, color: C.textMuted }}>✕</Text>}
            </Touchable>
          ))}
        </View>
      )}
    </View>
  );
}

// ── Shared colour picker panel (swatches + hex input) ─────────────────────────

function ColorPickerPanel({
  swatches,
  current,
  onSelect,
  onPreview,
}: {
  swatches: Array<{ key: string; displayColor: string; label: string }>;
  current: string;
  onSelect: (value: string) => void;
  onPreview?: (value: string) => void;
}) {
  const colorInputRef = useRef<any>(null);

  const openSystemPicker = useCallback(() => {
    if (Platform.OS !== 'web' || !colorInputRef.current) return;
    const hex = /^#[0-9a-fA-F]{6}$/.test(current)
      ? current
      : (swatches.find((s) => s.key === current && /^#[0-9a-fA-F]{6}$/.test(s.displayColor))
          ?.displayColor ?? '#ffffff');
    colorInputRef.current.value = hex;
    colorInputRef.current.click();
  }, [current, swatches]);

  const rainbowStyle =
    Platform.OS === 'web'
      ? ({
          background:
            'conic-gradient(red 0deg, yellow 60deg, lime 120deg, cyan 180deg, blue 240deg, magenta 300deg, red 360deg)',
        } as unknown as object)
      : {};

  const defaultSwatch = swatches.find((s) => s.key === 'default');
  const otherSwatches = swatches.filter((s) => s.key !== 'default');

  return (
    <View style={styles.colorPickerWrap}>
      <View style={styles.colorPickerSwatches}>
        {/* No colour */}
        {defaultSwatch && (
          <Touchable
            feedback="outline"
            style={[
              styles.colorPickerSwatch,
              { backgroundColor: defaultSwatch.displayColor },
              current === 'default' && styles.colorPickerSwatchActive,
            ]}
            onPress={() => onSelect('default')}
          >
            <Text style={{ fontSize: 10, color: C.textMuted }}>✕</Text>
          </Touchable>
        )}

        {/* Full colour palette (web only) */}
        {Platform.OS === 'web' && (
          <Touchable
            feedback="outline"
            style={[styles.colorPickerSwatch, rainbowStyle]}
            onPress={openSystemPicker}
          >
            {(
              React.createElement as unknown as (
                t: string,
                p: Record<string, unknown>,
              ) => React.ReactNode
            )('input', {
              ref: colorInputRef,
              type: 'color',
              onChange: (e: { target: { value: string } }) => {
                onPreview?.(e.target.value);
              },
              style: {
                position: 'absolute',
                opacity: 0,
                width: 0,
                height: 0,
                pointerEvents: 'none',
                border: 'none',
              },
            })}
          </Touchable>
        )}

        {/* Pre-defined swatches */}
        {otherSwatches.map((s) => (
          <Touchable
            key={s.key}
            feedback="outline"
            style={[
              styles.colorPickerSwatch,
              { backgroundColor: s.displayColor },
              current === s.key && styles.colorPickerSwatchActive,
            ]}
            onPress={() => onSelect(s.key)}
          />
        ))}
      </View>
    </View>
  );
}

// ── Resizable image (Notion-style: true aspect ratio, drag-to-resize handle) ──

function useImageAspectRatio(url: string | undefined): number | null {
  const [aspect, setAspect] = useState<number | null>(null);

  useEffect(() => {
    setAspect(null);
    if (!url) return;
    let cancelled = false;
    Image.getSize(
      url,
      (w, h) => {
        if (!cancelled && w > 0 && h > 0) setAspect(w / h);
      },
      () => {
        if (!cancelled) setAspect(16 / 9);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [url]);

  return aspect;
}

export function ResizableImage({
  url,
  sizePct,
  editable,
  onSizeChange,
}: {
  url: string;
  sizePct: number;
  editable: boolean;
  onSizeChange?: (pct: number) => void;
}) {
  const aspect = useImageAspectRatio(url);
  const [containerWidth, setContainerWidth] = useState(0);
  const [dragPct, setDragPct] = useState<number | null>(null);
  const dragStartPctRef = useRef(sizePct);
  const dragPctRef = useRef<number | null>(null);

  // PanResponder.create runs once (inside useRef), so its callbacks close over
  // whatever `containerWidth`/`sizePct`/`onSizeChange` were on that first render.
  // Keep live values in refs and read `.current` inside the handlers instead.
  const containerWidthRef = useRef(containerWidth);
  containerWidthRef.current = containerWidth;
  const sizePctRef = useRef(sizePct);
  sizePctRef.current = sizePct;
  const onSizeChangeRef = useRef(onSizeChange);
  onSizeChangeRef.current = onSizeChange;

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_e, gesture) => Math.abs(gesture.dx) > 2,
      onPanResponderGrant: () => {
        dragStartPctRef.current = sizePctRef.current;
      },
      onPanResponderMove: (_e, gesture) => {
        const cw = containerWidthRef.current;
        if (!cw) return;
        const next = Math.min(
          MAX_IMAGE_PCT,
          Math.max(MIN_IMAGE_PCT, Math.round(dragStartPctRef.current + (gesture.dx / cw) * 100)),
        );
        dragPctRef.current = next;
        setDragPct(next);
      },
      // Read the final value from the ref (not the setDragPct updater) — calling
      // onSizeChange from inside a state-updater function runs it during React's
      // render phase for this component, which is what triggers a "cannot update
      // a component while rendering a different component" warning/crash.
      onPanResponderRelease: () => {
        const finalPct = dragPctRef.current;
        dragPctRef.current = null;
        setDragPct(null);
        if (finalPct != null) onSizeChangeRef.current?.(finalPct);
      },
      onPanResponderTerminate: () => {
        dragPctRef.current = null;
        setDragPct(null);
      },
    }),
  ).current;

  const effectivePct = dragPct ?? sizePct;
  const width = containerWidth > 0 ? Math.round((containerWidth * effectivePct) / 100) : 0;
  const height = width > 0 && aspect ? Math.round(width / aspect) : undefined;

  return (
    <View
      style={styles.resizableImageContainer}
      onLayout={(e) => setContainerWidth(e.nativeEvent.layout.width)}
    >
      <View
        style={[
          styles.resizableImageBox,
          width > 0
            ? { width, height }
            : { width: '100%', aspectRatio: aspect ?? 16 / 9, opacity: 0 },
        ]}
      >
        <Image source={{ uri: url }} style={styles.resizableImageFill} resizeMode="cover" />
        {editable && width > 0 && (
          <View
            {...panResponder.panHandlers}
            style={[
              styles.imageResizeHandle,
              Platform.OS === 'web' ? ({ cursor: 'ew-resize' } as object) : null,
            ]}
          >
            <View style={styles.imageResizeHandleGrip} />
          </View>
        )}
      </View>
    </View>
  );
}

// ── "/" Command palette modal ─────────────────────────────────────────────────

export function CommandPalette({
  searchTerm,
  onSelect,
  onDismiss,
}: {
  searchTerm: string;
  onSelect: (cmd: BlockCommand) => void;
  onDismiss: () => void;
}) {
  const cmds = filterCommands(searchTerm);
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onDismiss}>
      <Touchable feedback={false} style={styles.cmdBackdrop} onPress={onDismiss}>
        <Touchable feedback={false} style={styles.cmdSheet}>
          <Text style={styles.cmdTitle}>{searchTerm ? `"/${searchTerm}"` : 'Block type'}</Text>
          <ScrollView style={styles.cmdList} showsVerticalScrollIndicator={false}>
            {cmds.length === 0 ? (
              <Text style={styles.cmdEmpty}>No matching block type</Text>
            ) : (
              cmds.map((cmd) => (
                <Touchable
                  key={`${cmd.type}-${cmd.label}`}
                  feedback="tint"
                  style={styles.cmdOption}
                  onPress={() => onSelect(cmd)}
                >
                  <View style={styles.cmdIcon}>
                    <Text style={styles.cmdIconText}>{cmd.icon}</Text>
                  </View>
                  <Text style={styles.cmdLabel}>{cmd.label}</Text>
                </Touchable>
              ))
            )}
          </ScrollView>
        </Touchable>
      </Touchable>
    </Modal>
  );
}

// ── Block handle (six-dot drag indicator) ──────────────────────────────────────

export interface MenuAnchor {
  x: number;
  y: number;
  width: number;
  height: number;
}

function BlockHandle({ onOpen }: { onOpen: (anchor: MenuAnchor) => void }) {
  const handleRef = useRef<React.ElementRef<typeof Touchable>>(null);
  return (
    <Touchable
      ref={handleRef}
      onPress={() => {
        handleRef.current?.measureInWindow((x: number, y: number, width: number, height: number) =>
          onOpen({ x, y, width, height }),
        );
      }}
      style={styles.blockHandle}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
    >
      <View style={styles.blockHandleDots}>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <View key={i} style={styles.blockHandleDot} />
        ))}
      </View>
    </Touchable>
  );
}

// ── Block options popover (Notion-style, anchored to the 6-dot handle) ────────

const TYPE_OPTIONS = BLOCK_COMMANDS.filter(
  (c) => !['image', 'video', 'audio', 'table', 'sop-link'].includes(c.type),
);

export function BlockMenuModal({
  visible,
  anchor,
  block,
  isFirst,
  isLast,
  onClose,
  onDelete,
  onMoveUp,
  onMoveDown,
  onChangeType,
  onBlockTextColor,
  onCalloutBgColor,
  onCalloutEmoji,
  onViewDescription,
}: {
  visible: boolean;
  anchor: MenuAnchor | null;
  block: BnBlock;
  isFirst: boolean;
  isLast: boolean;
  onClose: () => void;
  onDelete: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onChangeType: (type: string, props?: Record<string, unknown>) => void;
  onBlockTextColor: (colorKey: string) => void;
  onCalloutBgColor: (colorKey: string) => void;
  onCalloutEmoji: (emoji: string) => void;
  onViewDescription?: () => void;
}) {
  const [section, setSection] = useState<'main' | 'type' | 'textColor' | 'calloutBg' | 'emoji'>(
    'main',
  );
  const { width: screenW, height: screenH } = useWindowDimensions();

  useEffect(() => {
    if (!visible) setSection('main');
  }, [visible]);

  if (!visible || !anchor) return null;

  const isTextBlock = !['divider', 'image', 'video', 'audio', 'table', 'sop-link'].includes(
    block.type,
  );

  const textSwatches = TEXT_COLORS.map((tc) => ({
    key: tc.key,
    displayColor: tc.key === 'default' ? C.surfaceHigh : tc.display,
    label: tc.label,
  }));
  const calloutBgSwatches = CALLOUT_COLORS.map((c) => ({
    key: c.key,
    displayColor: c.color,
    label: c.label,
  }));

  const BackRow = ({ title }: { title: string }) => (
    <View style={styles.popoverBackRow}>
      <Touchable feedback="tint" onPress={() => setSection('main')} style={styles.popoverBackBtn}>
        <Text style={styles.popoverBackText}>← Back</Text>
      </Touchable>
      <Text style={[styles.popoverTitle, { flex: 1, paddingTop: 0, paddingHorizontal: 0 }]}>
        {title}
      </Text>
    </View>
  );

  // ── Anchor the popover to the clicked handle, clamped to the viewport ───────
  const MARGIN = 8;
  const POPOVER_WIDTH = section === 'emoji' ? 320 : 236;
  let left = anchor.x + anchor.width + 6;
  if (left + POPOVER_WIDTH > screenW - MARGIN) left = anchor.x - POPOVER_WIDTH - 6;
  left = Math.max(MARGIN, Math.min(left, screenW - POPOVER_WIDTH - MARGIN));

  const spaceBelow = screenH - anchor.y - MARGIN;
  const spaceAbove = anchor.y - MARGIN;
  const openBelow = spaceBelow >= spaceAbove;
  const maxHeight = Math.max(160, (openBelow ? spaceBelow : spaceAbove) - MARGIN);
  const positionStyle = openBelow
    ? { top: anchor.y, left }
    : { bottom: screenH - anchor.y - anchor.height, left };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.popoverRoot}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[styles.popover, positionStyle, { width: POPOVER_WIDTH, maxHeight }]}>
          <ScrollView keyboardShouldPersistTaps="handled" bounces={false}>
            {section === 'main' && (
              <>
                <Text style={styles.popoverTitle}>Block options</Text>
                {!isFirst && (
                  <Touchable
                    feedback="tint"
                    style={styles.popoverOption}
                    onPress={() => {
                      onMoveUp();
                      onClose();
                    }}
                  >
                    <Text style={styles.popoverOptionIcon}>↑</Text>
                    <Text style={styles.popoverOptionLabel}>Move Up</Text>
                  </Touchable>
                )}
                {!isLast && (
                  <Touchable
                    feedback="tint"
                    style={styles.popoverOption}
                    onPress={() => {
                      onMoveDown();
                      onClose();
                    }}
                  >
                    <Text style={styles.popoverOptionIcon}>↓</Text>
                    <Text style={styles.popoverOptionLabel}>Move Down</Text>
                  </Touchable>
                )}
                <Touchable
                  feedback="tint"
                  style={styles.popoverOption}
                  onPress={() => setSection('type')}
                >
                  <Text style={styles.popoverOptionIcon}>⇄</Text>
                  <Text style={styles.popoverOptionLabel}>Change Type</Text>
                </Touchable>
                {(block.type === 'image' || block.type === 'video') &&
                  !!block.props.url &&
                  onViewDescription && (
                    <Touchable
                      feedback="tint"
                      style={styles.popoverOption}
                      onPress={() => {
                        onViewDescription();
                        onClose();
                      }}
                    >
                      <Text style={styles.popoverOptionIcon}>📝</Text>
                      <Text style={styles.popoverOptionLabel}>
                        {block.type === 'video' ? 'Video Description' : 'Image Description'}
                      </Text>
                    </Touchable>
                  )}
                {isTextBlock && (
                  <Touchable
                    feedback="tint"
                    style={styles.popoverOption}
                    onPress={() => setSection('textColor')}
                  >
                    <Text style={[styles.popoverOptionIcon, { fontFamily: FONT.bold }]}>A</Text>
                    <Text style={styles.popoverOptionLabel}>Text Color</Text>
                  </Touchable>
                )}
                {block.type === 'callout' && (
                  <>
                    <Touchable
                      feedback="tint"
                      style={styles.popoverOption}
                      onPress={() => setSection('calloutBg')}
                    >
                      <Text style={styles.popoverOptionIcon}>🎨</Text>
                      <Text style={styles.popoverOptionLabel}>Background Color</Text>
                    </Touchable>
                    <Touchable
                      feedback="tint"
                      style={styles.popoverOption}
                      onPress={() => setSection('emoji')}
                    >
                      <Text style={styles.popoverOptionIcon}>
                        {(block.props.emoji as string) || '💡'}
                      </Text>
                      <Text style={styles.popoverOptionLabel}>Emoji</Text>
                    </Touchable>
                  </>
                )}
                <View style={styles.popoverDivider} />
                <Touchable
                  feedback="tint"
                  style={styles.popoverOption}
                  onPress={() => {
                    onDelete();
                    onClose();
                  }}
                >
                  <Text style={[styles.popoverOptionIcon, { color: C.error }]}>✕</Text>
                  <Text style={[styles.popoverOptionLabel, { color: C.error }]}>Delete Block</Text>
                </Touchable>
              </>
            )}
            {section === 'type' && (
              <>
                <BackRow title="Change type" />
                {TYPE_OPTIONS.map((opt) => {
                  const isActive =
                    block.type === opt.type &&
                    (opt.props == null ||
                      Object.entries(opt.props).every(([k, v]) => block.props[k] === v));
                  return (
                    <Touchable
                      key={`${opt.type}-${JSON.stringify(opt.props ?? {})}`}
                      style={[styles.popoverOption, isActive && styles.popoverOptionActive]}
                      feedback="tint"
                      onPress={() => {
                        onChangeType(opt.type, opt.props);
                        onClose();
                      }}
                    >
                      <Text style={styles.popoverOptionIcon}>{opt.icon}</Text>
                      <Text
                        style={[
                          styles.popoverOptionLabel,
                          isActive && styles.popoverOptionLabelActive,
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Touchable>
                  );
                })}
              </>
            )}
            {section === 'textColor' && (
              <>
                <BackRow title="Text color" />
                <ColorPickerPanel
                  swatches={textSwatches}
                  current={
                    (block.content as BnInlineNode[])?.[0]?.type === 'text'
                      ? ((
                          (block.content as BnInlineNode[])[0] as {
                            styles?: { textColor?: string };
                          }
                        ).styles?.textColor ?? 'default')
                      : 'default'
                  }
                  onSelect={(v) => {
                    onBlockTextColor(v);
                    onClose();
                  }}
                  onPreview={(v) => {
                    onBlockTextColor(v);
                  }}
                />
              </>
            )}
            {section === 'calloutBg' && (
              <>
                <BackRow title="Background color" />
                <ColorPickerPanel
                  swatches={calloutBgSwatches}
                  current={(block.props.backgroundColor as string) ?? 'default'}
                  onSelect={(v) => {
                    onCalloutBgColor(v);
                    onClose();
                  }}
                  onPreview={(v) => {
                    onCalloutBgColor(v);
                  }}
                />
              </>
            )}
            {section === 'emoji' && (
              <>
                <BackRow title="Emoji" />
                <View style={{ height: 320 }}>
                  <EmojiKeyboard
                    onEmojiSelected={(e: EmojiType) => {
                      onCalloutEmoji(e.emoji);
                      onClose();
                    }}
                    enableSearchBar
                    disableSafeArea
                    expandable={false}
                    enableRecentlyUsed
                    categoryPosition="top"
                  />
                </View>
              </>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

// ── Inline editable block ─────────────────────────────────────────────────────

export interface InlineBlockProps {
  block: BnBlock;
  isFocused: boolean;
  isFirst: boolean;
  isLast: boolean;
  isUploading: boolean;
  onFocus: () => void;
  onBlur: () => void;
  onTextChange: (id: string, text: string) => void;
  onPlainTextChange: (id: string, text: string) => void;
  onFormatChange: (id: string, nodes: BnInlineNode[]) => void;
  onCalloutColorChange: (id: string, colorKey: string) => void;
  onCalloutEmojiChange: (id: string, emoji: string) => void;
  onImageSizeChange: (id: string, size: string) => void;
  onVideoCaptionChange: (id: string, caption: string) => void;
  onDelete: (id: string) => void;
  onBackspaceEmpty: (id: string) => void;
  onMoveUp: (id: string) => void;
  onMoveDown: (id: string) => void;
  onChangeType: (id: string, type: string, props?: Record<string, unknown>) => void;
  onBlockTextColor: (id: string, colorKey: string) => void;
  onPickImage: () => void;
  onPickVideo: () => void;
  onSopLink: (sopId: string) => void;
  onEnterKey: (id: string, cursorPos: number) => void;
  listIndex?: number;
}

// Memoized: parent re-renders on every keystroke (content is replaced
// wholesale via setBlock/applyContent), but unaffected blocks keep the same
// object reference — memo + stable callback props (see getFocusHandler etc.
// in the parent) means only the actually-edited block's InlineBlock re-runs.
export const InlineBlock = React.memo(function InlineBlock({
  block,
  isFocused,
  isFirst,
  isLast,
  isUploading,
  onFocus,
  onBlur,
  onTextChange,
  onPlainTextChange,
  onFormatChange,
  onCalloutColorChange,
  onCalloutEmojiChange,
  onImageSizeChange,
  onVideoCaptionChange,
  onDelete,
  onBackspaceEmpty,
  onMoveUp,
  onMoveDown,
  onChangeType,
  onBlockTextColor,
  onPickImage,
  onPickVideo,
  onSopLink,
  onEnterKey,
  listIndex = 1,
}: InlineBlockProps) {
  // hasSelection stays true until the block loses focus — prevents FormatToolbar
  // from disappearing mid-interaction when selection collapses (e.g. on button tap).
  const [hasSelection, setHasSelection] = useState(false);
  const lastSelRef = useRef<{ start: number; end: number } | null>(null);

  useEffect(() => {
    if (!isFocused) {
      setHasSelection(false);
      lastSelRef.current = null;
    }
  }, [isFocused]);

  const handleSelectionChange = useCallback(
    (e: { nativeEvent: { selection: { start: number; end: number } } }) => {
      const sel = e.nativeEvent.selection;
      if (sel.start !== sel.end) {
        lastSelRef.current = sel;
        setHasSelection(true);
      }
    },
    [],
  );

  const tiId = `ti-${block.id}`;
  const tcId = `tc-${block.id}`;

  const knownHeightRef = useRef<number>(0);
  const [txMinHeight, setTxMinHeight] = useState<number>(0);
  const pendingCursorRef = useRef<number | null>(null);
  const textInputRef = useRef<TextInput>(null);

  const nodes = Array.isArray(block.content) ? (block.content as BnInlineNode[]) : [];
  const text = blockText(block);

  // Height management + focus + cursor placement after focus transition.
  // On web the focused block is a contentEditable div: we populate its DOM,
  // focus it, and place the caret at the click position ourselves (Safari's
  // autofocus on dynamically-inserted elements fires asynchronously, so we
  // own the whole sequence via requestAnimationFrame).
  useEffect(() => {
    if (!isFocused) {
      setTxMinHeight(0);
      return;
    }
    if (knownHeightRef.current > 0) setTxMinHeight(knownHeightRef.current);
    if (Platform.OS !== 'web') return;
    injectEditorCss();
    const raf = requestAnimationFrame(() => {
      const el = document.getElementById(tiId) as HTMLElement | null;
      if (!el) return;
      el.replaceChildren(buildEditableDom(nodes));
      el.focus();
      const pos = pendingCursorRef.current;
      pendingCursorRef.current = null;
      setCaretAtOffset(el, pos ?? 0);
    });
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFocused]);

  // Re-sync the contentEditable DOM when nodes change from OUTSIDE the editor
  // (undo, command palette clearing the block). Changes that originate from
  // typing produce identical plain text and are skipped — caret stays put.
  useEffect(() => {
    if (Platform.OS !== 'web' || !isFocused) return;
    const el = document.getElementById(tiId) as HTMLElement | null;
    if (!el) return;
    const modelText = nodesPlainText(nodes);
    if (domPlainText(el) !== modelText) {
      el.replaceChildren(buildEditableDom(nodes));
      setCaretAtOffset(el, modelText.length);
    }
  });

  // Track selection inside the contentEditable div (plain-text offsets) to
  // drive the FormatToolbar; replaces RN's onSelectionChange on web.
  useEffect(() => {
    if (Platform.OS !== 'web' || !isFocused) return;
    const onSel = () => {
      const el = document.getElementById(tiId);
      const s = window.getSelection();
      if (!el || !s || s.rangeCount === 0) return;
      const r = s.getRangeAt(0);
      if (!el.contains(r.startContainer) || !el.contains(r.endContainer)) return;
      const m = document.createRange();
      m.selectNodeContents(el);
      m.setEnd(r.startContainer, r.startOffset);
      const start = m.toString().length;
      const end = start + r.toString().length;
      if (start !== end) {
        lastSelRef.current = { start, end };
        setHasSelection(true);
      }
    };
    document.addEventListener('selectionchange', onSel);
    return () => document.removeEventListener('selectionchange', onSel);
  }, [isFocused, tiId]);

  const [hovered, setHovered] = useState(false);
  const webHoverProps =
    Platform.OS === 'web'
      ? ({ onMouseEnter: () => setHovered(true), onMouseLeave: () => setHovered(false) } as Record<
          string,
          unknown
        >)
      : {};
  const handleVisible = Platform.OS !== 'web' || hovered || isFocused;

  const applyFormat = useCallback(
    (action: StyleAction) => {
      const sel = lastSelRef.current;
      if (!sel || sel.start === sel.end) return;
      if (Platform.OS === 'web') {
        // Selection offsets are plain-text positions — apply directly to nodes,
        // rebuild the contentEditable DOM, and restore the selection so styles
        // can be chained (bold then italic on the same selection).
        const newNodes = applyStyleToRange(nodes, sel.start, sel.end, action);
        onFormatChange(block.id, newNodes);
        const el = document.getElementById(tiId) as HTMLElement | null;
        if (el) {
          el.replaceChildren(buildEditableDom(newNodes));
          const a = resolveTextPosition(el, sel.start);
          const b = resolveTextPosition(el, sel.end);
          const s = window.getSelection();
          if (s) {
            const r = document.createRange();
            r.setStart(a.node, a.offset);
            r.setEnd(b.node, b.offset);
            s.removeAllRanges();
            s.addRange(r);
          }
          el.focus();
        }
        return;
      }
      // Native: selection offsets are in markdown space (TextInput shows markers)
      if (action.key === 'bold' || action.key === 'italic') {
        const md = nodesToMarkdown(nodes);
        const marker = action.key === 'bold' ? '*' : '_';
        const newMd =
          md.slice(0, sel.start) +
          marker +
          md.slice(sel.start, sel.end) +
          marker +
          md.slice(sel.end);
        onFormatChange(block.id, parseMdNodes(newMd));
      } else {
        const md = nodesToMarkdown(nodes);
        let plain = 0;
        let pStart = 0;
        let pEnd = 0;
        for (let i = 0; i <= md.length; i++) {
          if (i === sel.start) pStart = plain;
          if (i === sel.end) pEnd = plain;
          if (i < md.length && md[i] !== '*' && md[i] !== '_') plain++;
        }
        onFormatChange(block.id, applyStyleToRange(nodes, pStart, pEnd, action));
      }
    },
    [block, nodes, onFormatChange, tiId],
  );

  const handleWebInput = (e: React.FormEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const t = domPlainText(el);
    // Clear stray <br> browsers leave behind so the :empty placeholder shows
    if (t === '' && el.childNodes.length > 0) el.replaceChildren();
    onPlainTextChange(block.id, t);
  };

  const handleWebKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey) {
        document.execCommand('insertText', false, '\n');
        return;
      }
      const el = e.currentTarget;
      let pos = domPlainText(el).length;
      const s = window.getSelection();
      if (s && s.rangeCount > 0) {
        const r = s.getRangeAt(0);
        if (el.contains(r.startContainer)) {
          const m = document.createRange();
          m.selectNodeContents(el);
          m.setEnd(r.startContainer, r.startOffset);
          pos = m.toString().length;
        }
      }
      onEnterKey(block.id, pos);
      return;
    }
    // Backspace on an already-empty block (Notion-style): delete the block
    // and move focus to the previous one, instead of doing nothing.
    if (e.key === 'Backspace' && domPlainText(e.currentTarget) === '') {
      e.preventDefault();
      onBackspaceEmpty(block.id);
      return;
    }
    // Intercept Cmd/Ctrl+B/I/U: route through our node model instead of
    // letting the browser inject <b>/<i> tags the model can't read back.
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === 'b' || k === 'i' || k === 'u') {
        e.preventDefault();
        applyFormat({ key: k === 'b' ? 'bold' : k === 'i' ? 'italic' : 'underline' });
      }
    }
  };

  const handleWebPaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    e.preventDefault();
    const t = e.clipboardData.getData('text/plain');
    if (t) document.execCommand('insertText', false, t);
  };
  const textSt = inlineTextStyle(block.type, block.props);
  const containerSt = inlineContainerStyle(block.type, block.props);

  const bgOverride =
    block.type === 'callout'
      ? [
          containerSt,
          { backgroundColor: calloutBg(block.props.backgroundColor as string | undefined) },
        ]
      : containerSt;

  const [menuAnchor, setMenuAnchor] = useState<MenuAnchor | null>(null);
  const openMenu = (anchor: MenuAnchor) => setMenuAnchor(anchor);
  const closeMenu = () => setMenuAnchor(null);
  const [captionModalOpen, setCaptionModalOpen] = useState(false);
  const [videoCaptionModalOpen, setVideoCaptionModalOpen] = useState(false);

  const blockMenu = (
    <BlockMenuModal
      visible={!!menuAnchor}
      anchor={menuAnchor}
      block={block}
      isFirst={isFirst}
      isLast={isLast}
      onClose={closeMenu}
      onDelete={() => onDelete(block.id)}
      onMoveUp={() => onMoveUp(block.id)}
      onMoveDown={() => onMoveDown(block.id)}
      onChangeType={(type, props) => onChangeType(block.id, type, props)}
      onBlockTextColor={(colorKey) => onBlockTextColor(block.id, colorKey)}
      onCalloutBgColor={(colorKey) => onCalloutColorChange(block.id, colorKey)}
      onCalloutEmoji={(emoji) => onCalloutEmojiChange(block.id, emoji)}
      onViewDescription={() => {
        if (block.type === 'video') setVideoCaptionModalOpen(true);
        else setCaptionModalOpen(true);
      }}
    />
  );

  const wrap = (child: React.ReactNode) => (
    <View style={styles.blockWrapper} {...webHoverProps}>
      {blockMenu}
      <View style={[styles.blockHandleAbsolute, !handleVisible && styles.blockHandleHidden]}>
        <BlockHandle onOpen={openMenu} />
      </View>
      {child}
    </View>
  );

  // ── Divider ────────────────────────────────────────────────────────────────
  if (block.type === 'divider') {
    return wrap(
      <Touchable onPress={onFocus} style={styles.inlineDividerWrap}>
        <View style={styles.blockDivider} />
      </Touchable>,
    );
  }

  // ── Image ──────────────────────────────────────────────────────────────────
  if (block.type === 'image') {
    const url = block.props.url as string | undefined;
    const pct = parseImagePct(block.props.size as string | undefined);
    return wrap(
      <>
        <Touchable
          onPress={onFocus}
          activeOpacity={0.9}
          style={[styles.inlineMediaBlock, isFocused && styles.inlineBlockFocused]}
        >
          {isUploading ? (
            <View style={styles.blockVideoPlaceholder}>
              <ActivityIndicator color={C.primary} />
              <Text style={styles.blockVideoText}>Uploading…</Text>
            </View>
          ) : url ? (
            <ResizableImage
              url={url}
              sizePct={pct}
              editable={isFocused}
              onSizeChange={(next) => onImageSizeChange(block.id, String(next))}
            />
          ) : (
            <Touchable style={styles.blockVideoPlaceholder} onPressIn={onPickImage}>
              <Text style={styles.blockVideoIcon}>🖼</Text>
              <Text style={styles.blockVideoText}>Tap to upload image</Text>
            </Touchable>
          )}
          {isFocused && url && (
            <View style={styles.inlineMediaControls}>
              <Touchable style={styles.inlineMediaBtn} onPressIn={onPickImage}>
                <Text style={styles.inlineMediaBtnText}>Replace</Text>
              </Touchable>
            </View>
          )}
        </Touchable>
        {url && (
          <ImageCaptionModal
            visible={captionModalOpen}
            imageUrl={url}
            onClose={() => setCaptionModalOpen(false)}
          />
        )}
      </>,
    );
  }

  // ── Video ─────────────────────────────────────────────────────────────────
  if (block.type === 'video') {
    const url = block.props.url as string | undefined;
    return wrap(
      <>
        <Touchable
          onPress={onFocus}
          activeOpacity={0.9}
          style={[styles.inlineMediaBlock, isFocused && styles.inlineBlockFocused]}
        >
          {isUploading ? (
            <View style={styles.blockVideoPlaceholder}>
              <ActivityIndicator color={C.primary} />
              <Text style={styles.blockVideoText}>Uploading…</Text>
            </View>
          ) : url ? (
            Platform.OS === 'web' ? (
              <View style={{ borderRadius: 10, overflow: 'hidden' }}>{renderWebVideo(url)}</View>
            ) : (
              <Touchable
                style={styles.blockVideoPlaceholder}
                onPress={() => Linking.openURL(url).catch(() => undefined)}
              >
                <Text style={styles.blockVideoIcon}>▶</Text>
                <Text style={styles.blockVideoText}>Tap to open video</Text>
              </Touchable>
            )
          ) : (
            <Touchable style={styles.blockVideoPlaceholder} onPressIn={onPickVideo}>
              <Text style={styles.blockVideoIcon}>📹</Text>
              <Text style={styles.blockVideoText}>Tap to upload video</Text>
            </Touchable>
          )}
          {isFocused && url && (
            <View style={styles.inlineMediaControls}>
              <Touchable style={styles.inlineMediaBtn} onPressIn={onPickVideo}>
                <Text style={styles.inlineMediaBtnText}>Replace</Text>
              </Touchable>
              <Touchable
                style={styles.inlineMediaBtn}
                onPressIn={() => setVideoCaptionModalOpen(true)}
              >
                <Text style={styles.inlineMediaBtnText}>Description</Text>
              </Touchable>
            </View>
          )}
        </Touchable>
        {url && (
          <VideoCaptionModal
            visible={videoCaptionModalOpen}
            caption={(block.props.caption as string) ?? ''}
            onSave={(caption) => onVideoCaptionChange(block.id, caption)}
            onClose={() => setVideoCaptionModalOpen(false)}
          />
        )}
      </>,
    );
  }

  // ── Audio ─────────────────────────────────────────────────────────────────
  if (block.type === 'audio') {
    const url = block.props.url as string | undefined;
    return wrap(
      <Touchable
        onPress={onFocus}
        style={[styles.inlineMediaBlock, isFocused && styles.inlineBlockFocused]}
      >
        <View style={styles.blockVideoPlaceholder}>
          <Text style={styles.blockVideoText}>
            {url ? `♪ ${url}` : '♪ File too large to display'}
          </Text>
        </View>
      </Touchable>,
    );
  }

  // ── Table ──────────────────────────────────────────────────────────────────
  if (block.type === 'table') {
    return wrap(
      <Touchable
        onPress={onFocus}
        style={[styles.inlineMediaBlock, isFocused && styles.inlineBlockFocused]}
      >
        <Text style={styles.editableMediaLabel}>▦ Table (view-only in mobile editor)</Text>
        <ReadOnlyBlock block={block} index={0} blocks={[]} onSopLink={onSopLink} />
      </Touchable>,
    );
  }

  // ── SOP link ───────────────────────────────────────────────────────────────
  if (block.type === 'sop-link') {
    const targetId = block.props.sopId as string | null;
    const label = text || 'Related SOP';
    return wrap(
      <View style={styles.inlineSopLinkBlock}>
        <Text style={styles.blockSopLinkIcon}>↗</Text>
        <Text style={styles.blockSopLinkText} numberOfLines={1}>
          {label}
        </Text>
        {targetId && (
          <Touchable style={styles.inlineMediaBtn} onPressIn={() => onSopLink(targetId)}>
            <Text style={styles.inlineMediaBtnText}>Open ↗</Text>
          </Touchable>
        )}
      </View>,
    );
  }

  // ── Text blocks — read-only (not focused) ─────────────────────────────────
  if (!isFocused) {
    const hasContent = nodes.some((n) => (n.type === 'text' ? n.text.length > 0 : true));
    const handlePressIn =
      Platform.OS === 'web'
        ? (e: GestureResponderEvent) => {
            const ne = e.nativeEvent as unknown as Record<string, number>;
            const x = ne.clientX ?? ne.pageX ?? 0;
            const y = ne.clientY ?? ne.pageY ?? 0;
            if (x === 0 && y === 0) return;
            const container = document.getElementById(tcId);
            if (!container) return;
            pendingCursorRef.current = getCaretOffset(x, y, container);
          }
        : undefined;
    return wrap(
      <Touchable feedback={false} onPressIn={handlePressIn} onPress={onFocus} style={bgOverride}>
        {block.type === 'bulletListItem' && <Text style={styles.blockBullet}>•</Text>}
        {block.type === 'numberedListItem' && <Text style={styles.blockNumber}>{listIndex}.</Text>}
        {block.type === 'checkListItem' && (
          <View style={[styles.checkbox, !!block.props.checked && styles.checkboxChecked]}>
            {!!block.props.checked && <Text style={styles.checkboxMark}>✓</Text>}
          </View>
        )}
        {block.type === 'callout' && (
          <Text style={styles.blockCalloutEmoji}>{(block.props.emoji as string) || '💡'}</Text>
        )}
        <View nativeID={tcId} style={{ flex: 1 }}>
          {hasContent ? (
            <Text
              style={[styles.inlineInput, textSt]}
              onLayout={(e) => {
                knownHeightRef.current = e.nativeEvent.layout.height;
              }}
            >
              <InlineContent nodes={nodes} />
            </Text>
          ) : (
            <Text
              style={[styles.inlineInput, textSt, styles.inlinePlaceholderText]}
              onLayout={(e) => {
                knownHeightRef.current = e.nativeEvent.layout.height;
              }}
            >
              {inlinePlaceholder(block.type)}
            </Text>
          )}
        </View>
      </Touchable>,
    );
  }

  // ── Text blocks — focused (edit mode) ────────────────────────────────────
  // Touchable wrapper stops clicks bubbling to the parent
  // "tap background to deselect" Pressable on web. It inherits
  // user-select:none, but the contentEditable div overrides it inline.
  return wrap(
    <Touchable feedback={false} onPress={() => {}} style={bgOverride}>
      {block.type === 'bulletListItem' && <Text style={styles.blockBullet}>•</Text>}
      {block.type === 'numberedListItem' && <Text style={styles.blockNumber}>{listIndex}.</Text>}
      {block.type === 'checkListItem' && (
        <View style={[styles.checkbox, !!block.props.checked && styles.checkboxChecked]}>
          {!!block.props.checked && <Text style={styles.checkboxMark}>✓</Text>}
        </View>
      )}
      {block.type === 'callout' && (
        <Text style={styles.blockCalloutEmoji}>{(block.props.emoji as string) || '💡'}</Text>
      )}

      <View style={{ flex: 1 }}>
        {Platform.OS === 'web' ? (
          React.createElement('div', {
            id: tiId,
            className: 'sop-rich-edit',
            contentEditable: true,
            suppressContentEditableWarning: true,
            spellCheck: true,
            'data-ph': inlinePlaceholder(block.type),
            style: editableWebStyle(block.type, block.props),
            onInput: handleWebInput,
            onKeyDown: handleWebKeyDown,
            onPaste: handleWebPaste,
            onFocus,
            onBlur,
          } as unknown as React.HTMLAttributes<HTMLDivElement>)
        ) : (
          <TextInput
            ref={textInputRef}
            nativeID={tiId}
            style={[
              styles.inlineInput,
              textSt,
              txMinHeight > 0 ? { minHeight: txMinHeight } : undefined,
            ]}
            value={nodesToMarkdown(nodes)}
            onChangeText={(t) => onTextChange(block.id, t)}
            onFocus={onFocus}
            onBlur={onBlur}
            onSelectionChange={handleSelectionChange}
            onContentSizeChange={(e) => {
              const h = e.nativeEvent.contentSize.height;
              if (h > 0) setTxMinHeight((prev) => Math.max(prev, h));
            }}
            multiline
            autoFocus
            placeholder={inlinePlaceholder(block.type)}
            placeholderTextColor={C.textMuted}
            scrollEnabled={false}
          />
        )}
        {isFocused && hasSelection && <FormatToolbar onFormat={applyFormat} />}
      </View>
    </Touchable>,
  );
});

// ── Style helpers for InlineBlock ─────────────────────────────────────────────

export function inlineTextStyle(type: string, props: Record<string, unknown>): object {
  switch (type) {
    case 'heading': {
      const level = (props.level as number) ?? 2;
      if (level === 1) return styles.blockH1;
      if (level === 2) return styles.blockH2;
      return styles.blockH3;
    }
    case 'quote':
      return styles.blockQuoteText;
    case 'callout':
      return styles.blockCalloutText;
    case 'bulletListItem':
    case 'numberedListItem':
    case 'checkListItem':
      return styles.blockListText;
    default:
      return styles.blockParagraph;
  }
}

export function inlineContainerStyle(type: string, _props: Record<string, unknown>): object {
  switch (type) {
    case 'heading':
      return styles.inlineHeadingWrap;
    case 'bulletListItem':
    case 'numberedListItem':
    case 'checkListItem':
      return styles.inlineListWrap;
    case 'quote':
      return styles.inlineQuoteWrap;
    case 'callout':
      return styles.inlineCalloutWrap;
    default:
      return styles.inlineParagraphWrap;
  }
}

export function inlinePlaceholder(type: string): string {
  switch (type) {
    case 'heading':
      return 'Heading…';
    case 'bulletListItem':
      return 'List item…';
    case 'numberedListItem':
      return 'List item…';
    case 'checkListItem':
      return 'To-do…';
    case 'quote':
      return 'Quote…';
    case 'callout':
      return 'Callout…';
    default:
      return '';
  }
}

// ── Read-only block renderer ──────────────────────────────────────────────────

export interface ReadOnlyBlockProps {
  block: BnBlock;
  index: number;
  blocks: BnBlock[];
  onSopLink: (sopId: string) => void;
}

export const ReadOnlyBlock = React.memo(function ReadOnlyBlock({
  block,
  index,
  blocks,
  onSopLink,
}: ReadOnlyBlockProps) {
  const { type, props, content, children: _children } = block;

  switch (type) {
    case 'paragraph': {
      const ns = content as BnInlineNode[];
      if (!ns.length) return <View style={styles.blockParagraphSpacer} />;
      return (
        <Text style={styles.blockParagraph}>
          <InlineContent nodes={ns} />
        </Text>
      );
    }
    case 'heading': {
      const level = (props.level as number) ?? 2;
      const ts = level === 1 ? styles.blockH1 : level === 2 ? styles.blockH2 : styles.blockH3;
      return (
        <Text style={[styles.blockHeading, ts]}>
          <InlineContent nodes={content as BnInlineNode[]} />
        </Text>
      );
    }
    case 'bulletListItem':
      return (
        <View style={styles.blockListRow}>
          <Text style={styles.blockBullet}>•</Text>
          <Text style={styles.blockListText}>
            <InlineContent nodes={content as BnInlineNode[]} />
          </Text>
        </View>
      );
    case 'numberedListItem': {
      let num = 1;
      for (let i = index - 1; i >= 0; i--) {
        if (blocks[i]?.type !== 'numberedListItem') break;
        num++;
      }
      return (
        <View style={styles.blockListRow}>
          <Text style={styles.blockNumber}>{num}.</Text>
          <Text style={styles.blockListText}>
            <InlineContent nodes={content as BnInlineNode[]} />
          </Text>
        </View>
      );
    }
    case 'checkListItem': {
      const checked = props.checked === true;
      return (
        <View style={styles.blockListRow}>
          <View style={[styles.checkbox, checked && styles.checkboxChecked]}>
            {checked && <Text style={styles.checkboxMark}>✓</Text>}
          </View>
          <Text style={[styles.blockListText, checked && styles.blockListTextChecked]}>
            <InlineContent nodes={content as BnInlineNode[]} />
          </Text>
        </View>
      );
    }
    case 'divider':
      return <View style={styles.blockDivider} />;
    case 'callout': {
      const emoji = (props.emoji as string) ?? '';
      return (
        <View
          style={[
            styles.blockCallout,
            { backgroundColor: calloutBg(props.backgroundColor as string | undefined) },
          ]}
        >
          {emoji ? <Text style={styles.blockCalloutEmoji}>{emoji}</Text> : null}
          <Text style={styles.blockCalloutText}>
            <InlineContent nodes={content as BnInlineNode[]} />
          </Text>
        </View>
      );
    }
    case 'quote':
      return (
        <View style={styles.blockQuote}>
          <Text style={styles.blockQuoteText}>
            <InlineContent nodes={content as BnInlineNode[]} />
          </Text>
        </View>
      );
    case 'codeBlock':
      return (
        <ScrollView horizontal showsHorizontalScrollIndicator style={styles.blockCodeScroll}>
          <Text style={styles.blockCode}>
            <InlineContent nodes={content as BnInlineNode[]} />
          </Text>
        </ScrollView>
      );
    case 'image': {
      const url = (props.url as string) ?? '';
      const caption = (props.caption as string) ?? '';
      const pct = parseImagePct(props.size as string | undefined);
      if (!url) return <MissingMedia label="Image unavailable — file too large to upload" />;
      return (
        <View style={styles.blockMedia}>
          <ResizableImage url={url} sizePct={pct} editable={false} />
          {caption ? <Text style={styles.blockCaption}>{caption}</Text> : null}
        </View>
      );
    }
    case 'video': {
      const url = (props.url as string) ?? '';
      const caption = (props.caption as string) ?? '';
      return (
        <View style={styles.blockMedia}>
          {url ? (
            Platform.OS === 'web' ? (
              <View style={{ borderRadius: 10, overflow: 'hidden' }}>{renderWebVideo(url)}</View>
            ) : (
              <Touchable
                style={styles.blockVideoPlaceholder}
                onPress={() => Linking.openURL(url).catch(() => undefined)}
              >
                <Text style={styles.blockVideoIcon}>▶</Text>
                <Text style={styles.blockVideoText}>Tap to open video</Text>
              </Touchable>
            )
          ) : (
            <MissingMedia label="Video unavailable" />
          )}
          {caption ? <Text style={styles.blockCaption}>{caption}</Text> : null}
        </View>
      );
    }
    case 'audio': {
      const url = (props.url as string) ?? '';
      if (!url) return <MissingMedia label="Audio unavailable" />;
      return (
        <View style={styles.blockMedia}>
          <Touchable
            style={styles.blockVideoPlaceholder}
            onPress={() => Linking.openURL(url).catch(() => undefined)}
          >
            <Text style={styles.blockVideoIcon}>♪</Text>
            <Text style={styles.blockVideoText}>Tap to open audio</Text>
          </Touchable>
        </View>
      );
    }
    case 'table': {
      const tc = content as BnTableContent;
      if (!tc?.rows?.length) return null;
      return (
        <ScrollView horizontal showsHorizontalScrollIndicator style={styles.blockTableScroll}>
          <View style={styles.blockTable}>
            {tc.rows.map((row, ri) => (
              <View key={ri} style={[styles.tableRow, ri === 0 && styles.tableHeaderRow]}>
                {row.cells.map((cell, ci) => (
                  <View
                    key={ci}
                    style={[
                      styles.tableCell,
                      ri === 0 && styles.tableHeaderCell,
                      ci === row.cells.length - 1 && styles.tableCellLast,
                    ]}
                  >
                    <Text style={[styles.tableCellText, ri === 0 && styles.tableHeaderText]}>
                      <InlineContent nodes={cell.content} />
                    </Text>
                  </View>
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
      );
    }
    case 'sop-link': {
      const targetId = props.sopId as string | null;
      const ns = content as BnInlineNode[];
      const label = ns.map((n) => (n.type === 'text' ? n.text : '')).join('') || 'Related SOP';
      return targetId ? (
        <Touchable style={styles.blockSopLink} onPress={() => onSopLink(targetId)}>
          <Text style={styles.blockSopLinkIcon}>↗</Text>
          <Text style={styles.blockSopLinkText}>{label}</Text>
        </Touchable>
      ) : (
        <View style={styles.blockSopLink}>
          <Text style={styles.blockSopLinkIcon}>↗</Text>
          <Text style={[styles.blockSopLinkText, { color: C.textMuted }]}>{label}</Text>
        </View>
      );
    }
    default:
      return null;
  }
});

// ── Inline content renderer ───────────────────────────────────────────────────

export function InlineContent({ nodes }: { nodes: BnInlineNode[] }) {
  if (!Array.isArray(nodes)) return null;
  return (
    <>
      {nodes.map((node, i) => {
        if (node.type === 'link') {
          return (
            <Text
              key={i}
              style={styles.inlineLink}
              onPress={() => Linking.openURL(node.href).catch(() => undefined)}
            >
              <InlineContent nodes={node.content} />
            </Text>
          );
        }
        const { text, styles: s } = node;
        const st = s ?? {};
        const ts: object[] = [];
        if (st.bold) ts.push(styles.inlineBold);
        if (st.italic) ts.push(styles.inlineItalic);
        if (st.underline) ts.push(styles.inlineUnderline);
        if (st.strikethrough) ts.push(styles.inlineStrikethrough);
        if (st.code) ts.push(styles.inlineCode);
        if (st.textColor && st.textColor !== 'default') ts.push({ color: st.textColor });
        if (st.backgroundColor && st.backgroundColor !== 'default')
          ts.push({ backgroundColor: highlightBg(st.backgroundColor) });
        if (ts.length === 0) return <Text key={i}>{text}</Text>;
        return (
          <Text key={i} style={ts}>
            {text}
          </Text>
        );
      })}
    </>
  );
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function MissingMedia({ label }: { label: string }) {
  return (
    <View style={styles.missingMedia}>
      <Text style={styles.missingMediaText}>{label}</Text>
    </View>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  inlineInput: {
    flex: 1,
    backgroundColor: 'transparent',
    paddingHorizontal: 4,
    paddingVertical: 0,
    borderWidth: 0,
    outlineWidth: 0,
  } as object,
  inlinePlaceholderText: { color: C.textMuted, fontStyle: 'italic' },

  blockH1: { fontSize: 20, fontFamily: FONT.extraBold, color: C.text, lineHeight: 26 },
  blockH2: { fontSize: 17, fontFamily: FONT.extraBold, color: C.text, lineHeight: 24 },
  blockH3: { fontSize: 15.5, fontFamily: FONT.extraBold, color: C.text, lineHeight: 22 },
  blockQuoteText: {
    fontSize: 15,
    color: C.textSub,
    fontFamily: FONT.regular,
    fontStyle: 'italic',
    lineHeight: 23,
  },
  blockCalloutText: {
    flex: 1,
    fontSize: 13.5,
    color: C.goldText,
    fontFamily: FONT.regular,
    lineHeight: 20,
  },
  blockListText: {
    flex: 1,
    fontSize: 14,
    color: C.textBody,
    fontFamily: FONT.regular,
    lineHeight: 21,
  },
  blockParagraph: {
    fontSize: 14,
    color: C.textBody,
    fontFamily: FONT.regular,
    lineHeight: 22,
    marginBottom: 8,
  },

  inlineHeadingWrap: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 2,
    marginTop: 6,
    borderRadius: 6,
    paddingVertical: 2,
  },
  inlineListWrap: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingLeft: 8,
    marginBottom: 2,
    borderRadius: 6,
    paddingVertical: 2,
  },
  inlineQuoteWrap: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    borderLeftWidth: 3,
    borderLeftColor: C.primary,
    paddingLeft: 12,
    marginBottom: 6,
    borderRadius: 6,
    paddingVertical: 2,
  },
  inlineCalloutWrap: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    borderRadius: 10,
    padding: 12,
    marginBottom: 6,
    gap: 8,
  },
  inlineParagraphWrap: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 2,
    borderRadius: 6,
    paddingVertical: 2,
  },

  // ── Resizable image (Notion-style drag handle) ────────────────────────────
  resizableImageContainer: { width: '100%' },
  resizableImageBox: {
    position: 'relative',
    alignSelf: 'flex-start',
    maxWidth: '100%',
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: C.track,
  },
  resizableImageFill: { width: '100%', height: '100%' },
  imageResizeHandle: {
    position: 'absolute',
    right: 0,
    top: 0,
    bottom: 0,
    width: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  imageResizeHandleGrip: {
    width: 4,
    height: 36,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.9)',
    borderWidth: 1,
    borderColor: 'rgba(32,38,31,0.2)',
  },

  // ── Format toolbar ────────────────────────────────────────────────────────
  formatToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 2,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 8,
    paddingHorizontal: 6,
    paddingVertical: 4,
    marginTop: 4,
  },
  fmtBtn: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 6,
    minWidth: 28,
    alignItems: 'center',
  },
  fmtBtnText: { fontSize: 13, color: C.text },
  fmtSep: { width: 1, height: 16, backgroundColor: C.border, marginHorizontal: 2 },
  colorRow: { flexDirection: 'row', gap: 6, paddingVertical: 4, paddingLeft: 2, flexWrap: 'wrap' },
  colorDot: {
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderColor: C.border,
  },

  // ── Colour picker panel ───────────────────────────────────────────────────
  colorPickerWrap: { paddingHorizontal: 16, paddingVertical: 12 },
  colorPickerSwatches: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 14 },
  colorPickerSwatch: {
    width: 36,
    height: 36,
    borderRadius: 8,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  colorPickerSwatchActive: { borderColor: C.primary, borderWidth: 2.5 },

  // ── Command palette ("/" menu) ────────────────────────────────────────────
  cmdBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  cmdSheet: {
    backgroundColor: C.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: 1,
    borderColor: C.border,
    paddingTop: 16,
    paddingBottom: 32,
    maxHeight: '65%',
  },
  cmdTitle: {
    fontSize: 12,
    letterSpacing: 1.5,
    textTransform: 'uppercase',
    color: C.textMuted,
    fontFamily: FONT.semiBold,
    textAlign: 'center',
    paddingBottom: 12,
    paddingHorizontal: 20,
  },
  cmdList: {},
  cmdEmpty: {
    fontSize: 14,
    color: C.textMuted,
    fontFamily: FONT.regular,
    textAlign: 'center',
    paddingVertical: 20,
  },
  cmdOption: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 13,
    gap: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.border,
  },
  cmdIcon: {
    width: 36,
    height: 36,
    borderRadius: 9,
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cmdIconText: { fontSize: 14, color: C.text, fontFamily: FONT.semiBold },
  cmdLabel: { fontSize: 15, color: C.text, fontFamily: FONT.medium },

  // ── Block handle ──────────────────────────────────────────────────────────
  blockHandle: {
    paddingHorizontal: 4,
    paddingVertical: 4,
    alignSelf: 'flex-start',
    justifyContent: 'center',
    marginRight: 3,
  },
  blockHandleDots: {
    width: 10,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 3,
    alignItems: 'center',
  },
  blockHandleDot: { width: 3, height: 3, borderRadius: 1.5, backgroundColor: C.textMuted },

  // ── Block menu popover (Notion-style) ─────────────────────────────────────
  popoverRoot: { flex: 1 },
  popover: {
    position: 'absolute',
    backgroundColor: C.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.border,
    paddingVertical: 6,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.16,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 10,
  },
  popoverTitle: {
    fontSize: 10.5,
    letterSpacing: 1.5,
    textTransform: 'uppercase',
    color: C.textMuted,
    fontFamily: FONT.bold,
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 6,
  },
  popoverOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  popoverOptionIcon: { width: 18, textAlign: 'center', fontSize: 13, color: C.textSub },
  popoverOptionLabel: { fontSize: 13.5, color: C.text, fontFamily: FONT.medium },
  popoverOptionActive: { backgroundColor: C.primaryMuted },
  popoverOptionLabelActive: { color: C.primary, fontFamily: FONT.semiBold },
  popoverDivider: { height: 1, backgroundColor: C.border, marginVertical: 4, marginHorizontal: 8 },
  popoverBackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingBottom: 4,
  },
  popoverBackBtn: { paddingRight: 10, paddingVertical: 4 },
  popoverBackText: { fontSize: 13, color: C.primary, fontFamily: FONT.medium },

  // ── Inline block wrappers ─────────────────────────────────────────────────
  blockWrapper: { position: 'relative' },
  blockHandleAbsolute: { position: 'absolute', left: -28, top: 2, zIndex: 10 },
  blockHandleHidden: { opacity: 0 },
  inlineBlockFocused: { backgroundColor: C.bg },
  inlineMediaBlock: { marginBottom: 8, borderRadius: 10, overflow: 'hidden' },
  inlineDividerWrap: { flexDirection: 'row', alignItems: 'center', marginVertical: 8 },

  inlineMediaControls: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
    padding: 8,
    alignItems: 'center',
  },
  inlineMediaBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  inlineMediaBtnText: { fontSize: 12, color: C.textSub, fontFamily: FONT.medium },
  editableMediaLabel: {
    fontSize: 12,
    color: C.textMuted,
    fontFamily: FONT.regular,
    fontStyle: 'italic',
    padding: 8,
  },

  // ── Read-only block types ─────────────────────────────────────────────────
  blockParagraphSpacer: { height: 10 },
  blockHeading: { marginTop: 10, marginBottom: 6 },

  blockListRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 9, marginBottom: 7 },
  blockBullet: {
    fontSize: 14,
    color: C.greenLabel,
    fontFamily: FONT.extraBold,
    lineHeight: 21,
    width: 16,
  },
  blockNumber: {
    fontSize: 14,
    color: C.greenLabel,
    fontFamily: FONT.extraBold,
    lineHeight: 21,
    minWidth: 22,
  },
  blockListTextChecked: { textDecorationLine: 'line-through', color: C.textMuted },

  checkbox: {
    width: 18,
    height: 18,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 3,
  },
  checkboxChecked: { backgroundColor: C.accent, borderColor: C.accent },
  checkboxMark: { fontSize: 11, color: '#fff', fontFamily: FONT.bold },

  blockDivider: { height: 1, backgroundColor: C.border, marginVertical: 14, flex: 1 },

  blockCallout: {
    flexDirection: 'row',
    gap: 9,
    alignItems: 'flex-start',
    borderRadius: 10,
    padding: 13,
    marginBottom: 10,
  },
  blockCalloutEmoji: { fontSize: 18 },

  blockQuote: { borderLeftWidth: 3, borderLeftColor: C.primary, paddingLeft: 14, marginBottom: 10 },

  blockCodeScroll: { marginBottom: 10 },
  blockCode: {
    fontSize: 13,
    color: C.greenLabel,
    fontFamily: 'monospace',
    backgroundColor: C.track,
    padding: 14,
    borderRadius: 8,
  },

  blockMedia: { marginBottom: 10 },
  blockCaption: {
    fontSize: 12,
    color: C.textMuted,
    fontFamily: FONT.regular,
    marginTop: 6,
    textAlign: 'center',
  },

  blockVideoPlaceholder: {
    width: '100%',
    height: 100,
    backgroundColor: C.track,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  blockVideoIcon: { fontSize: 28, color: C.primary },
  blockVideoText: { fontSize: 13, color: C.textSub, fontFamily: FONT.regular },

  blockTableScroll: { marginBottom: 10 },
  blockTable: { borderWidth: 1, borderColor: C.border, borderRadius: 8, overflow: 'hidden' },
  tableRow: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: C.border },
  tableHeaderRow: { backgroundColor: C.bg },
  tableCell: {
    minWidth: 100,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRightWidth: 1,
    borderRightColor: C.border,
  },
  tableCellLast: { borderRightWidth: 0 },
  tableHeaderCell: {},
  tableCellText: { fontSize: 13, color: C.text, fontFamily: FONT.regular },
  tableHeaderText: { fontSize: 13, color: C.textSub, fontFamily: FONT.semiBold },

  blockSopLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: C.primaryMuted,
    borderRadius: 10,
    padding: 14,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: C.borderBright,
  },
  blockSopLinkIcon: { fontSize: 16, color: C.primary },
  blockSopLinkText: { flex: 1, fontSize: 14, color: C.primary, fontFamily: FONT.semiBold },

  // Inline sop-link block in edit mode (controls overlaid on right)
  inlineSopLinkBlock: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: C.primaryMuted,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: C.borderBright,
  },

  missingMedia: {
    backgroundColor: C.bg,
    borderRadius: 10,
    padding: 14,
    marginBottom: 10,
    alignItems: 'center',
  },
  missingMediaText: {
    fontSize: 13,
    color: C.textMuted,
    fontFamily: FONT.regular,
    fontStyle: 'italic',
  },

  inlineBold: { fontFamily: FONT.bold },
  inlineItalic: { fontStyle: 'italic' },
  inlineUnderline: { textDecorationLine: 'underline' },
  inlineStrikethrough: { textDecorationLine: 'line-through' },
  inlineCode: {
    fontFamily: 'monospace',
    fontSize: 13,
    backgroundColor: C.track,
    color: C.greenLabel,
  },
  inlineLink: { color: C.primary, textDecorationLine: 'underline' },
});

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Platform } from 'react-native';
import { Touchable } from '../../../components/ui/Touchable';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import {
  InlineBlock,
  CommandPalette,
  type BlockCommand,
  makeBlock,
  blockText,
  continueType,
  parseMdNodes,
  nodesPlainText,
  charsFromNodes,
  charsToNodes,
  updateContentFromText,
} from '../../../components/editor/BlockEditor';
import { SopPickerModal } from '../../sop/SopViewerScreen';
import { uploadSopImage, uploadSopVideo } from '../../../services/sopService';
import { blocksToPlainText } from '../../../utils/blocksToText';
import { showAppAlert } from '../../../components/ui/AppAlert';
import type { BnBlock, BnInlineNode, BnInlineStyle } from '../../../types/sop';
import { C, FONT } from '../../../constants/theme';

// Soft, warn-only limit — purely to discourage abuse of these fields, not a
// hard block. See PHASE7_HANDOFF.md: user explicitly rejected a hard cap.
const SOFT_CHAR_LIMIT = 4000;

interface CommandPaletteState {
  blockId: string;
  searchTerm: string;
}

interface BlockFieldEditorProps {
  initialValue: BnBlock[];
  onChange: (blocks: BnBlock[]) => void;
  placeholder?: string;
}

// Embeddable block-based rich text field, built on the same InlineBlock /
// CommandPalette pieces SopViewerScreen.tsx uses — reused here rather than a
// second parallel editor (see PHASE7_HANDOFF.md). Deliberately uncontrolled
// after mount (no undo/redo, no autosave): the host (FieldEditor.tsx) treats
// `onChange` like a TextInput's onChangeText and owns the actual save/cancel
// flow via AdminEditPanel's existing Save button.
export function BlockFieldEditor({ initialValue, onChange, placeholder }: BlockFieldEditorProps) {
  const router = useRouter();
  const [content, setContent] = useState<BnBlock[]>(initialValue);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [commandPalette, setCommandPalette] = useState<CommandPaletteState | null>(null);
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [showSopPicker, setShowSopPicker] = useState(false);
  const [sopPickerTargetId, setSopPickerTargetId] = useState<string | null>(null);

  const contentRef = useRef<BnBlock[]>(initialValue);
  const ghostBlockIdRef = useRef<string | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const applyContent = useCallback((newContent: BnBlock[]) => {
    contentRef.current = newContent;
    setContent(newContent);
    onChangeRef.current(newContent);
  }, []);

  // Remove empty blocks that were created via the ghost button and abandoned
  // — mirrors SopViewerScreen.tsx's identical effect.
  useEffect(() => {
    const ghostId = ghostBlockIdRef.current;
    if (!ghostId || focusedId === ghostId) return;
    ghostBlockIdRef.current = null;
    const ghost = contentRef.current.find((b) => b.id === ghostId);
    if (ghost && blockText(ghost).trim() === '') {
      applyContent(contentRef.current.filter((b) => b.id !== ghostId));
    }
  }, [focusedId, applyContent]);

  const setBlock = useCallback(
    (id: string, updater: (b: BnBlock) => BnBlock) => {
      applyContent(contentRef.current.map((b) => (b.id === id ? updater(b) : b)));
    },
    [applyContent],
  );

  const insertAfter = useCallback(
    (afterId: string, newBlock: BnBlock) => {
      const prev = contentRef.current;
      const idx = prev.findIndex((b) => b.id === afterId);
      const next = [...prev];
      next.splice(idx === -1 ? next.length : idx + 1, 0, newBlock);
      applyContent(next);
      setTimeout(() => setFocusedId(newBlock.id), 60);
    },
    [applyContent],
  );

  const deleteBlock = useCallback(
    (id: string) => {
      applyContent(contentRef.current.filter((b) => b.id !== id));
      setTimeout(() => setFocusedId(null), 60);
    },
    [applyContent],
  );

  const handleBackspaceEmpty = useCallback(
    (id: string) => {
      const prev = contentRef.current;
      const idx = prev.findIndex((b) => b.id === id);
      if (idx === -1) return;
      applyContent(prev.filter((b) => b.id !== id));
      const focusId = idx > 0 ? prev[idx - 1]!.id : (prev[idx + 1]?.id ?? null);
      setTimeout(() => setFocusedId(focusId), 60);
    },
    [applyContent],
  );

  const handleMoveUp = useCallback(
    (id: string) => {
      const prev = contentRef.current;
      const idx = prev.findIndex((b) => b.id === id);
      if (idx <= 0) return;
      const next = [...prev];
      [next[idx - 1], next[idx]] = [next[idx]!, next[idx - 1]!];
      applyContent(next);
    },
    [applyContent],
  );

  const handleMoveDown = useCallback(
    (id: string) => {
      const prev = contentRef.current;
      const idx = prev.findIndex((b) => b.id === id);
      if (idx >= prev.length - 1) return;
      const next = [...prev];
      [next[idx + 1], next[idx]] = [next[idx]!, next[idx + 1]!];
      applyContent(next);
    },
    [applyContent],
  );

  const handleFormatChange = useCallback(
    (id: string, newNodes: BnInlineNode[]) => setBlock(id, (b) => ({ ...b, content: newNodes })),
    [setBlock],
  );

  const handleCalloutColorChange = useCallback(
    (id: string, colorKey: string) =>
      setBlock(id, (b) => ({
        ...b,
        props: { ...b.props, backgroundColor: colorKey === 'default' ? undefined : colorKey },
      })),
    [setBlock],
  );

  const handleChangeBlockType = useCallback(
    (id: string, type: string, extraProps?: Record<string, unknown>) =>
      setBlock(id, (b) => ({
        ...b,
        type,
        props: extraProps ?? {},
        content:
          type === 'divider'
            ? []
            : Array.isArray(b.content) && (b.content as BnInlineNode[]).length > 0
              ? b.content
              : [{ type: 'text', text: '', styles: {} as BnInlineStyle }],
      })),
    [setBlock],
  );

  const handleBlockTextColor = useCallback(
    (id: string, colorKey: string) =>
      setBlock(id, (b) => {
        if (!Array.isArray(b.content)) return b;
        const newContent = (b.content as BnInlineNode[]).map((n) =>
          n.type === 'text'
            ? {
                ...n,
                styles: { ...n.styles, textColor: colorKey === 'default' ? undefined : colorKey },
              }
            : n,
        );
        return { ...b, content: newContent };
      }),
    [setBlock],
  );

  const handleCalloutEmojiChange = useCallback(
    (id: string, emoji: string) => setBlock(id, (b) => ({ ...b, props: { ...b.props, emoji } })),
    [setBlock],
  );

  const handleImageSizeChange = useCallback(
    (id: string, size: string) => setBlock(id, (b) => ({ ...b, props: { ...b.props, size } })),
    [setBlock],
  );

  const handleVideoCaptionChange = useCallback(
    (id: string, caption: string) =>
      setBlock(id, (b) => ({ ...b, props: { ...b.props, caption } })),
    [setBlock],
  );

  const pickAndUploadImage = useCallback(
    async (afterBlockId: string) => {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        showAppAlert('Permission denied', 'Allow photo access in Settings.');
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.85,
        allowsEditing: true,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      if (!asset) return;
      const nb = makeBlock('image', { size: '100' });
      setUploadingId(nb.id);
      insertAfter(afterBlockId, nb);
      try {
        const url = await uploadSopImage(asset.uri);
        setBlock(nb.id, (b) => ({ ...b, props: { ...b.props, url, caption: '' } }));
      } catch (e) {
        showAppAlert('Upload failed', (e as Error).message);
        deleteBlock(nb.id);
      } finally {
        setUploadingId(null);
      }
    },
    [insertAfter, setBlock, deleteBlock],
  );

  const pickAndUploadVideo = useCallback(
    async (blockId: string) => {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        showAppAlert('Permission denied', 'Allow media access in Settings.');
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['videos'],
        quality: 1,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      if (!asset) return;
      setUploadingId(blockId);
      try {
        const url = await uploadSopVideo(asset.uri);
        setBlock(blockId, (b) => ({ ...b, props: { ...b.props, url, caption: '' } }));
      } catch (e) {
        showAppAlert('Upload failed', (e as Error).message);
      } finally {
        setUploadingId(null);
      }
    },
    [setBlock],
  );

  // Stable per-block callback cache — see SopViewerScreen.tsx for why this
  // matters (InlineBlock is React.memo'd).
  const focusHandlersRef = useRef<Map<string, () => void>>(new Map());
  const getFocusHandler = useCallback((id: string) => {
    let fn = focusHandlersRef.current.get(id);
    if (!fn) {
      fn = () => setFocusedId(id);
      focusHandlersRef.current.set(id, fn);
    }
    return fn;
  }, []);

  const blurHandlersRef = useRef<Map<string, () => void>>(new Map());
  const getBlurHandler = useCallback((id: string) => {
    let fn = blurHandlersRef.current.get(id);
    if (!fn) {
      fn = () => setTimeout(() => setFocusedId((cur) => (cur === id ? null : cur)), 160);
      blurHandlersRef.current.set(id, fn);
    }
    return fn;
  }, []);

  const pickImageHandlersRef = useRef<Map<string, () => void>>(new Map());
  const getPickImageHandler = useCallback(
    (id: string) => {
      let fn = pickImageHandlersRef.current.get(id);
      if (!fn) {
        fn = () => void pickAndUploadImage(id);
        pickImageHandlersRef.current.set(id, fn);
      }
      return fn;
    },
    [pickAndUploadImage],
  );

  const pickVideoHandlersRef = useRef<Map<string, () => void>>(new Map());
  const getPickVideoHandler = useCallback(
    (id: string) => {
      let fn = pickVideoHandlersRef.current.get(id);
      if (!fn) {
        fn = () => void pickAndUploadVideo(id);
        pickVideoHandlersRef.current.set(id, fn);
      }
      return fn;
    },
    [pickAndUploadVideo],
  );

  const handleSopLink = useCallback((sid: string) => router.push(`/sop/${sid}` as never), [router]);

  const handleMarkdownChange = useCallback(
    (blockId: string, mdText: string) => {
      if (mdText.startsWith('/') && !mdText.includes('\n')) {
        setCommandPalette({ blockId, searchTerm: mdText.slice(1) });
        setBlock(blockId, (b) => ({ ...b, content: [{ type: 'text', text: mdText, styles: {} }] }));
        return;
      }
      if (commandPalette?.blockId === blockId && !mdText.startsWith('/')) setCommandPalette(null);
      if (Platform.OS !== 'web') {
        const nlIdx = mdText.indexOf('\n');
        if (nlIdx !== -1) {
          const beforeMd = mdText.slice(0, nlIdx);
          const afterMd = mdText.slice(nlIdx + 1);
          const blk = contentRef.current.find((b) => b.id === blockId);
          const nb = makeBlock(continueType(blk?.type ?? 'paragraph'));
          nb.content = parseMdNodes(afterMd);
          setBlock(blockId, (b) => ({ ...b, content: parseMdNodes(beforeMd) }));
          insertAfter(blockId, nb);
          return;
        }
      }
      setBlock(blockId, (b) => ({ ...b, content: parseMdNodes(mdText) }));
    },
    [commandPalette, setBlock, insertAfter],
  );

  const handlePlainTextChange = useCallback(
    (blockId: string, newText: string) => {
      if (newText.startsWith('/') && !newText.includes('\n')) {
        setCommandPalette({ blockId, searchTerm: newText.slice(1) });
        setBlock(blockId, (b) => ({
          ...b,
          content: [{ type: 'text', text: newText, styles: {} }],
        }));
        return;
      }
      if (commandPalette?.blockId === blockId && !newText.startsWith('/')) setCommandPalette(null);
      setBlock(blockId, (b) => {
        const oldNodes = Array.isArray(b.content) ? (b.content as BnInlineNode[]) : [];
        return {
          ...b,
          content: updateContentFromText(oldNodes, nodesPlainText(oldNodes), newText),
        };
      });
    },
    [commandPalette, setBlock],
  );

  const handleEnterKey = useCallback(
    (blockId: string, cursorPos: number) => {
      const blk = contentRef.current.find((b) => b.id === blockId);
      if (!blk) return;
      const chars = charsFromNodes(
        Array.isArray(blk.content) ? (blk.content as BnInlineNode[]) : [],
      );
      const nb = makeBlock(continueType(blk.type));
      nb.content = charsToNodes(chars.slice(cursorPos));
      setBlock(blockId, (b) => ({ ...b, content: charsToNodes(chars.slice(0, cursorPos)) }));
      insertAfter(blockId, nb);
      setTimeout(() => setFocusedId(nb.id), 60);
    },
    [setBlock, insertAfter],
  );

  const applyCommand = useCallback(
    (cmd: BlockCommand, blockId: string) => {
      if (cmd.type === 'image') {
        setCommandPalette(null);
        setBlock(blockId, (b) => ({ ...b, content: [{ type: 'text', text: '', styles: {} }] }));
        void pickAndUploadImage(blockId);
        return;
      }
      if (cmd.type === 'video') {
        setBlock(blockId, () => makeBlock('video', {}));
        setCommandPalette(null);
        setTimeout(() => setFocusedId(blockId), 60);
        void pickAndUploadVideo(blockId);
        return;
      }
      if (cmd.type === 'sop-link') {
        setCommandPalette(null);
        setBlock(blockId, (b) => ({ ...b, content: [{ type: 'text', text: '', styles: {} }] }));
        setSopPickerTargetId(blockId);
        setShowSopPicker(true);
        return;
      }
      if (cmd.type === 'divider') {
        setBlock(blockId, () => makeBlock('divider'));
        setCommandPalette(null);
        return;
      }
      setBlock(blockId, (b) => ({
        ...b,
        type: cmd.type,
        props: cmd.props ?? {},
        content: [{ type: 'text', text: '', styles: {} }],
      }));
      setCommandPalette(null);
      setTimeout(() => setFocusedId(blockId), 60);
    },
    [setBlock, pickAndUploadImage, pickAndUploadVideo],
  );

  const handleSopSelect = useCallback(
    (selectedSopId: string, selectedSopTitle: string) => {
      const targetId = sopPickerTargetId;
      setShowSopPicker(false);
      setSopPickerTargetId(null);
      if (!targetId) return;
      setBlock(targetId, (b) => ({
        ...b,
        type: 'sop-link',
        props: { sopId: selectedSopId, notionPageId: null },
        content: [{ type: 'text', text: selectedSopTitle, styles: {} }],
      }));
    },
    [sopPickerTargetId, setBlock],
  );

  const charCount = blocksToPlainText(content).length;
  const overLimit = charCount > SOFT_CHAR_LIMIT;

  return (
    <View style={styles.root}>
      {content.map((block, idx) => (
        <View key={block.id}>
          <InlineBlock
            block={block}
            isFocused={focusedId === block.id}
            isFirst={idx === 0}
            isLast={idx === content.length - 1}
            isUploading={uploadingId === block.id}
            listIndex={
              block.type === 'numberedListItem'
                ? (() => {
                    let n = 1;
                    for (let i = idx - 1; i >= 0; i--) {
                      if (content[i]?.type !== 'numberedListItem') break;
                      n++;
                    }
                    return n;
                  })()
                : undefined
            }
            onFocus={getFocusHandler(block.id)}
            onBlur={getBlurHandler(block.id)}
            onTextChange={handleMarkdownChange}
            onPlainTextChange={handlePlainTextChange}
            onFormatChange={handleFormatChange}
            onCalloutColorChange={handleCalloutColorChange}
            onCalloutEmojiChange={handleCalloutEmojiChange}
            onImageSizeChange={handleImageSizeChange}
            onVideoCaptionChange={handleVideoCaptionChange}
            onDelete={deleteBlock}
            onBackspaceEmpty={handleBackspaceEmpty}
            onMoveUp={handleMoveUp}
            onMoveDown={handleMoveDown}
            onChangeType={handleChangeBlockType}
            onBlockTextColor={handleBlockTextColor}
            onPickImage={getPickImageHandler(block.id)}
            onPickVideo={getPickVideoHandler(block.id)}
            onSopLink={handleSopLink}
            onEnterKey={handleEnterKey}
          />
        </View>
      ))}

      <Touchable
        style={styles.ghostBlock}
        activeOpacity={0.5}
        onPress={() => {
          const nb = makeBlock('paragraph');
          ghostBlockIdRef.current = nb.id;
          applyContent([...contentRef.current, nb]);
          setFocusedId(nb.id);
        }}
      >
        <Text style={styles.ghostBlockText}>
          {placeholder ?? 'Enter text or click "/" for commands…'}
        </Text>
      </Touchable>

      {overLimit && (
        <Text style={styles.charWarning}>
          {charCount.toLocaleString()} characters — consider trimming for readability
        </Text>
      )}

      {commandPalette && (
        <CommandPalette
          searchTerm={commandPalette.searchTerm}
          onSelect={(cmd) => applyCommand(cmd, commandPalette.blockId)}
          onDismiss={() => setCommandPalette(null)}
        />
      )}

      <SopPickerModal
        visible={showSopPicker}
        onSelect={handleSopSelect}
        onClose={() => {
          setShowSopPicker(false);
          setSopPickerTargetId(null);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  ghostBlock: { paddingVertical: 10, paddingHorizontal: 4 },
  ghostBlockText: {
    fontSize: 14,
    color: C.textMuted,
    fontFamily: FONT.regular,
    fontStyle: 'italic',
  },
  charWarning: {
    fontSize: 11,
    color: C.goldText,
    fontFamily: FONT.medium,
    marginTop: 4,
    paddingHorizontal: 4,
  },
});

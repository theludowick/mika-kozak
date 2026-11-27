import React, { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TextInput,
  Pressable,
  ActivityIndicator,
  Modal,
  Platform,
  useWindowDimensions,
  FlatList,
} from 'react-native';
import { Touchable } from '../../components/ui/Touchable';
import * as ImagePicker from 'expo-image-picker';
import { useRouter, useNavigation, Stack } from 'expo-router';
import {
  InlineBlock,
  ReadOnlyBlock,
  CommandPalette,
  BlockCommand,
  makeBlock,
  blockText,
  continueType,
  parseMdNodes,
  nodesPlainText,
  charsFromNodes,
  charsToNodes,
  updateContentFromText,
} from '../../components/editor/BlockEditor';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { HeaderBackButton } =
  require('expo-router/build/react-navigation/elements/index') as typeof import('expo-router/build/react-navigation/elements/index');
import {
  useSopVersionStubs,
  useSopVersion,
  useUpdateSopContent,
  uploadSopImage,
  uploadSopVideo,
  useAllSops,
} from '../../services/sopService';
import { useAuth } from '../auth/AuthContext';
import { refreshTrainingContent } from '../../services/trainingContentService';
import { useLocation } from '../../contexts/LocationContext';
import type { BnBlock, BnInlineNode, BnInlineStyle } from '../../types/sop';
import { C, FONT } from '../../constants/theme';
import { showAppAlert } from '../../components/ui/AppAlert';
import { EditHistoryModal } from '../../components/ui/EditHistoryModal';
import { useEditLock } from '../../services/editLockService';
import { QuizQuestionsPanel } from '../quiz/admin/QuizQuestionsPanel';
import { useRecentPicksPersistence } from 'rn-emoji-keyboard';
import AsyncStorage from '@react-native-async-storage/async-storage';

// ── Types ─────────────────────────────────────────────────────────────────────

interface SopViewerScreenProps {
  sopId: string;
  sopTitle: string;
  location: string;
  /** When provided (admin edit route), skip stub fetch and use this version directly */
  versionId?: string;
}

interface CommandPaletteState {
  blockId: string;
  searchTerm: string;
}

// ── Constants ─────────────────────────────────────────────────────────────────

const HISTORY_MAX = 20;

// ── Main component ────────────────────────────────────────────────────────────

export function SopViewerScreen({
  sopId,
  sopTitle,
  location,
  versionId: forcedVersionId,
}: SopViewerScreenProps) {
  useRecentPicksPersistence({
    initialization: async () => {
      try {
        const stored = await AsyncStorage.getItem('sop:emojiRecents');
        return stored ? JSON.parse(stored) : [];
      } catch {
        return [];
      }
    },
    onStateChange: async (state) => {
      try {
        await AsyncStorage.setItem('sop:emojiRecents', JSON.stringify(state));
      } catch {}
    },
  });

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const style = document.createElement('style');
    style.textContent = [
      'textarea { outline: none !important; box-shadow: none !important; }',
      'textarea:focus { outline: none !important; box-shadow: none !important; }',
      '[role="button"]:focus { outline: none !important; box-shadow: none !important; }',
    ].join('\n');
    document.head.appendChild(style);
    return () => {
      style.parentNode?.removeChild(style);
    };
  }, []);

  const { isAdmin } = useAuth();
  const { position, allPositions } = useLocation();
  const router = useRouter();
  const navigation = useNavigation();
  const { width: windowWidth } = useWindowDimensions();
  const isWideWeb = Platform.OS === 'web' && windowWidth > 900;

  // When forcedVersionId is set (admin edit route): skip stub fetch entirely
  // When staff: filter stubs by their position to get the one matching version
  const stubPosition = isAdmin ? undefined : position || undefined;
  const { data: stubs, isLoading: stubsLoading } = useSopVersionStubs(
    sopId,
    location,
    stubPosition,
    { enabled: !forcedVersionId },
  );
  const [activeVersionId, setActiveVersionId] = useState<string | null>(null);
  const resolvedVersionId = forcedVersionId ?? activeVersionId ?? stubs?.[0]?.versionId ?? null;
  const { data: version, isLoading: versionLoading } = useSopVersion(resolvedVersionId);

  // Presence-based edit lock (migration 027) — only admins ever edit content,
  // so this only matters for isAdmin. A second admin who doesn't hold the
  // lock falls back to the read-only block renderer, same as a staff viewer.
  const {
    acquired: hasEditLock,
    lockedByName,
    release: releaseEditLock,
  } = useEditLock('sop_version', resolvedVersionId, isAdmin);
  const canEditContent = isAdmin && hasEditLock;

  const [content, setContent] = useState<BnBlock[]>([]);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [commandPalette, setCommandPalette] = useState<CommandPaletteState | null>(null);
  const [showSopPicker, setShowSopPicker] = useState(false);
  const [sopPickerTargetId, setSopPickerTargetId] = useState<string | null>(null);
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [savingState, setSavingState] = useState<'idle' | 'saving' | 'saved'>('idle');

  const [searchOpen, setSearchOpen] = useState(false);
  const [quizPanelOpen, setQuizPanelOpen] = useState(false);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchMatchIndex, setSearchMatchIndex] = useState(0);
  const [zoomPct, setZoomPct] = useState(100);
  const [highlightedBlockId, setHighlightedBlockId] = useState<string | null>(null);

  const contentRef = useRef<BnBlock[]>([]);
  const historyRef = useRef<BnBlock[][]>([]);
  const historyIdxRef = useRef(0);
  const historyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ghostBlockIdRef = useRef<string | null>(null);
  const scrollViewRef = useRef<ScrollView>(null);
  const blockYRef = useRef<Record<string, number>>({});
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSaveRef = useRef<BnBlock[] | null>(null);

  const updateContentMut = useUpdateSopContent();
  // SOP versions saved during this visit. Auto-save fires every few seconds
  // while typing, so training content is refreshed once, on leaving.
  const editedVersionsRef = useRef<Set<string>>(new Set());
  const { company: activeCompany } = useAuth();
  useEffect(() => {
    const edited = editedVersionsRef.current;
    return () => {
      if (!activeCompany || edited.size === 0) return;
      void refreshTrainingContent(
        activeCompany.id,
        [...edited].map((id) => ({ type: 'sop' as const, id })),
      ).catch(() => {});
    };
  }, [activeCompany]);

  useEffect(() => {
    if (version) {
      const initial = version.content;
      contentRef.current = initial;
      setContent(initial);
      historyRef.current = [JSON.parse(JSON.stringify(initial)) as BnBlock[]];
      historyIdxRef.current = 0;
      setCanUndo(false);
      setCanRedo(false);
      setSavingState('idle');
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      if (historyTimerRef.current) clearTimeout(historyTimerRef.current);
      pendingSaveRef.current = null;
    }
  }, [version?.id]);

  // ── Auto-save ───────────────────────────────────────────────────────────────

  // Saves whatever content is pending immediately, bypassing the debounce
  // timer — used when navigating away from the version being edited so an
  // in-flight edit is never silently dropped.
  const flushSave = useCallback(async () => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const blocks = pendingSaveRef.current;
    if (!blocks || !resolvedVersionId) return;
    pendingSaveRef.current = null;
    setSavingState('saving');
    try {
      await updateContentMut.mutateAsync({ versionId: resolvedVersionId, content: blocks });
      editedVersionsRef.current.add(resolvedVersionId);
      setSavingState('saved');
      setTimeout(() => setSavingState('idle'), 2000);
    } catch (e) {
      showAppAlert('Auto-save failed', (e as Error).message);
      setSavingState('idle');
    }
  }, [resolvedVersionId, updateContentMut]);

  const triggerSave = useCallback(
    (blocks: BnBlock[], delay = 1500) => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      pendingSaveRef.current = blocks;
      setSavingState('idle');
      saveTimerRef.current = setTimeout(() => {
        void flushSave();
      }, delay);
    },
    [flushSave],
  );

  const switchVersion = useCallback(
    (versionId: string) => {
      if (historyTimerRef.current) clearTimeout(historyTimerRef.current);
      void flushSave().then(() => setActiveVersionId(versionId));
    },
    [flushSave],
  );

  // ── Undo / Redo ─────────────────────────────────────────────────────────────

  const applyContent = useCallback(
    (newContent: BnBlock[], isStructural = false) => {
      contentRef.current = newContent;
      setContent(newContent);

      const doHistory = () => {
        const idx = historyIdxRef.current;
        const hist = historyRef.current.slice(0, idx + 1);
        hist.push(JSON.parse(JSON.stringify(newContent)) as BnBlock[]);
        if (hist.length > HISTORY_MAX) hist.splice(0, hist.length - HISTORY_MAX);
        historyRef.current = hist;
        historyIdxRef.current = hist.length - 1;
        setCanUndo(hist.length > 1);
        setCanRedo(false);
      };

      if (isStructural) {
        if (historyTimerRef.current) clearTimeout(historyTimerRef.current);
        doHistory();
      } else {
        if (historyTimerRef.current) clearTimeout(historyTimerRef.current);
        historyTimerRef.current = setTimeout(doHistory, 800);
      }

      triggerSave(newContent);
    },
    [triggerSave],
  );

  const handleUndo = useCallback(() => {
    const idx = historyIdxRef.current;
    if (idx <= 0) return;
    const newIdx = idx - 1;
    historyIdxRef.current = newIdx;
    const prev = historyRef.current[newIdx]!;
    contentRef.current = prev;
    setContent(prev);
    setCanUndo(newIdx > 0);
    setCanRedo(true);
    triggerSave(prev, 600);
  }, [triggerSave]);

  const handleRedo = useCallback(() => {
    const idx = historyIdxRef.current;
    if (idx >= historyRef.current.length - 1) return;
    const newIdx = idx + 1;
    historyIdxRef.current = newIdx;
    const next = historyRef.current[newIdx]!;
    contentRef.current = next;
    setContent(next);
    setCanUndo(true);
    setCanRedo(newIdx < historyRef.current.length - 1);
    triggerSave(next, 600);
  }, [triggerSave]);

  // ── Find-in-page search ─────────────────────────────────────────────────────

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [] as string[];
    return content.filter((b) => blockText(b).toLowerCase().includes(q)).map((b) => b.id);
  }, [content, searchQuery]);

  const scrollToMatch = useCallback(
    (index: number) => {
      const id = searchMatches[index];
      if (!id) return;
      const y = blockYRef.current[id];
      if (y != null) scrollViewRef.current?.scrollTo({ y: Math.max(0, y - 100), animated: true });
      setHighlightedBlockId(id);
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = setTimeout(() => setHighlightedBlockId(null), 1400);
    },
    [searchMatches],
  );

  useEffect(() => {
    if (searchMatches.length > 0) {
      setSearchMatchIndex(0);
      scrollToMatch(0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery]);

  const goToNextMatch = useCallback(() => {
    if (!searchMatches.length) return;
    const next = (searchMatchIndex + 1) % searchMatches.length;
    setSearchMatchIndex(next);
    scrollToMatch(next);
  }, [searchMatches, searchMatchIndex, scrollToMatch]);

  const goToPrevMatch = useCallback(() => {
    if (!searchMatches.length) return;
    const prev = (searchMatchIndex - 1 + searchMatches.length) % searchMatches.length;
    setSearchMatchIndex(prev);
    scrollToMatch(prev);
  }, [searchMatches, searchMatchIndex, scrollToMatch]);

  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    setSearchQuery('');
    setHighlightedBlockId(null);
  }, []);

  // Remove empty blocks that were created via the ghost button and abandoned
  useEffect(() => {
    const ghostId = ghostBlockIdRef.current;
    if (!ghostId || focusedId === ghostId) return;
    ghostBlockIdRef.current = null;
    const ghost = contentRef.current.find((b) => b.id === ghostId);
    if (ghost && blockText(ghost).trim() === '') {
      const cleaned = contentRef.current.filter((b) => b.id !== ghostId);
      applyContent(cleaned, true);
    }
  }, [focusedId, applyContent]);

  // ── Mutation helpers ────────────────────────────────────────────────────────

  const setBlock = useCallback(
    (id: string, updater: (b: BnBlock) => BnBlock, structural = false) => {
      const newContent = contentRef.current.map((b) => (b.id === id ? updater(b) : b));
      applyContent(newContent, structural);
    },
    [applyContent],
  );

  const insertAfter = useCallback(
    (afterId: string, newBlock: BnBlock) => {
      const prev = contentRef.current;
      const idx = prev.findIndex((b) => b.id === afterId);
      const next = [...prev];
      next.splice(idx === -1 ? next.length : idx + 1, 0, newBlock);
      applyContent(next, true);
      setTimeout(() => setFocusedId(newBlock.id), 60);
    },
    [applyContent],
  );

  const deleteBlock = useCallback(
    (id: string) => {
      const prev = contentRef.current;
      const next = prev.filter((b) => b.id !== id);
      applyContent(next, true);
      setTimeout(() => setFocusedId(null), 60);
    },
    [applyContent],
  );

  // Backspace inside an empty block (Notion-style): delete it and move focus
  // to the previous block (or the next one, if it was first).
  const handleBackspaceEmpty = useCallback(
    (id: string) => {
      const prev = contentRef.current;
      const idx = prev.findIndex((b) => b.id === id);
      if (idx === -1) return;
      const next = prev.filter((b) => b.id !== id);
      applyContent(next, true);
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
      applyContent(next, true);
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
      applyContent(next, true);
    },
    [applyContent],
  );

  const handleFormatChange = useCallback(
    (id: string, newNodes: BnInlineNode[]) => {
      setBlock(id, (b) => ({ ...b, content: newNodes }));
    },
    [setBlock],
  );

  const handleCalloutColorChange = useCallback(
    (id: string, colorKey: string) => {
      setBlock(
        id,
        (b) => ({
          ...b,
          props: { ...b.props, backgroundColor: colorKey === 'default' ? undefined : colorKey },
        }),
        true,
      );
    },
    [setBlock],
  );

  const handleChangeBlockType = useCallback(
    (id: string, type: string, extraProps?: Record<string, unknown>) => {
      setBlock(
        id,
        (b) => ({
          ...b,
          type,
          props: extraProps ?? {},
          content:
            type === 'divider'
              ? []
              : Array.isArray(b.content) && (b.content as BnInlineNode[]).length > 0
                ? b.content
                : [{ type: 'text', text: '', styles: {} as BnInlineStyle }],
        }),
        true,
      );
    },
    [setBlock],
  );

  const handleBlockTextColor = useCallback(
    (id: string, colorKey: string) => {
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
      });
    },
    [setBlock],
  );

  const handleCalloutEmojiChange = useCallback(
    (id: string, emoji: string) => {
      setBlock(id, (b) => ({ ...b, props: { ...b.props, emoji } }), true);
    },
    [setBlock],
  );

  const handleImageSizeChange = useCallback(
    (id: string, size: string) => {
      setBlock(id, (b) => ({ ...b, props: { ...b.props, size } }), true);
    },
    [setBlock],
  );

  const handleVideoCaptionChange = useCallback(
    (id: string, caption: string) => {
      setBlock(id, (b) => ({ ...b, props: { ...b.props, caption } }), true);
    },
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
        // Nearest preceding heading gives the caption prompt "which section
        // of this SOP is this image in" context, instead of a bare image.
        let heading: string | undefined;
        for (const b of contentRef.current) {
          if (b.id === afterBlockId) break;
          if (b.type === 'heading') {
            const t = blockText(b).trim();
            if (t) heading = t;
          }
        }
        const url = await uploadSopImage(asset.uri, { sopTitle, heading });
        setBlock(nb.id, (b) => ({ ...b, props: { ...b.props, url, caption: '' } }));
      } catch (e) {
        showAppAlert('Upload failed', (e as Error).message);
        deleteBlock(nb.id);
      } finally {
        setUploadingId(null);
      }
    },
    [insertAfter, setBlock, deleteBlock, sopTitle],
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

  // Stable per-block callback cache: InlineBlock is React.memo'd so unrelated
  // blocks skip re-render on every keystroke, but that only holds if the
  // callback props they receive keep the same reference across renders. A
  // fresh `() => fn(block.id)` arrow per block per render (as this used to be
  // inline in the .map() below) would defeat the memo for every block, not
  // just the one being edited. Each getter below hands out one closure per
  // block id, created once and reused for the block's lifetime.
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
      fn = () => {
        setTimeout(() => setFocusedId((cur) => (cur === id ? null : cur)), 160);
      };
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

  // Web WYSIWYG path: text arrives as plain text (no markdown markers).
  // Existing styles survive edits via the char-level diff.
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

  // cursorPos is a plain-text offset (web contentEditable). Splitting at the
  // char level preserves styles on both sides of the split.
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
        setBlock(blockId, () => makeBlock('video', {}), true);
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
        setBlock(blockId, () => makeBlock('divider'), true);
        setCommandPalette(null);
        return;
      }
      setBlock(
        blockId,
        (b) => ({
          ...b,
          type: cmd.type,
          props: cmd.props ?? {},
          content: [{ type: 'text', text: '', styles: {} }],
        }),
        true,
      );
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
      setBlock(
        targetId,
        (b) => ({
          ...b,
          type: 'sop-link',
          props: { sopId: selectedSopId, notionPageId: null },
          content: [{ type: 'text', text: selectedSopTitle, styles: {} }],
        }),
        true,
      );
    },
    [sopPickerTargetId, setBlock],
  );

  // ── Render ──────────────────────────────────────────────────────────────────

  if (!forcedVersionId && stubsLoading)
    return (
      <View style={styles.center}>
        <ActivityIndicator color={C.primary} />
      </View>
    );

  if (!forcedVersionId && (!stubs || stubs.length === 0)) {
    return (
      <View style={styles.center}>
        <Text style={styles.emptyText}>No version available at this location.</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {!forcedVersionId && stubs && stubs.length > 1 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.versionTabs}
        >
          {stubs.map((stub) => {
            const isActive = (activeVersionId ?? stubs[0]?.versionId) === stub.versionId;
            return (
              <Touchable
                key={stub.versionId}
                style={[styles.versionTab, isActive && styles.versionTabActive]}
                onPress={() => switchVersion(stub.versionId)}
              >
                <Text style={[styles.versionTabText, isActive && styles.versionTabTextActive]}>
                  {stub.versionName || stub.positionLabel}
                </Text>
                {stub.positionLabel !== 'all' && (
                  <Text style={styles.versionTabBadge}>
                    {allPositions.find((p) => p.code === stub.positionLabel)?.name ??
                      stub.positionLabel}
                  </Text>
                )}
              </Touchable>
            );
          })}
        </ScrollView>
      )}

      <Stack.Screen
        options={{
          headerTitle: '',
          headerLeft: () => (
            <HeaderBackButton
              onPress={() => {
                // Await the release before navigating — the automatic
                // blur-triggered release in useEditLock is fire-and-forget
                // and can lose the race against the navigation tearing the
                // screen down before the request lands.
                const leave = () =>
                  navigation.canGoBack() ? router.back() : router.replace('/sop');
                if (hasEditLock) {
                  void releaseEditLock().finally(leave);
                } else {
                  leave();
                }
              }}
              tintColor={C.text}
              label=""
            />
          ),
          headerRight: () => (
            <View style={styles.headerToolbarRow}>
              {canEditContent && savingState === 'saving' && (
                <ActivityIndicator size="small" color={C.primary} style={styles.saveSpinner} />
              )}
              {canEditContent && savingState === 'saved' && (
                <Text style={styles.saveStatusText}>Saved</Text>
              )}
              {isAdmin && !hasEditLock && !!lockedByName && (
                <Text style={styles.saveStatusText}>{lockedByName} is editing</Text>
              )}
              {isAdmin && (
                <Touchable
                  feedback="tint"
                  style={styles.quizToolbarBtn}
                  onPress={() => setQuizPanelOpen(true)}
                >
                  <Text style={styles.quizToolbarBtnText}>Quiz</Text>
                </Touchable>
              )}
              {isAdmin && (
                <Touchable
                  feedback="tint"
                  style={styles.quizToolbarBtn}
                  onPress={() => setHistoryModalOpen(true)}
                >
                  <Text style={styles.quizToolbarBtnText}>History</Text>
                </Touchable>
              )}
              <View style={styles.toolbarPill}>
                {canEditContent && (
                  <ToolbarIconBtn icon="undo" disabled={!canUndo} onPress={handleUndo} />
                )}
                {canEditContent && (
                  <ToolbarIconBtn icon="redo" disabled={!canRedo} onPress={handleRedo} />
                )}
                <ToolbarIconBtn
                  icon="search"
                  active={searchOpen}
                  onPress={() =>
                    setSearchOpen((v) => {
                      if (v) closeSearch();
                      return !v;
                    })
                  }
                />
                {Platform.OS === 'web' && <ZoomControl value={zoomPct} onChange={setZoomPct} />}
              </View>
            </View>
          ),
        }}
      />

      {searchOpen && (
        <View style={styles.searchBar}>
          <TextInput
            autoFocus
            style={styles.searchInput}
            placeholder="Find in this SOP…"
            placeholderTextColor={C.textMuted}
            value={searchQuery}
            onChangeText={setSearchQuery}
            onSubmitEditing={goToNextMatch}
            returnKeyType="search"
          />
          <Text style={styles.searchCount}>
            {searchMatches.length ? `${searchMatchIndex + 1}/${searchMatches.length}` : '0/0'}
          </Text>
          <Touchable
            onPress={goToPrevMatch}
            disabled={!searchMatches.length}
            style={styles.searchNavBtn}
          >
            <Text
              style={[styles.searchNavIcon, !searchMatches.length && styles.searchNavIconDisabled]}
            >
              ↑
            </Text>
          </Touchable>
          <Touchable
            onPress={goToNextMatch}
            disabled={!searchMatches.length}
            style={styles.searchNavBtn}
          >
            <Text
              style={[styles.searchNavIcon, !searchMatches.length && styles.searchNavIconDisabled]}
            >
              ↓
            </Text>
          </Touchable>
          <Touchable onPress={closeSearch} style={styles.searchNavBtn}>
            <Text style={styles.searchNavIcon}>✕</Text>
          </Touchable>
        </View>
      )}

      {versionLoading ? (
        <View style={styles.center}>
          <ActivityIndicator color={C.primary} />
        </View>
      ) : (
        <ScrollView
          ref={scrollViewRef}
          style={styles.scroll}
          contentContainerStyle={{ flexGrow: 1 }}
          keyboardShouldPersistTaps="handled"
        >
          {/* Tapping the background (margins, title, gaps) deselects blocks */}
          <Pressable
            style={[
              styles.scrollContent,
              isWideWeb && styles.scrollContentWeb,
              Platform.OS === 'web' ? ({ zoom: `${zoomPct}%` } as object) : null,
            ]}
            onPress={() => {
              setFocusedId(null);
              setCommandPalette(null);
            }}
          >
            {/* H0 page title */}
            <Text style={styles.sopH0Title}>{sopTitle}</Text>

            {content.map((block, idx) => {
              let listIndex = 1;
              if (block.type === 'numberedListItem') {
                for (let i = idx - 1; i >= 0; i--) {
                  if (content[i]?.type !== 'numberedListItem') break;
                  listIndex++;
                }
              }
              return (
                <View
                  key={block.id}
                  onLayout={(e) => {
                    blockYRef.current[block.id] = e.nativeEvent.layout.y;
                  }}
                  style={highlightedBlockId === block.id ? styles.searchHighlight : undefined}
                >
                  {canEditContent ? (
                    <InlineBlock
                      block={block}
                      isFocused={focusedId === block.id}
                      isFirst={idx === 0}
                      isLast={idx === content.length - 1}
                      isUploading={uploadingId === block.id}
                      listIndex={block.type === 'numberedListItem' ? listIndex : undefined}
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
                  ) : (
                    <ReadOnlyBlock
                      block={block}
                      index={idx}
                      blocks={content}
                      onSopLink={handleSopLink}
                    />
                  )}
                </View>
              );
            })}

            {content.length === 0 && !canEditContent && (
              <Text style={styles.emptyText}>This SOP has no content yet.</Text>
            )}

            {/* Always-visible ghost block — creates a new paragraph on tap */}
            {canEditContent && (
              <Touchable
                style={styles.ghostBlock}
                activeOpacity={0.5}
                onPress={() => {
                  const nb = makeBlock('paragraph');
                  ghostBlockIdRef.current = nb.id;
                  const next = [...contentRef.current, nb];
                  applyContent(next, true);
                  setFocusedId(nb.id);
                }}
              >
                <Text style={styles.ghostBlockText}>Enter text or click "/" for commands…</Text>
              </Touchable>
            )}
          </Pressable>
        </ScrollView>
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

      {resolvedVersionId && (
        <QuizQuestionsPanel
          visible={quizPanelOpen}
          sourceType="sop"
          sourceId={resolvedVersionId}
          sourceLabel={sopTitle}
          onClose={() => setQuizPanelOpen(false)}
        />
      )}

      <EditHistoryModal
        visible={historyModalOpen}
        entityType="sop_version"
        entityId={resolvedVersionId}
        onClose={() => setHistoryModalOpen(false)}
      />
    </View>
  );
}

// ── Toolbar icons (undo/redo/search) ──────────────────────────────────────────
// Web renders the real vector icons inline (no asset loading needed); native
// falls back to text glyphs, matching this codebase's existing icon convention.

type ToolbarIconName = 'undo' | 'redo' | 'search';

const TOOLBAR_ICON_PATHS: Record<ToolbarIconName, { d: string; viewBox: string }> = {
  undo: {
    viewBox: '0 0 24 24',
    d: 'm8.0865067 2c-.18989146-.01681362-.39099893.02170898-.58201043.13085938l-6.9997496 4c-.32495272.18527247-.51935064.53640686-.50388823.91015625.01468018.34373316.20500507.65578858.50388823.82617188l6.9997496 4c.76500772.43781606 1.6811886-.25635914 1.4667444-1.1113281l-.31660159-1.270692a.3907077.3907077 0 0 1 .37911724-.48516735h6.4665477c2.5088809 0 4.499839 1.9910294 4.499839 4.5s-1.9909581 4.5-4.499839 4.5h-7.4997317c-1.10453 0-1.9999285.8954305-1.9999285 2s.89539847 2 1.9999285 2h7.4997317c4.670564 0 8.499696-3.8292689 8.499696-8.5s-3.8291319-8.5-8.499696-8.5h-6.4685007a.39049669.39049669 0 0 1 -.37886295-.48510392l.31830036-1.2746617c.1590673-.64055607-.31505961-1.1897935-.88473398-1.2402344z',
  },
  redo: {
    viewBox: '0 0 24 24',
    d: 'm15.913493 2c.18989146-.01681362.39099894.02170898.58201043.13085938l6.9997496 4c.32495272.18527247.51935064.53640686.50388822.91015625-.0146802.34373316-.20500506.65578858-.50388822.82617188l-6.9997496 4c-.76500771.43781606-1.6811886-.25635914-1.4667444-1.1113281l.3166016-1.270692a.3907077.3907077 0 0 0 -.37911725-.48516735h-6.4665477c-2.5088809 0-4.499839 1.9910294-4.499839 4.5s1.9909581 4.5 4.499839 4.5h7.4997317c1.10453 0 1.9999285.8954305 1.9999285 2s-.89539847 2-1.9999285 2h-7.4997317c-4.670564 0-8.499696-3.8292689-8.499696-8.5s3.8291319-8.5 8.499696-8.5h6.4685007a.39049669.39049669 0 0 0 .37886295-.48510392l-.31830036-1.2746617c-.1590673-.64055607.31505962-1.1897935.88473398-1.2402344z',
  },
  search: {
    viewBox: '0 0 118.783 118.783',
    d: 'M115.97,101.597L88.661,74.286c4.64-7.387,7.333-16.118,7.333-25.488c0-26.509-21.49-47.996-47.998-47.996S0,22.289,0,48.798c0,26.51,21.487,47.995,47.996,47.995c10.197,0,19.642-3.188,27.414-8.605l26.984,26.986c1.875,1.873,4.333,2.806,6.788,2.806c2.458,0,4.913-0.933,6.791-2.806C119.72,111.423,119.72,105.347,115.97,101.597z M47.996,81.243c-17.917,0-32.443-14.525-32.443-32.443s14.526-32.444,32.443-32.444c17.918,0,32.443,14.526,32.443,32.444S65.914,81.243,47.996,81.243z',
  },
};

function ToolbarIcon({
  name,
  size,
  color,
}: {
  name: ToolbarIconName;
  size: number;
  color: string;
}) {
  if (Platform.OS === 'web') {
    const { d, viewBox } = TOOLBAR_ICON_PATHS[name];
    return React.createElement(
      'svg',
      { width: size, height: size, viewBox, style: { display: 'block' } },
      React.createElement('path', { d, fill: color }),
    );
  }
  const glyph = name === 'undo' ? '↺' : name === 'redo' ? '↻' : '⌕';
  return <Text style={{ fontSize: size, color, fontWeight: '700' as const }}>{glyph}</Text>;
}

function ToolbarIconBtn({
  icon,
  onPress,
  disabled,
  active,
}: {
  icon: ToolbarIconName;
  onPress: () => void;
  disabled?: boolean;
  active?: boolean;
}) {
  return (
    <Touchable
      onPress={onPress}
      disabled={disabled}
      style={[
        styles.toolbarIconBtn,
        active && styles.toolbarIconBtnActive,
        disabled && styles.toolbarIconBtnDisabled,
      ]}
    >
      <ToolbarIcon
        name={icon}
        size={16}
        color={disabled ? C.textMuted : active ? C.primary : C.textSub}
      />
    </Touchable>
  );
}

const ZOOM_LEVELS = [50, 75, 90, 100, 125, 150, 175, 200];
const ZOOM_MENU_WIDTH = 90;

// Uses the same Modal + measureInWindow anchoring as the block-options popover
// (BlockHandle/BlockMenuModal below) — a plain `position:'fixed'` backdrop on
// RN Web did not reliably receive/pass through touches in testing.
function ZoomControl({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const [anchor, setAnchor] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const btnRef = useRef<React.ElementRef<typeof Touchable>>(null);
  const { width: screenW } = useWindowDimensions();

  const openMenu = () => {
    btnRef.current?.measureInWindow((x, y, width, height) => setAnchor({ x, y, width, height }));
  };
  const closeMenu = () => setAnchor(null);

  const menuPosition = anchor
    ? {
        top: anchor.y + anchor.height + 4,
        left: Math.max(
          8,
          Math.min(anchor.x + anchor.width - ZOOM_MENU_WIDTH, screenW - ZOOM_MENU_WIDTH - 8),
        ),
      }
    : null;

  return (
    <>
      <Touchable ref={btnRef} style={styles.zoomBtn} onPress={openMenu}>
        <Text style={styles.zoomBtnText}>{value}%</Text>
        <Text style={styles.zoomChevron}>▾</Text>
      </Touchable>
      {anchor && menuPosition && (
        <Modal visible transparent animationType="fade" onRequestClose={closeMenu}>
          <View style={styles.popoverRoot}>
            <Pressable style={StyleSheet.absoluteFill} onPress={closeMenu} />
            <View style={[styles.zoomMenu, menuPosition]}>
              {ZOOM_LEVELS.map((lvl) => (
                <Touchable
                  key={lvl}
                  feedback="tint"
                  style={styles.zoomMenuItem}
                  onPress={() => {
                    onChange(lvl);
                    closeMenu();
                  }}
                >
                  <Text
                    style={[
                      styles.zoomMenuItemText,
                      lvl === value && styles.zoomMenuItemTextActive,
                    ]}
                  >
                    {lvl}%
                  </Text>
                </Touchable>
              ))}
            </View>
          </View>
        </Modal>
      )}
    </>
  );
}

// ── SOP link picker modal ─────────────────────────────────────────────────────

export function SopPickerModal({
  visible,
  onSelect,
  onClose,
}: {
  visible: boolean;
  onSelect: (sopId: string, sopTitle: string) => void;
  onClose: () => void;
}) {
  const { data: allSops, isLoading } = useAllSops();
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    if (!allSops) return [];
    const q = search.trim().toLowerCase();
    return q ? allSops.filter((s) => s.title.toLowerCase().includes(q)) : allSops;
  }, [allSops, search]);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Touchable feedback={false} style={styles.cmdBackdrop} onPress={onClose}>
        <Touchable feedback={false} style={styles.cmdSheet}>
          <Text style={styles.cmdTitle}>Link to SOP</Text>
          <TextInput
            style={styles.sopPickerSearch}
            placeholder="Search SOP…"
            placeholderTextColor={C.textMuted}
            value={search}
            onChangeText={setSearch}
            autoFocus
          />
          {isLoading ? (
            <ActivityIndicator color={C.primary} style={{ paddingVertical: 20 }} />
          ) : (
            <FlatList
              data={filtered}
              keyExtractor={(item) => item.id}
              style={{ maxHeight: 340 }}
              renderItem={({ item }) => (
                <Touchable
                  feedback="tint"
                  style={styles.cmdOption}
                  onPress={() => onSelect(item.id, item.title)}
                >
                  <View style={styles.cmdIcon}>
                    <Text style={styles.cmdIconText}>↗</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.cmdLabel}>{item.title}</Text>
                    {item.categoryName ? (
                      <Text style={styles.sopPickerCat}>{item.categoryName}</Text>
                    ) : null}
                  </View>
                </Touchable>
              )}
              ListEmptyComponent={<Text style={styles.cmdEmpty}>No SOP found</Text>}
            />
          )}
        </Touchable>
      </Touchable>
    </Modal>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.surface },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  emptyText: {
    color: C.textSub,
    fontFamily: FONT.regular,
    fontSize: 15,
    textAlign: 'center',
    padding: 24,
  },

  versionTabs: { paddingHorizontal: 12, paddingTop: 8, gap: 8, flexDirection: 'row' },
  versionTab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  versionTabActive: { borderColor: C.primary, backgroundColor: C.primary },
  versionTabText: { fontSize: 12.5, fontFamily: FONT.semiBold, color: C.text },
  versionTabTextActive: { color: C.bg, fontFamily: FONT.bold },
  versionTabBadge: {
    fontSize: 9.5,
    color: C.text,
    fontFamily: FONT.extraBold,
    backgroundColor: C.gold,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },

  // ── Header toolbar (undo/redo/search/zoom) — rendered via Stack.Screen
  // headerRight so it sits on the same row as the native back button.
  headerToolbarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 10,
    marginRight: 12,
  },
  saveSpinner: { marginRight: 2 },
  saveStatusText: { fontSize: 12, color: C.textMuted, fontFamily: FONT.regular },
  quizToolbarBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: C.surfaceHigh,
  },
  quizToolbarBtnText: { fontSize: 12, fontFamily: FONT.semiBold, color: C.primary },
  toolbarPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.bg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 4,
    paddingVertical: 4,
    gap: 2,
  },
  toolbarIconBtn: {
    width: 30,
    height: 30,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolbarIconBtnActive: { backgroundColor: C.primaryMuted },
  toolbarIconBtnDisabled: { opacity: 0.35 },

  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
    backgroundColor: C.bg,
  },
  searchInput: {
    flex: 1,
    height: 34,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
    paddingHorizontal: 12,
    color: C.text,
    fontSize: 13.5,
    fontFamily: FONT.regular,
  },
  searchCount: {
    fontSize: 12,
    color: C.textMuted,
    fontFamily: FONT.medium,
    minWidth: 36,
    textAlign: 'center',
  },
  searchNavBtn: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 7,
  },
  searchNavIcon: { fontSize: 14, color: C.textSub, fontFamily: FONT.bold },
  searchNavIconDisabled: { color: C.textMuted, opacity: 0.4 },
  searchHighlight: { backgroundColor: C.goldMuted, borderRadius: 8 },

  zoomBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    height: 30,
    borderRadius: 7,
  },
  zoomBtnText: { fontSize: 12.5, color: C.textSub, fontFamily: FONT.semiBold },
  zoomChevron: { fontSize: 9, color: C.textMuted },
  zoomMenu: {
    position: 'absolute',
    width: ZOOM_MENU_WIDTH,
    backgroundColor: C.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.border,
    paddingVertical: 4,
    shadowColor: '#000',
    shadowOpacity: 0.16,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 10,
  },
  zoomMenuItem: { paddingHorizontal: 14, paddingVertical: 8 },
  zoomMenuItemText: { fontSize: 13, color: C.text, fontFamily: FONT.medium },
  zoomMenuItemTextActive: { color: C.primary, fontFamily: FONT.bold },

  scroll: { flex: 1 },
  scrollContent: { padding: 16, paddingLeft: 44, paddingBottom: 80, flexGrow: 1 },
  scrollContentWeb: { maxWidth: 720, width: '100%', alignSelf: 'center' as const },

  sopH0Title: {
    fontSize: 23,
    fontFamily: FONT.extraBold,
    color: C.text,
    letterSpacing: -0.3,
    lineHeight: 28,
    marginBottom: 18,
    paddingTop: 4,
  },

  ghostBlock: { paddingVertical: 12, paddingHorizontal: 4 },
  ghostBlockText: {
    fontSize: 15,
    color: C.textMuted,
    fontFamily: FONT.regular,
    fontStyle: 'italic',
  },

  // ── Shared popover/sheet styles — still used here by ZoomControl (popoverRoot)
  // and SopPickerModal (cmd*); the rest of these keys moved to BlockEditor.tsx.
  popoverRoot: { flex: 1 },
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

  sopPickerSearch: {
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 9,
    color: C.text,
    fontSize: 14,
    fontFamily: FONT.regular,
    marginHorizontal: 20,
    marginBottom: 8,
  },
  sopPickerCat: { fontSize: 11, color: C.textMuted, fontFamily: FONT.regular, marginTop: 2 },
});

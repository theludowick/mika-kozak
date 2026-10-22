import React, { useState } from 'react';
import { View, Text, Modal, StyleSheet, ActivityIndicator, FlatList } from 'react-native';
import { Touchable } from '../../../components/ui/Touchable';
import {
  useQuestionsForSopVersion, useQuestionsForMenuItem, useGenerateQuizQuestions, useUpdateQuestion,
  type QuizQuestionStatus,
} from '../../../services/quizAdminService';
import { QuestionEditModal, type EditableQuestion } from './QuestionEditModal';
import { showAppAlert } from '../../../components/ui/AppAlert';
import { C, FONT } from '../../../constants/theme';

interface QuizQuestionsPanelProps {
  visible: boolean;
  sourceType: 'sop' | 'menu_item';
  sourceId: string;
  sourceLabel: string;
  onClose: () => void;
}

const STATUS_COLORS: Record<QuizQuestionStatus, string> = {
  draft: C.textMuted,
  active: C.accent,
  needs_review: C.gold,
  archived: C.textMuted,
};
const STATUS_LABELS: Record<QuizQuestionStatus, string> = {
  draft: 'Draft', active: 'Active', needs_review: 'Needs review', archived: 'Archived',
};

export function QuizQuestionsPanel({ visible, sourceType, sourceId, sourceLabel, onClose }: QuizQuestionsPanelProps) {
  const sopQuery = useQuestionsForSopVersion(sourceType === 'sop' ? sourceId : undefined);
  const menuQuery = useQuestionsForMenuItem(sourceType === 'menu_item' ? sourceId : undefined);
  const { data: questions, isLoading, refetch } = sourceType === 'sop' ? sopQuery : menuQuery;

  const generateMutation = useGenerateQuizQuestions();
  const updateMutation = useUpdateQuestion();

  const [editing, setEditing] = useState<EditableQuestion | null | undefined>(undefined); // undefined = closed, null = create

  const handleGenerate = () => {
    generateMutation.mutate(
      { sourceType, sourceId },
      { onSuccess: () => void refetch(), onError: (e) => showAppAlert('Generation failed', (e as Error).message) },
    );
  };

  const setStatus = (q: EditableQuestion, status: QuizQuestionStatus) => {
    updateMutation.mutate(
      { sourceType, id: q.id, patch: { status } },
      { onSuccess: () => void refetch(), onError: (e) => showAppAlert('Error', (e as Error).message) },
    );
  };

  const sorted = [...(questions ?? [])].sort((a, b) => {
    const order: QuizQuestionStatus[] = ['needs_review', 'draft', 'active', 'archived'];
    return order.indexOf(a.status as QuizQuestionStatus) - order.indexOf(b.status as QuizQuestionStatus);
  });

  return (
    <>
      <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
        <View style={styles.root}>
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>Quiz Questions</Text>
              <Text style={styles.subtitle} numberOfLines={1}>{sourceLabel}</Text>
            </View>
            <Touchable feedback="tint" onPress={onClose} style={styles.closeBtn}>
              <Text style={styles.closeBtnText}>✕</Text>
            </Touchable>
          </View>

          <View style={styles.actionRow}>
            <Touchable
              feedback="tint"
              style={[styles.actionBtn, generateMutation.isPending && styles.btnDisabled]}
              onPress={handleGenerate}
              disabled={generateMutation.isPending}
            >
              {generateMutation.isPending
                ? <ActivityIndicator color={C.primary} size="small" />
                : <Text style={styles.actionBtnText}>✨ Generate with AI</Text>}
            </Touchable>
            <Touchable feedback="tint" style={styles.actionBtn} onPress={() => setEditing(null)}>
              <Text style={styles.actionBtnText}>+ Add manually</Text>
            </Touchable>
          </View>

          {isLoading ? (
            <View style={styles.centered}><ActivityIndicator color={C.primary} /></View>
          ) : sorted.length === 0 ? (
            <View style={styles.centered}>
              <Text style={styles.emptyText}>No quiz questions yet. Generate some or add one manually.</Text>
            </View>
          ) : (
            <FlatList
              data={sorted}
              keyExtractor={(q) => q.id}
              contentContainerStyle={styles.list}
              renderItem={({ item }) => (
                <Touchable feedback="tint" style={styles.row} onPress={() => setEditing(item as EditableQuestion)}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowQuestion} numberOfLines={2}>{item.question}</Text>
                    <Text style={[styles.rowStatus, { color: STATUS_COLORS[item.status as QuizQuestionStatus] }]}>
                      {STATUS_LABELS[item.status as QuizQuestionStatus]}
                    </Text>
                  </View>
                  {item.status !== 'active' && (
                    <Touchable feedback="tint" style={styles.rowActionBtn} onPress={() => setStatus(item as EditableQuestion, 'active')}>
                      <Text style={styles.rowActionText}>Activate</Text>
                    </Touchable>
                  )}
                  {item.status === 'active' && (
                    <Touchable feedback="tint" style={styles.rowActionBtn} onPress={() => setStatus(item as EditableQuestion, 'archived')}>
                      <Text style={[styles.rowActionText, { color: C.error }]}>Archive</Text>
                    </Touchable>
                  )}
                </Touchable>
              )}
            />
          )}
        </View>
      </Modal>

      <QuestionEditModal
        visible={editing !== undefined}
        sourceType={sourceType}
        sourceId={sourceId}
        sourceLabel={sourceLabel}
        question={editing ?? null}
        onClose={() => setEditing(undefined)}
        onSaved={() => void refetch()}
      />
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },

  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    padding: 16, borderBottomWidth: 1, borderBottomColor: C.border,
  },
  title:        { fontSize: 18, fontFamily: FONT.semiBold, color: C.text },
  subtitle:     { fontSize: 12, fontFamily: FONT.regular, color: C.textSub, marginTop: 2 },
  closeBtn:     { width: 32, height: 32, borderRadius: 16, backgroundColor: C.surfaceHigh, alignItems: 'center', justifyContent: 'center' },
  closeBtnText: { fontSize: 14, color: C.textSub, fontFamily: FONT.semiBold },

  actionRow: { flexDirection: 'row', gap: 8, padding: 12, borderBottomWidth: 1, borderBottomColor: C.border },
  actionBtn: { flex: 1, paddingVertical: 10, borderRadius: 10, backgroundColor: C.surfaceHigh, alignItems: 'center' },
  actionBtnText: { fontSize: 13, fontFamily: FONT.semiBold, color: C.primary },
  btnDisabled: { opacity: 0.5 },

  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  emptyText: { fontSize: 14, color: C.textMuted, fontFamily: FONT.regular, textAlign: 'center' },

  list: { padding: 8 },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    padding: 12, borderBottomWidth: 1, borderBottomColor: C.border,
  },
  rowQuestion: { fontSize: 14, fontFamily: FONT.medium, color: C.text },
  rowStatus:   { fontSize: 11, fontFamily: FONT.semiBold, marginTop: 4 },
  rowActionBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: C.surfaceHigh },
  rowActionText: { fontSize: 12, fontFamily: FONT.medium, color: C.primary },
});

import React, { useState, useEffect } from 'react';
import { View, Text, TextInput, Modal, StyleSheet, ActivityIndicator, ScrollView } from 'react-native';
import { Touchable } from '../../../components/ui/Touchable';
import { LocationMultiSelect } from '../../menu/components/LocationMultiSelect';
import {
  generateQuizQuestions, updateQuestion, createQuestion,
  type QuizSourceType, type QuizQuestionStatus,
} from '../../../services/quizAdminService';
import type { StoredQuestionFormat as QuestionFormat } from '../../../types/quiz';
import type { LocationCode } from '../../../types/menu';
import { C, FONT } from '../../../constants/theme';

const FORMATS: QuestionFormat[] = ['CS', 'CM', 'CI', 'OA'];
const FORMAT_LABELS: Record<QuestionFormat, string> = {
  CS: 'Single choice', CM: 'Multi-select', CI: 'Choose incorrect', OA: 'Open answer',
};

export interface EditableQuestion {
  id: string;
  question: string;
  format?: QuestionFormat; // absent for sop_questions rows (no format column)
  correct_answer: string;
  wrong_options: string[];
  locations?: string[];
  status: QuizQuestionStatus;
}

interface QuestionEditModalProps {
  visible: boolean;
  sourceType: QuizSourceType;
  /** sop_version_id or menu_item_id — required to create/regenerate for sop/menu_item, unused for general. */
  sourceId?: string;
  /** Human-readable SOP/menu item name, shown so admins know what they're reviewing. */
  sourceLabel?: string;
  /** null = create a new question from scratch. */
  question: EditableQuestion | null;
  onClose: () => void;
  onSaved: () => void;
}

export function QuestionEditModal({ visible, sourceType, sourceId, sourceLabel, question, onClose, onSaved }: QuestionEditModalProps) {
  const isCreating = !question;

  const [questionText, setQuestionText] = useState('');
  const [format, setFormat] = useState<QuestionFormat>('CS');
  const [correctAnswer, setCorrectAnswer] = useState('');
  const [wrongOptions, setWrongOptions] = useState<string[]>(['', '', '']);
  const [locations, setLocations] = useState<LocationCode[]>([]);
  const [positionsText, setPositionsText] = useState('');
  const [saving, setSaving] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setError(null);
    setQuestionText(question?.question ?? '');
    setFormat(question?.format ?? (question && question.wrong_options.length === 0 ? 'OA' : 'CS'));
    setCorrectAnswer(question?.correct_answer ?? '');
    const wo = question?.wrong_options ?? [];
    setWrongOptions([wo[0] ?? '', wo[1] ?? '', wo[2] ?? '']);
    setLocations((question?.locations as LocationCode[] | undefined) ?? []);
    setPositionsText('');
  }, [visible, question]);

  const isOA = format === 'OA';
  const canSave = questionText.trim() && correctAnswer.trim() && (isOA || wrongOptions.some((o) => o.trim()));

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const cleanWrongOptions = wrongOptions.map((o) => o.trim()).filter(Boolean);
      if (isCreating) {
        await createQuestion(sourceType, {
          sourceId,
          question: questionText.trim(),
          format,
          correct_answer: correctAnswer.trim(),
          wrong_options: cleanWrongOptions,
          locations: sourceType !== 'sop' ? locations : undefined,
          positions: sourceType === 'general' ? positionsText.split(',').map((p) => p.trim()).filter(Boolean) : undefined,
        });
      } else {
        await updateQuestion(sourceType, question.id, {
          question: questionText.trim(),
          correct_answer: correctAnswer.trim(),
          wrong_options: isOA ? [] : cleanWrongOptions,
          ...(sourceType !== 'sop' ? { format } : {}),
          ...(sourceType !== 'sop' ? { locations } : {}),
        });
      }
      onSaved();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleRegenerate = async () => {
    if (!sourceId || (sourceType !== 'sop' && sourceType !== 'menu_item')) return;
    setRegenerating(true);
    setError(null);
    try {
      const result = await generateQuizQuestions(sourceType, sourceId, true);
      const first = result.questions[0] as EditableQuestion | undefined;
      if (first) {
        setQuestionText(first.question);
        setCorrectAnswer(first.correct_answer);
        const wo = first.wrong_options ?? [];
        setWrongOptions([wo[0] ?? '', wo[1] ?? '', wo[2] ?? '']);
        if (first.format) setFormat(first.format);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRegenerating(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <ScrollView keyboardShouldPersistTaps="handled">
            <Text style={styles.title}>{isCreating ? 'New Question' : 'Edit Question'}</Text>
            {sourceLabel && <Text style={styles.sourceLabel} numberOfLines={1}>{sourceLabel}</Text>}

            <Text style={styles.label}>Question</Text>
            <TextInput
              style={styles.input}
              value={questionText}
              onChangeText={setQuestionText}
              multiline
              numberOfLines={3}
              textAlignVertical="top"
              placeholder="What should staff know?"
              placeholderTextColor={C.textMuted}
              editable={!regenerating}
            />

            <Text style={styles.label}>Format</Text>
            <View style={styles.formatRow}>
              {FORMATS.map((f) => (
                <Touchable
                  key={f}
                  feedback="tint"
                  style={[styles.formatChip, format === f && styles.formatChipActive]}
                  onPress={() => setFormat(f)}
                  disabled={regenerating}
                >
                  <Text style={[styles.formatChipText, format === f && styles.formatChipTextActive]}>{FORMAT_LABELS[f]}</Text>
                </Touchable>
              ))}
            </View>

            <Text style={styles.label}>{isOA ? 'Model answer' : 'Correct answer'}</Text>
            <TextInput
              style={styles.input}
              value={correctAnswer}
              onChangeText={setCorrectAnswer}
              multiline={isOA}
              numberOfLines={isOA ? 3 : 1}
              placeholder={isOA ? 'What a good answer should cover…' : 'The correct option text'}
              placeholderTextColor={C.textMuted}
              editable={!regenerating}
            />

            {!isOA && (
              <>
                <Text style={styles.label}>Wrong options</Text>
                {wrongOptions.map((opt, i) => (
                  <TextInput
                    key={i}
                    style={[styles.input, styles.inputCompact]}
                    value={opt}
                    onChangeText={(v) => setWrongOptions((prev) => prev.map((o, idx) => (idx === i ? v : o)))}
                    placeholder={`Wrong option ${i + 1}`}
                    placeholderTextColor={C.textMuted}
                    editable={!regenerating}
                  />
                ))}
              </>
            )}

            {sourceType !== 'sop' && (
              <View style={styles.section}>
                <LocationMultiSelect selected={locations} onChange={setLocations} label="Locations" showSelectAll />
              </View>
            )}

            {sourceType === 'general' && (
              <>
                <Text style={styles.label}>Positions (comma-separated, blank = all)</Text>
                <TextInput
                  style={styles.input}
                  value={positionsText}
                  onChangeText={setPositionsText}
                  placeholder="server, bar"
                  placeholderTextColor={C.textMuted}
                />
              </>
            )}

            {!isCreating && (sourceType === 'sop' || sourceType === 'menu_item') && (
              <Touchable
                feedback="tint"
                style={[styles.regenBtn, regenerating && styles.btnDisabled]}
                onPress={() => void handleRegenerate()}
                disabled={regenerating}
              >
                {regenerating
                  ? <ActivityIndicator color={C.primary} size="small" />
                  : <Text style={styles.regenBtnText}>↻ Regenerate this question</Text>}
              </Touchable>
            )}

            {error && <Text style={styles.error}>{error}</Text>}

            <View style={styles.btnRow}>
              <Touchable
                feedback="tint"
                style={[styles.primaryBtn, (!canSave || saving || regenerating) && styles.btnDisabled]}
                onPress={() => void handleSave()}
                disabled={!canSave || saving || regenerating}
              >
                {saving ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.primaryBtnText}>Save</Text>}
              </Touchable>
              <Touchable feedback="tint" style={styles.ghostBtn} onPress={onClose} disabled={saving}>
                <Text style={styles.ghostBtnText}>Cancel</Text>
              </Touchable>
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center', justifyContent: 'center', padding: 24,
  },
  card: {
    backgroundColor: C.surface, borderRadius: 20, padding: 24,
    width: '100%', maxWidth: 480, maxHeight: '85%', borderWidth: 1, borderColor: C.border,
  },

  title: { fontSize: 18, fontFamily: FONT.semiBold, color: C.text, marginBottom: 2 },
  sourceLabel: { fontSize: 12, fontFamily: FONT.medium, color: C.primary, marginBottom: 14 },
  label: { fontSize: 11, letterSpacing: 1, textTransform: 'uppercase', color: C.textMuted, fontFamily: FONT.semiBold, marginBottom: 6, marginTop: 12 },

  input: {
    backgroundColor: C.surfaceHigh, borderWidth: 1, borderColor: C.border,
    borderRadius: 12, paddingHorizontal: 14, paddingVertical: 11,
    color: C.text, fontFamily: FONT.regular, fontSize: 14,
  },
  inputCompact: { marginBottom: 8 },

  formatRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  formatChip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, backgroundColor: C.surfaceHigh, borderWidth: 1, borderColor: C.border },
  formatChipActive: { borderColor: C.borderBright, backgroundColor: C.primaryMuted },
  formatChipText: { fontSize: 12, fontFamily: FONT.medium, color: C.textMuted },
  formatChipTextActive: { color: C.primary },

  section: { marginTop: 14 },

  regenBtn: {
    alignSelf: 'flex-start', paddingHorizontal: 12, paddingVertical: 8,
    borderRadius: 10, backgroundColor: C.surfaceHigh, marginTop: 16,
  },
  regenBtnText: { fontSize: 13, color: C.primary, fontFamily: FONT.medium },

  error: { fontSize: 12, color: C.error, fontFamily: FONT.regular, marginTop: 10 },

  btnRow:       { flexDirection: 'row', gap: 10, marginTop: 18 },
  primaryBtn:   { flex: 1, paddingVertical: 13, borderRadius: 12, backgroundColor: C.primary, alignItems: 'center' },
  primaryBtnText:{ color: '#fff', fontSize: 15, fontFamily: FONT.semiBold },
  ghostBtn:     { flex: 1, paddingVertical: 13, borderRadius: 12, borderWidth: 1, borderColor: C.border, alignItems: 'center' },
  ghostBtnText: { color: C.textSub, fontSize: 15, fontFamily: FONT.medium },
  btnDisabled:  { opacity: 0.45 },
});

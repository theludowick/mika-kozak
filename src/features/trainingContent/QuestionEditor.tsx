import React, { useState } from 'react';
import { View, Text, StyleSheet, TextInput } from 'react-native';
import { Touchable } from '../../components/ui/Touchable';
import { Button } from '../../components/ui/Button';
import { showAppAlert } from '../../components/ui/AppAlert';
import { useEditQuestion, type ContentQuestion } from '../../services/trainingContentService';
import { C, FONT } from '../../constants/theme';

// Inline editor for one question. Saving creates a new version (edit_question,
// 040) and makes it live; staff answers to the old version stay attached to it.
// Photo questions only expose their wording — their options are built when shown.

function shuffled<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

export function QuestionEditor({ q, onDone }: { q: ContentQuestion; onDone: () => void }) {
  const edit = useEditQuestion();
  const answer = q.answer ?? {};
  const textOptions = (q.content.options ?? []).filter((o): o is string => typeof o === 'string');

  const [prompt, setPrompt] = useState(q.prompt);
  const [explanation, setExplanation] = useState(q.explanation ?? '');
  const [options, setOptions] = useState<string[]>(textOptions);
  const [correct, setCorrect] = useState<Set<string>>(
    () =>
      new Set(
        Array.isArray(answer.correct)
          ? (answer.correct as string[])
          : answer.correct
            ? [answer.correct as string]
            : [],
      ),
  );
  const [truth, setTruth] = useState<boolean>(answer.value === true);
  const [steps, setSteps] = useState<string[]>(
    Array.isArray(answer.order) ? (answer.order as string[]) : [],
  );
  const [modelAnswer, setModelAnswer] = useState<string>(
    (answer.model_answer as string | undefined) ?? '',
  );

  const hasOptions = q.type === 'single' || q.type === 'scenario' || q.type === 'multi';

  const toggleCorrect = (i: number) => {
    const value = options[i]!;
    setCorrect((prev) => {
      if (q.type !== 'multi') return new Set([value]);
      const next = new Set(prev);
      if (next.has(value)) next.delete(value);
      else next.add(value);
      return next;
    });
  };

  const renameOption = (i: number, value: string) => {
    const old = options[i]!;
    setOptions((prev) => prev.map((o, j) => (j === i ? value : o)));
    setCorrect((prev) => {
      if (!prev.has(old)) return prev;
      const next = new Set(prev);
      next.delete(old);
      next.add(value);
      return next;
    });
  };

  const build = ():
    { content: Record<string, unknown>; answer: Record<string, unknown> } | string => {
    if (!prompt.trim()) return 'The question needs wording.';
    if (hasOptions) {
      const clean = options.map((o) => o.trim());
      if (clean.some((o) => !o)) return 'Every option needs text.';
      if (new Set(clean).size !== clean.length) return 'Options must be different.';
      const marked = clean.filter((o, i) => correct.has(options[i]!));
      if (q.type === 'multi' ? marked.length < 2 : marked.length !== 1) {
        return q.type === 'multi'
          ? 'Mark at least two correct options.'
          : 'Mark the correct option.';
      }
      return {
        content: { options: clean },
        answer: q.type === 'multi' ? { correct: marked } : { correct: marked[0] },
      };
    }
    if (q.type === 'true_false') return { content: {}, answer: { value: truth } };
    if (q.type === 'order') {
      const clean = steps.map((s) => s.trim()).filter(Boolean);
      if (clean.length < 3) return 'An order question needs at least three steps.';
      return { content: { steps: shuffled(clean) }, answer: { order: clean } };
    }
    if (q.type === 'open') {
      if (!modelAnswer.trim()) return 'Write what a good answer covers.';
      return { content: {}, answer: { model_answer: modelAnswer.trim() } };
    }
    // Photo and custom image questions: wording only.
    return { content: q.content as Record<string, unknown>, answer };
  };

  const save = async () => {
    const built = build();
    if (typeof built === 'string') {
      showAppAlert('Check the question', built);
      return;
    }
    try {
      await edit.mutateAsync({
        id: q.id,
        prompt: prompt.trim(),
        content: built.content,
        imagePaths: q.imagePaths,
        answer: built.answer,
        explanation: explanation.trim(),
      });
      onDone();
    } catch (e) {
      showAppAlert('Could not save', (e as Error).message);
    }
  };

  return (
    <View style={styles.editor}>
      <Text style={styles.label}>Question</Text>
      <TextInput style={styles.input} value={prompt} onChangeText={setPrompt} multiline />

      {hasOptions && (
        <>
          <Text style={styles.label}>
            Options — tap the circle to mark{' '}
            {q.type === 'multi' ? 'correct ones' : 'the correct one'}
          </Text>
          {options.map((o, i) => (
            <View key={i} style={styles.optionRow}>
              <Touchable
                feedback="tint"
                onPress={() => toggleCorrect(i)}
                style={[styles.mark, correct.has(o) && styles.markOn]}
              >
                <Text style={styles.markText}>{correct.has(o) ? '✓' : ''}</Text>
              </Touchable>
              <TextInput
                style={[styles.input, styles.optionInput]}
                value={o}
                onChangeText={(v) => renameOption(i, v)}
              />
            </View>
          ))}
        </>
      )}

      {q.type === 'true_false' && (
        <View style={styles.optionRow}>
          {[true, false].map((v) => (
            <Touchable
              key={String(v)}
              feedback="tint"
              onPress={() => setTruth(v)}
              style={[styles.chip, truth === v && styles.chipOn]}
            >
              <Text style={[styles.chipText, truth === v && styles.chipTextOn]}>
                {v ? 'True' : 'False'}
              </Text>
            </Touchable>
          ))}
        </View>
      )}

      {q.type === 'order' && (
        <>
          <Text style={styles.label}>Steps, in the correct order</Text>
          {steps.map((s, i) => (
            <TextInput
              key={i}
              style={styles.input}
              value={s}
              onChangeText={(v) => setSteps((prev) => prev.map((x, j) => (j === i ? v : x)))}
            />
          ))}
        </>
      )}

      {q.type === 'open' && (
        <>
          <Text style={styles.label}>What a good answer covers</Text>
          <TextInput
            style={styles.input}
            value={modelAnswer}
            onChangeText={setModelAnswer}
            multiline
          />
        </>
      )}

      <Text style={styles.label}>Explanation shown after answering</Text>
      <TextInput style={styles.input} value={explanation} onChangeText={setExplanation} multiline />

      <View style={styles.actions}>
        <Button
          label="Save as new version"
          onPress={() => void save()}
          loading={edit.isPending}
          style={styles.flex}
        />
        <Button label="Cancel" variant="secondary" onPress={onDone} style={styles.flex} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  editor: { marginTop: 8, gap: 6 },
  label: { fontSize: 12, fontFamily: FONT.semiBold, color: C.textSub, marginTop: 6 },
  input: {
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 14,
    fontFamily: FONT.regular,
    color: C.text,
  },
  optionRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  optionInput: { flex: 1 },
  mark: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1.5,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  markOn: { backgroundColor: C.primary, borderColor: C.primary },
  markText: { color: C.bg, fontFamily: FONT.bold, fontSize: 13 },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: C.border,
  },
  chipOn: { backgroundColor: C.primary, borderColor: C.primary },
  chipText: { fontSize: 13, fontFamily: FONT.medium, color: C.textBody },
  chipTextOn: { color: C.bg },
  actions: { flexDirection: 'row', gap: 8, marginTop: 10 },
  flex: { flex: 1 },
});

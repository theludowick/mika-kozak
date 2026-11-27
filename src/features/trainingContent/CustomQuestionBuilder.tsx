import React, { useState } from 'react';
import { View, Text, StyleSheet, TextInput, ActivityIndicator } from 'react-native';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { Touchable } from '../../components/ui/Touchable';
import { Button } from '../../components/ui/Button';
import { showAppAlert } from '../../components/ui/AppAlert';
import { useAuth } from '../auth/AuthContext';
import {
  uploadTrainingImage,
  useCreateCustomQuestion,
} from '../../services/trainingContentService';
import { C, FONT } from '../../constants/theme';

// Admin-written photo question: an optional photo for the question itself,
// and 2–4 options that are text, a photo, or both ("Which glass for the Old
// Fashioned?" with four glass photos). One option is correct. Images go to
// the training-media bucket under the company's folder (040).

interface DraftOption {
  label: string;
  image: string | null;
}

const EMPTY_OPTIONS: DraftOption[] = [
  { label: '', image: null },
  { label: '', image: null },
  { label: '', image: null },
];

export function CustomQuestionBuilder({ onDone }: { onDone: () => void }) {
  const { company } = useAuth();
  const create = useCreateCustomQuestion();
  const [prompt, setPrompt] = useState('');
  const [promptImage, setPromptImage] = useState<string | null>(null);
  const [options, setOptions] = useState<DraftOption[]>(EMPTY_OPTIONS);
  const [correctIndex, setCorrectIndex] = useState(0);
  const [explanation, setExplanation] = useState('');
  // Which picture is uploading: 'prompt', an option index, or null.
  const [uploading, setUploading] = useState<'prompt' | number | null>(null);

  const pickImage = async (target: 'prompt' | number) => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      showAppAlert('Permission denied', 'Allow photo access in Settings.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.8,
    });
    const asset = result.canceled ? null : result.assets[0];
    if (!asset || !company) return;
    setUploading(target);
    try {
      const url = await uploadTrainingImage(company.id, asset.uri);
      if (target === 'prompt') setPromptImage(url);
      else setOptions((prev) => prev.map((o, i) => (i === target ? { ...o, image: url } : o)));
    } catch (e) {
      showAppAlert('Upload failed', (e as Error).message);
    } finally {
      setUploading(null);
    }
  };

  const updateLabel = (i: number, label: string) =>
    setOptions((prev) => prev.map((o, j) => (j === i ? { ...o, label } : o)));

  const removeOption = (i: number) => {
    setOptions((prev) => prev.filter((_, j) => j !== i));
    setCorrectIndex((c) => (c === i ? 0 : c > i ? c - 1 : c));
  };

  const save = async () => {
    const filled = options.map((o) => ({ label: o.label.trim(), image: o.image }));
    if (!prompt.trim()) return showAppAlert('Check the question', 'Write the question.');
    if (filled.some((o) => !o.label && !o.image)) {
      return showAppAlert('Check the question', 'Every option needs text or a photo.');
    }
    if (!promptImage && !filled.some((o) => o.image)) {
      return showAppAlert(
        'Check the question',
        'Add at least one photo — this is a photo question.',
      );
    }
    try {
      await create.mutateAsync({
        prompt: prompt.trim(),
        promptImage,
        options: filled,
        correctIndex,
        explanation: explanation.trim(),
      });
      onDone();
    } catch (e) {
      showAppAlert('Could not save', (e as Error).message);
    }
  };

  return (
    <View style={styles.card}>
      <Text style={styles.title}>New photo question</Text>

      <Text style={styles.label}>Question</Text>
      <TextInput
        style={styles.input}
        value={prompt}
        onChangeText={setPrompt}
        placeholder="e.g. Which glass do we serve the Old Fashioned in?"
        placeholderTextColor={C.textMuted}
        multiline
      />
      <ImageSlot
        url={promptImage}
        busy={uploading === 'prompt'}
        emptyLabel="+ Photo for the question (optional)"
        onPick={() => void pickImage('prompt')}
        onClear={() => setPromptImage(null)}
      />

      <Text style={styles.label}>Options — tap the circle to mark the correct one</Text>
      {options.map((o, i) => (
        <View key={i} style={styles.option}>
          <View style={styles.optionRow}>
            <Touchable
              feedback="tint"
              onPress={() => setCorrectIndex(i)}
              style={[styles.mark, correctIndex === i && styles.markOn]}
            >
              <Text style={styles.markText}>{correctIndex === i ? '✓' : ''}</Text>
            </Touchable>
            <TextInput
              style={[styles.input, styles.flex]}
              value={o.label}
              onChangeText={(v) => updateLabel(i, v)}
              placeholder={`Option ${i + 1} (text, photo or both)`}
              placeholderTextColor={C.textMuted}
            />
            {options.length > 2 && (
              <Touchable feedback="tint" onPress={() => removeOption(i)}>
                <Text style={styles.remove}>✕</Text>
              </Touchable>
            )}
          </View>
          <ImageSlot
            url={o.image}
            busy={uploading === i}
            emptyLabel="+ Photo"
            onPick={() => void pickImage(i)}
            onClear={() =>
              setOptions((prev) => prev.map((x, j) => (j === i ? { ...x, image: null } : x)))
            }
          />
        </View>
      ))}
      {options.length < 4 && (
        <Touchable
          feedback="tint"
          onPress={() => setOptions((prev) => [...prev, { label: '', image: null }])}
        >
          <Text style={styles.link}>+ Add option</Text>
        </Touchable>
      )}

      <Text style={styles.label}>Explanation shown after answering</Text>
      <TextInput
        style={styles.input}
        value={explanation}
        onChangeText={setExplanation}
        placeholder="e.g. The Old Fashioned is always served in a rocks glass."
        placeholderTextColor={C.textMuted}
        multiline
      />

      <View style={styles.actions}>
        <Button
          label="Save question"
          onPress={() => void save()}
          loading={create.isPending}
          style={styles.flex}
        />
        <Button label="Cancel" variant="secondary" onPress={onDone} style={styles.flex} />
      </View>
    </View>
  );
}

function ImageSlot({
  url,
  busy,
  emptyLabel,
  onPick,
  onClear,
}: {
  url: string | null;
  busy: boolean;
  emptyLabel: string;
  onPick: () => void;
  onClear: () => void;
}) {
  if (busy) return <ActivityIndicator color={C.primary} style={styles.slot} />;
  if (!url) {
    return (
      <Touchable feedback="tint" onPress={onPick}>
        <Text style={styles.link}>{emptyLabel}</Text>
      </Touchable>
    );
  }
  return (
    <View style={styles.thumbRow}>
      <Image source={{ uri: url }} style={styles.thumb} contentFit="cover" />
      <Touchable feedback="tint" onPress={onClear}>
        <Text style={styles.remove}>Remove photo</Text>
      </Touchable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: C.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.border,
    padding: 14,
    marginBottom: 12,
    gap: 6,
  },
  title: { fontSize: 16, fontFamily: FONT.bold, color: C.text },
  label: { fontSize: 12, fontFamily: FONT.semiBold, color: C.textSub, marginTop: 8 },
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
  option: { gap: 4, marginTop: 4 },
  optionRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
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
  link: { fontSize: 13, fontFamily: FONT.medium, color: C.primary, paddingVertical: 4 },
  remove: { fontSize: 13, fontFamily: FONT.medium, color: C.error, paddingHorizontal: 4 },
  slot: { alignSelf: 'flex-start', marginVertical: 6 },
  thumbRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  thumb: { width: 72, height: 72, borderRadius: 10, backgroundColor: C.surfaceHigh },
  actions: { flexDirection: 'row', gap: 8, marginTop: 10 },
  flex: { flex: 1 },
});

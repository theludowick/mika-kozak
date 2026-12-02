import React, { useMemo, useRef, useState } from 'react';
import { View, Text, TextInput, StyleSheet, ScrollView, ActivityIndicator } from 'react-native';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { Touchable } from '../../components/ui/Touchable';
import { Button } from '../../components/ui/Button';
import { showAppAlert } from '../../components/ui/AppAlert';
import { C, FONT, LABEL } from '../../constants/theme';
import { isDelayedRevealEligible, shouldDelayReveal } from './deliveryPolicy';
import { useAuth } from '../auth/AuthContext';
import { submitIssue } from '../../services/reportedIssuesService';
import {
  submitAnswer,
  type AnswerKey,
  type AnswerResponse,
  type AnswerResult,
  type QuestionItem,
  type SourceRef,
  type TrainSession,
} from '../../services/trainingService';

// One training session: lesson cards and questions, one at a time. Every
// answer is graded by the training function; the app only shows what came
// back. "Show answer options" (deliveryPolicy) is presentation only — it's
// logged with the attempt but never changes grading or scheduling.

const ROLE_LABEL: Record<string, string> = {
  warmup: 'Warm-up',
  review: 'Review',
  practice: 'Practice',
  weak: 'Weak spot',
  new: 'New',
  challenge: 'Challenge',
};

export function TrainSessionScreen({
  companyId,
  session,
  onExit,
  onFinished,
}: {
  companyId: string;
  session: TrainSession & { sessionId: string };
  onExit: () => void;
  onFinished: () => void;
}) {
  const { items } = session;
  const [results, setResults] = useState<Map<number, AnswerResult>>(
    () => new Map(session.progress.map((p) => [p.index, p])),
  );
  // Resume at the first unanswered question, or the lesson just before it.
  const [index, setIndex] = useState(() => {
    const answered = new Set(session.progress.map((p) => p.index));
    const next = items.findIndex((it, i) => it.kind === 'question' && !answered.has(i));
    if (next < 0) return items.length - 1;
    return items[next - 1]?.kind === 'lesson' ? next - 1 : next;
  });
  const item = items[index]!;
  const questionCount = items.filter((i) => i.kind === 'question').length;
  const isLast = index === items.length - 1;

  const next = () => (isLast ? onFinished() : setIndex((i) => i + 1));

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Touchable feedback="tint" onPress={onExit} style={styles.exit} accessibilityLabel="Pause">
          <Text style={styles.exitText}>✕</Text>
        </Touchable>
        <View style={styles.track}>
          <View
            style={[
              styles.fill,
              { width: `${(results.size / Math.max(1, questionCount)) * 100}%` },
            ]}
          />
        </View>
        <Text style={styles.count}>
          {results.size}/{questionCount}
        </Text>
      </View>

      <ScrollView contentContainerStyle={styles.body} key={index}>
        <Text style={styles.role}>{ROLE_LABEL[item.role] ?? ''}</Text>
        {item.kind === 'lesson' ? (
          <View style={styles.lesson}>
            <Text style={styles.lessonEyebrow}>Learn</Text>
            <Text style={styles.lessonTitle}>{item.title}</Text>
            <Text style={styles.lessonBody}>{item.body}</Text>
            <SourceLink source={item.source} />
          </View>
        ) : (
          <QuestionView
            companyId={companyId}
            sessionId={session.sessionId}
            index={index}
            item={item}
            result={results.get(index) ?? null}
            onResult={(r) => setResults((prev) => new Map(prev).set(index, r))}
          />
        )}
      </ScrollView>

      {(item.kind === 'lesson' || results.has(index)) && (
        <View style={styles.footer}>
          <Button
            label={item.kind === 'lesson' ? 'Got it' : isLast ? 'Finish' : 'Next'}
            onPress={next}
          />
        </View>
      )}
    </View>
  );
}

function QuestionView({
  companyId,
  sessionId,
  index,
  item,
  result,
  onResult,
}: {
  companyId: string;
  sessionId: string;
  index: number;
  item: QuestionItem;
  result: AnswerResult | null;
  onResult: (r: AnswerResult) => void;
}) {
  // The parent ScrollView is keyed by index, so this mounts fresh per question.
  const shownAt = useRef(Date.now());
  const [sending, setSending] = useState(false);
  const delayEligible =
    (item.type === 'single' || item.type === 'scenario') &&
    isDelayedRevealEligible(item.type, item.prompt) &&
    shouldDelayReveal(item.questionId, sessionId);
  const [optionsShown, setOptionsShown] = useState(!delayEligible);

  const send = async (response: AnswerResponse) => {
    if (sending || result) return;
    setSending(true);
    try {
      const r = await submitAnswer({
        companyId,
        sessionId,
        index,
        response,
        latencyMs: Date.now() - shownAt.current,
        optionsHidden: delayEligible,
      });
      onResult({ ...r, response });
    } catch (e) {
      showAppAlert('Could not send your answer', (e as Error).message);
    } finally {
      setSending(false);
    }
  };

  return (
    <View>
      <Text style={styles.prompt}>{item.prompt}</Text>
      {item.image && (
        <Image source={{ uri: item.image }} style={styles.promptImage} contentFit="cover" />
      )}

      {!optionsShown && !result ? (
        <Touchable feedback="lift" onPress={() => setOptionsShown(true)} style={styles.reveal}>
          <Text style={styles.revealTitle}>Think of your answer first</Text>
          <Text style={styles.revealAction}>Show answer options</Text>
        </Touchable>
      ) : item.type === 'true_false' ? (
        <TrueFalse result={result} disabled={sending} onAnswer={(value) => void send({ value })} />
      ) : item.type === 'order' ? (
        <OrderSteps
          steps={item.steps ?? []}
          result={result}
          disabled={sending}
          onAnswer={(order) => void send({ order })}
        />
      ) : (
        <Choices
          item={item}
          result={result}
          disabled={sending}
          onAnswer={(choice) => void send({ choice })}
        />
      )}

      {sending && <ActivityIndicator color={C.primary} style={styles.spinner} />}
      {result && (
        <Feedback
          result={result}
          source={item.source}
          question={{ id: item.questionId, prompt: item.prompt }}
        />
      )}
    </View>
  );
}

// ── Answer views ─────────────────────────────────────────────────────────────

function keyChoices(key: AnswerKey | undefined): Set<number> {
  return new Set(key?.kind === 'choice' ? key.correct : []);
}

function Choices({
  item,
  result,
  disabled,
  onAnswer,
}: {
  item: QuestionItem;
  result: AnswerResult | null;
  disabled: boolean;
  onAnswer: (choice: number[]) => void;
}) {
  const options = item.options ?? [];
  const multi = item.type === 'multi';
  const need = item.selectCount ?? 1;
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const correct = keyChoices(result?.answerKey);
  const chosen = new Set(
    result && 'choice' in result.response ? result.response.choice : [...picked],
  );
  const photoGrid = options.length > 0 && options.every((o) => o.image && !o.text);

  const press = (i: number) => {
    if (result || disabled) return;
    if (!multi) return onAnswer([i]);
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else if (next.size < need) next.add(i);
      return next;
    });
  };

  const stateStyle = (i: number) => {
    if (!result) return chosen.has(i) ? styles.optionPicked : null;
    if (correct.has(i)) return styles.optionCorrect;
    if (chosen.has(i)) return styles.optionWrong;
    return styles.optionFaded;
  };

  return (
    <View>
      {multi && !result && (
        <Text style={styles.hint}>
          Choose {need} · {picked.size}/{need} selected
        </Text>
      )}
      <View style={photoGrid ? styles.grid : styles.list}>
        {options.map((o, i) => (
          <Touchable
            key={i}
            feedback={photoGrid ? 'lift' : 'tint'}
            onPress={() => press(i)}
            disabled={!!result || disabled}
            style={[photoGrid ? styles.photoOption : styles.option, stateStyle(i)]}
            accessibilityLabel={o.text ?? `Photo ${i + 1}`}
          >
            {o.image && (
              <Image
                source={{ uri: o.image }}
                style={photoGrid ? styles.photoFill : styles.optionThumb}
                contentFit="cover"
              />
            )}
            {o.text ? <Text style={styles.optionText}>{o.text}</Text> : null}
          </Touchable>
        ))}
      </View>
      {multi && !result && (
        <Button
          label="Check"
          disabled={picked.size !== need || disabled}
          onPress={() => onAnswer([...picked])}
          style={styles.check}
        />
      )}
    </View>
  );
}

function TrueFalse({
  result,
  disabled,
  onAnswer,
}: {
  result: AnswerResult | null;
  disabled: boolean;
  onAnswer: (value: boolean) => void;
}) {
  const truth = result?.answerKey.kind === 'truth' ? result.answerKey.value : null;
  const chosen = result && 'value' in result.response ? result.response.value : null;
  return (
    <View style={styles.tfRow}>
      {[true, false].map((v) => (
        <Touchable
          key={String(v)}
          feedback="lift"
          disabled={!!result || disabled}
          onPress={() => onAnswer(v)}
          style={[
            styles.tfButton,
            result && truth === v && styles.optionCorrect,
            result && chosen === v && truth !== v && styles.optionWrong,
          ]}
        >
          <Text style={styles.tfText}>{v ? 'True' : 'False'}</Text>
        </Touchable>
      ))}
    </View>
  );
}

/** Tap steps in the order they happen; tap a placed step to take it back. */
function OrderSteps({
  steps,
  result,
  disabled,
  onAnswer,
}: {
  steps: string[];
  result: AnswerResult | null;
  disabled: boolean;
  onAnswer: (order: number[]) => void;
}) {
  const [order, setOrder] = useState<number[]>([]);
  const placed = result && 'order' in result.response ? result.response.order : order;
  const correctOrder = result?.answerKey.kind === 'order' ? result.answerKey.order : null;
  const remaining = steps.map((_, i) => i).filter((i) => !placed.includes(i));

  return (
    <View>
      {!result && <Text style={styles.hint}>Tap the steps in the order they happen</Text>}
      <View style={styles.list}>
        {placed.map((stepIndex, position) => (
          <Touchable
            key={`p${stepIndex}`}
            feedback="tint"
            disabled={!!result || disabled}
            onPress={() => setOrder((prev) => prev.filter((s) => s !== stepIndex))}
            style={[
              styles.option,
              styles.optionPicked,
              correctOrder &&
                (correctOrder[position] === stepIndex ? styles.optionCorrect : styles.optionWrong),
            ]}
          >
            <Text style={styles.stepNumber}>{position + 1}</Text>
            <Text style={styles.optionText}>{steps[stepIndex]}</Text>
          </Touchable>
        ))}
        {!result &&
          remaining.map((stepIndex) => (
            <Touchable
              key={`r${stepIndex}`}
              feedback="tint"
              disabled={disabled}
              onPress={() => setOrder((prev) => [...prev, stepIndex])}
              style={styles.option}
            >
              <Text style={styles.optionText}>{steps[stepIndex]}</Text>
            </Touchable>
          ))}
      </View>
      {result && correctOrder && !result.correct && (
        <View style={styles.correctOrder}>
          <Text style={styles.feedbackLabel}>Correct order</Text>
          {correctOrder.map((s, i) => (
            <Text key={s} style={styles.feedbackText}>
              {i + 1}. {steps[s]}
            </Text>
          ))}
        </View>
      )}
      {!result && (
        <Button
          label="Check"
          disabled={remaining.length > 0 || disabled}
          onPress={() => onAnswer(order)}
          style={styles.check}
        />
      )}
    </View>
  );
}

// ── Feedback ─────────────────────────────────────────────────────────────────

function Feedback({
  result,
  source,
  question,
}: {
  result: AnswerResult;
  source: SourceRef;
  question: { id: string; prompt: string };
}) {
  return (
    <View style={[styles.feedback, result.correct ? styles.feedbackGood : styles.feedbackBad]}>
      <Text style={styles.feedbackTitle}>
        {result.correct ? 'Correct' : 'Not quite'}
        {!!result.xp && <Text style={styles.feedbackXp}>{`  +${result.xp} XP`}</Text>}
      </Text>
      {!!result.explanation && <Text style={styles.feedbackText}>{result.explanation}</Text>}
      {!result.correct && (
        <Text style={styles.feedbackHint}>This one will come back later in a different form.</Text>
      )}
      <SourceLink source={source} />
      <ReportProblem key={question.id} question={question} />
    </View>
  );
}

/** Flag a wrong or unclear question; it lands in the managers' Issues list. */
function ReportProblem({ question }: { question: { id: string; prompt: string } }) {
  const { user, fullName } = useAuth();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  if (state === 'sent') {
    return <Text style={styles.reportDone}>Thanks — your manager will take a look.</Text>;
  }
  if (!open) {
    return (
      <Touchable feedback="tint" onPress={() => setOpen(true)} style={styles.source}>
        <Text style={styles.reportLink}>Report a problem with this question</Text>
      </Touchable>
    );
  }
  const send = async () => {
    if (!user || !text.trim()) return;
    setState('sending');
    try {
      await submitIssue(
        question.id,
        question.prompt.slice(0, 140),
        text,
        user.id,
        fullName ?? null,
        'question',
      );
      setState('sent');
    } catch (e) {
      setState('idle');
      showAppAlert('Couldn’t send the report', (e as Error).message);
    }
  };
  return (
    <View style={styles.report}>
      <TextInput
        value={text}
        onChangeText={setText}
        placeholder="What’s wrong? e.g. the answer is out of date"
        placeholderTextColor={C.textMuted}
        style={styles.reportInput}
        multiline
        autoFocus
      />
      <View style={styles.reportActions}>
        <Button
          label="Send"
          onPress={() => void send()}
          loading={state === 'sending'}
          disabled={!text.trim() || state === 'sending'}
          style={styles.reportButton}
        />
        <Button
          label="Cancel"
          variant="secondary"
          onPress={() => setOpen(false)}
          style={styles.reportButton}
        />
      </View>
    </View>
  );
}

export function SourceLink({ source }: { source: SourceRef }) {
  const target = useMemo(() => {
    if (!source.id) return null;
    if (source.type === 'menu_item') return `/menu/${source.id}`;
    if (source.type === 'sop') return `/sop/${source.id}`;
    return null;
  }, [source]);
  if (!target) return null;
  return (
    <Touchable feedback="tint" onPress={() => router.push(target as never)} style={styles.source}>
      <Text style={styles.sourceText}>Read: {source.label} →</Text>
    </Touchable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  exit: { padding: 6, borderRadius: 8 },
  exitText: { fontSize: 18, color: C.textSub, fontFamily: FONT.semiBold },
  track: { flex: 1, height: 8, borderRadius: 4, backgroundColor: C.track, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: C.primary, borderRadius: 4 },
  count: {
    fontSize: 13,
    fontFamily: FONT.semiBold,
    color: C.textSub,
    minWidth: 36,
    textAlign: 'right',
  },
  body: { padding: 16, paddingBottom: 32, maxWidth: 640, width: '100%', alignSelf: 'center' },
  role: { ...LABEL, color: C.greenLabel, marginBottom: 10 },
  prompt: { fontSize: 20, lineHeight: 28, fontFamily: FONT.bold, color: C.text, marginBottom: 16 },
  promptImage: {
    width: '100%',
    aspectRatio: 4 / 3,
    borderRadius: 14,
    backgroundColor: C.surfaceHigh,
    marginBottom: 16,
  },
  lesson: {
    backgroundColor: C.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: C.border,
    padding: 20,
    gap: 10,
  },
  lessonEyebrow: { ...LABEL, color: C.gold },
  lessonTitle: { fontSize: 20, fontFamily: FONT.bold, color: C.text },
  lessonBody: { fontSize: 16, lineHeight: 24, fontFamily: FONT.regular, color: C.textBody },
  reveal: {
    backgroundColor: C.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.borderBright,
    borderStyle: 'dashed',
    paddingVertical: 28,
    alignItems: 'center',
    gap: 6,
  },
  revealTitle: { fontSize: 14, fontFamily: FONT.medium, color: C.textSub },
  revealAction: { fontSize: 16, fontFamily: FONT.bold, color: C.primary },
  hint: { fontSize: 13, fontFamily: FONT.medium, color: C.textSub, marginBottom: 10 },
  list: { gap: 10 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: C.surface,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: C.border,
    paddingVertical: 14,
    paddingHorizontal: 14,
  },
  photoOption: {
    width: '48%',
    aspectRatio: 1,
    borderRadius: 12,
    borderWidth: 3,
    borderColor: 'transparent',
    overflow: 'hidden',
    backgroundColor: C.surfaceHigh,
  },
  photoFill: { width: '100%', height: '100%' },
  optionThumb: { width: 56, height: 56, borderRadius: 8, backgroundColor: C.surfaceHigh },
  optionText: { flex: 1, fontSize: 15, lineHeight: 21, fontFamily: FONT.medium, color: C.text },
  optionPicked: { borderColor: C.primary, backgroundColor: C.primaryMuted },
  optionCorrect: { borderColor: C.accent, backgroundColor: C.accentMuted },
  optionWrong: { borderColor: C.error, backgroundColor: C.errorMuted },
  optionFaded: { opacity: 0.55 },
  stepNumber: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: C.primary,
    color: C.bg,
    textAlign: 'center',
    lineHeight: 24,
    fontSize: 12,
    fontFamily: FONT.bold,
    overflow: 'hidden',
  },
  tfRow: { flexDirection: 'row', gap: 12 },
  tfButton: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 18,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  tfText: { fontSize: 16, fontFamily: FONT.bold, color: C.text },
  check: { marginTop: 14 },
  spinner: { marginTop: 14 },
  feedback: { marginTop: 18, borderRadius: 14, padding: 16, gap: 6 },
  feedbackGood: { backgroundColor: C.accentMuted },
  feedbackBad: { backgroundColor: C.errorMuted },
  feedbackTitle: { fontSize: 16, fontFamily: FONT.bold, color: C.text },
  feedbackXp: { fontSize: 14, fontFamily: FONT.bold, color: C.greenLabel },
  feedbackLabel: { ...LABEL, color: C.textSub, marginBottom: 4 },
  feedbackText: { fontSize: 14, lineHeight: 21, fontFamily: FONT.regular, color: C.textBody },
  feedbackHint: { fontSize: 13, fontFamily: FONT.medium, color: C.textSub },
  correctOrder: { marginTop: 12, gap: 2 },
  source: { alignSelf: 'flex-start', paddingVertical: 4, borderRadius: 6 },
  sourceText: { fontSize: 13, fontFamily: FONT.semiBold, color: C.primary },
  reportLink: { fontSize: 12.5, fontFamily: FONT.medium, color: C.textSub },
  reportDone: { fontSize: 12.5, fontFamily: FONT.medium, color: C.textSub, marginTop: 4 },
  report: { gap: 8, marginTop: 6 },
  reportInput: {
    minHeight: 60,
    backgroundColor: C.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 14,
    fontFamily: FONT.regular,
    color: C.text,
    textAlignVertical: 'top',
  },
  reportActions: { flexDirection: 'row', gap: 10 },
  reportButton: { flex: 1 },
  footer: {
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: C.border,
    backgroundColor: C.bg,
  },
});

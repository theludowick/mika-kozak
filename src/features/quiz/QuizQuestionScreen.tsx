import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  TextInput,
  Modal,
  StyleSheet,
} from 'react-native';
import { Image } from 'expo-image';
import { Touchable } from '../../components/ui/Touchable';
import type {
  ParsedQuestion,
  MultipleChoiceQuestion,
  OpenAnswerQuestion,
  MatchPairsQuestion,
  AnswerState,
  OpenAnswerGrade,
} from '../../types/quiz';
import { FORMAT_LABELS } from '../../types/quiz';
import { ProgressBar } from '../../components/ui/ProgressBar';
import { Button } from '../../components/ui/Button';
import { ImageWithFallback } from '../../components/ui/ImageWithFallback';
import { C, FONT } from '../../constants/theme';
import { gradeOpenAnswer } from '../../services/openAnswerGrading';
import { isDelayedRevealEligible, shouldDelayReveal } from '../training/deliveryPolicy';


interface QuizQuestionScreenProps {
  question: ParsedQuestion;
  questionNumber: number;
  totalQuestions: number;
  correctCount: number;
  answeredCount: number;
  answerState: AnswerState;
  hasPrev: boolean;
  onAnswerMC: (indices: number[]) => void;
  /** Match pairs: called once every pair is linked, with how many wrong links were tried. */
  onAnswerMatch: (mistakes: number) => void;
  onRevealOpen: (text: string, grade?: OpenAnswerGrade) => void;
  onSkip: () => void;
  onNext: () => void;
  onPrev: () => void;
  onExit: () => void;
  /** Continuous stream: "Set 3" shown before the in-set counter. */
  setLabel?: string;
  /** Small tag on the question, e.g. "Review" for a spaced-review repeat. */
  badge?: string;
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D'] as const;

function MultipleChoiceView({
  question,
  answerState,
  onAnswer,
  onSkip,
  onNext,
  revealSeed,
}: {
  question: MultipleChoiceQuestion;
  answerState: AnswerState;
  onAnswer: (indices: number[]) => void;
  onSkip: () => void;
  onNext: () => void;
  /** Per-session seed for which questions start with options hidden. */
  revealSeed: string;
}) {
  const isMulti = question.format === 'CM';
  const isPictureQuestion = !isMulti && question.options.every((o) => !!o.imageUrl);
  const [pendingMulti, setPendingMulti] = useState<Set<number>>(new Set());

  // Delayed reveal (deliveryPolicy): for ~1/3 of single-answer questions that
  // stand on their own, show only the question until the employee taps. Only
  // what's on screen changes — answering and scoring are untouched. Photo,
  // multi-select, "choose the incorrect" and spot-the-mistake questions need
  // their options to make sense, so they always show them.
  const isPhotoSource = question.sourceType === 'menu_photo'
    || question.sourceType === 'menu_photo_pick'
    || question.sourceType === 'menu_match';
  const revealEligible = question.format === 'CS'
    && !isPictureQuestion
    && !isPhotoSource
    && !question.passage
    && isDelayedRevealEligible(question.sourceType === 'menu_guest' ? 'scenario' : 'single', question.question);
  const [optionsShown, setOptionsShown] = useState(
    () => !(revealEligible && shouldDelayReveal(`${question.sourceType}:${question.id}`, revealSeed)),
  );

  const isAnswered = answerState.status === 'answered_mc' || answerState.status === 'skipped';
  const answered = answerState.status === 'answered_mc' ? answerState : null;

  const toggleMulti = (i: number) => {
    if (isAnswered) return;
    setPendingMulti((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });
  };

  const handleSinglePress = (i: number) => {
    if (!isAnswered) onAnswer([i]);
  };

  const handleSubmitMulti = () => {
    if (pendingMulti.size > 0) onAnswer([...pendingMulti]);
  };

  const getOptionStyle = (i: number) => {
    if (!isAnswered) {
      if (isMulti && pendingMulti.has(i)) return [styles.option, styles.optionPending];
      return [styles.option];
    }
    const isCorrect = question.options[i]?.isCorrect ?? false;
    const wasSelected = answered?.selectedIndices.includes(i) ?? false;
    if (isCorrect) return [styles.option, styles.optionCorrect];
    if (wasSelected && !isCorrect) return [styles.option, styles.optionWrong];
    // Options carrying a reason ("Contains nuts") stay readable — the reason is the lesson.
    if (question.options[i]?.note) return [styles.option];
    return [styles.option, styles.optionDim];
  };

  return (
    <>
      {question.format === 'CM' && (
        <Text style={styles.hint}>Select ALL that apply, then Submit</Text>
      )}
      {question.format === 'CI' && (
        <Text style={styles.hint}>Pick the ONE statement that is incorrect</Text>
      )}
      {question.passage && <Text style={styles.hint}>Which part of it is wrong?</Text>}

      {isPictureQuestion ? (
        <View style={styles.pictureGrid}>
          {question.options.map((opt, i) => (
            <Touchable
              key={i}
              style={[getOptionStyle(i), styles.pictureOption]}
              onPress={() => handleSinglePress(i)}
              disabled={isAnswered}
              accessibilityRole="button"
              // The name is the answer — don't read it out until it's answered.
              accessibilityLabel={
                isAnswered ? `Option ${OPTION_LETTERS[i]}: ${opt.text}` : `Option ${OPTION_LETTERS[i]}, photo`
              }
            >
              <View style={styles.pictureFrame}>
                <Image
                  source={{ uri: opt.imageUrl ?? undefined }}
                  style={styles.pictureImage}
                  contentFit="cover"
                  transition={150}
                />
                <View style={styles.pictureLetter}>
                  <Text style={styles.optionLetter}>{OPTION_LETTERS[i]}</Text>
                </View>
              </View>
              {isAnswered && (
                <Text style={styles.pictureName} numberOfLines={2}>
                  {opt.text}
                </Text>
              )}
            </Touchable>
          ))}
        </View>
      ) : !optionsShown && !isAnswered ? (
        <Touchable
          style={styles.revealButton}
          onPress={() => setOptionsShown(true)}
          accessibilityRole="button"
          accessibilityLabel="Show answer options"
        >
          <Text style={styles.revealTitle}>Think of your answer first</Text>
          <Text style={styles.revealAction}>Show answer options</Text>
        </Touchable>
      ) : (
      <View style={styles.optionsContainer}>
        {question.options.map((opt, i) => (
          <Touchable
            key={i}
            style={getOptionStyle(i)}
            onPress={() => (isMulti ? toggleMulti(i) : handleSinglePress(i))}
            disabled={isAnswered}
            accessibilityRole="button"
            accessibilityLabel={`Option ${OPTION_LETTERS[i]}: ${opt.text}`}
          >
            <View style={[styles.optionBullet, isMulti && styles.optionBulletCheckbox]}>
              {isMulti && pendingMulti.has(i) && (
                <Text style={styles.checkmark}>✓</Text>
              )}
              {!isMulti && <Text style={styles.optionLetter}>{OPTION_LETTERS[i]}</Text>}
            </View>
            <View style={styles.optionBody}>
              <Text style={styles.optionText}>{opt.text}</Text>
              {isAnswered && opt.note ? <Text style={styles.optionNote}>{opt.note}</Text> : null}
            </View>
          </Touchable>
        ))}
      </View>
      )}

      {isAnswered ? (
        <>
          {answered && (
            <View style={[styles.feedback, answered.isCorrect ? styles.feedbackOk : styles.feedbackNo]}>
              <Text style={styles.feedbackLabel}>
                {answered.isCorrect ? '✓  Correct' : '✗  Not quite'}
              </Text>
              {!answered.isCorrect && (
                <Text style={styles.feedbackText}>
                  Correct answer:{' '}
                  {question.options
                    .map((o, i) => (o.isCorrect ? `${OPTION_LETTERS[i]}. ${o.text}` : null))
                    .filter(Boolean)
                    .join(';  ')}
                </Text>
              )}
            </View>
          )}
          <Button label="Continue  →" onPress={onNext} style={styles.nextBtn} />
        </>
      ) : isMulti ? (
        <View style={styles.actionRow}>
          <Touchable onPress={onSkip} style={styles.skipBtn}>
            <Text style={styles.skipText}>Skip</Text>
          </Touchable>
          <Button
            label="Submit"
            onPress={handleSubmitMulti}
            disabled={pendingMulti.size === 0}
            style={styles.submitBtn}
          />
        </View>
      ) : (
        <View style={styles.actionRowSingle}>
          <Touchable onPress={onSkip} style={styles.skipBtnSingle}>
            <Text style={styles.skipText}>Skip</Text>
          </Touchable>
        </View>
      )}
    </>
  );
}

function Passage({ text, mistake }: { text: string; mistake?: string }) {
  const at = mistake ? text.indexOf(mistake) : -1;
  return (
    <View style={styles.passage}>
      <Text style={styles.passageText}>
        {at === -1 || !mistake ? (
          text
        ) : (
          <>
            {text.slice(0, at)}
            <Text style={styles.passageMistake}>{mistake}</Text>
            {text.slice(at + mistake.length)}
          </>
        )}
      </Text>
    </View>
  );
}

function shuffled<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = a[i] as T;
    a[i] = a[j] as T;
    a[j] = tmp;
  }
  return a;
}

const WRONG_FLASH_MS = 650;

// Tap a photo, then its name (either order). A right link locks both; a
// wrong one flashes red and counts as a slip. Finishing with no slips is a
// correct answer.
function MatchPairsView({
  question,
  answerState,
  onComplete,
  onSkip,
  onNext,
}: {
  question: MatchPairsQuestion;
  answerState: AnswerState;
  onComplete: (mistakes: number) => void;
  onSkip: () => void;
  onNext: () => void;
}) {
  const photoOrder = useMemo(() => shuffled(question.pairs), [question.pairs]);
  const nameOrder = useMemo(() => shuffled(question.pairs), [question.pairs]);
  const isDone = answerState.status === 'answered_mc' || answerState.status === 'skipped';
  const [matched, setMatched] = useState<Set<string>>(new Set());
  const [photoSel, setPhotoSel] = useState<string | null>(null);
  const [nameSel, setNameSel] = useState<string | null>(null);
  const [wrong, setWrong] = useState<{ photo: string; name: string } | null>(null);
  const mistakesRef = useRef(0);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (flashTimer.current) clearTimeout(flashTimer.current);
  }, []);

  const resolve = (photo: string, name: string) => {
    setPhotoSel(null);
    setNameSel(null);
    if (photo === name) {
      const next = new Set(matched).add(photo);
      setMatched(next);
      if (next.size === question.pairs.length) onComplete(mistakesRef.current);
      return;
    }
    mistakesRef.current++;
    setWrong({ photo, name });
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setWrong(null), WRONG_FLASH_MS);
  };

  const tapPhoto = (id: string) => {
    if (isDone || matched.has(id)) return;
    if (nameSel) resolve(id, nameSel);
    else setPhotoSel((cur) => (cur === id ? null : id));
  };
  const tapName = (id: string) => {
    if (isDone || matched.has(id)) return;
    if (photoSel) resolve(photoSel, id);
    else setNameSel((cur) => (cur === id ? null : id));
  };

  const answered = answerState.status === 'answered_mc' ? answerState : null;
  const isLocked = (id: string) => isDone || matched.has(id);
  const tileStyle = (id: string, selected: boolean, isWrong: boolean) => [
    styles.matchTile,
    selected && styles.optionPending,
    isWrong && styles.optionWrong,
    // Mid-play, matched pairs fade back so the open ones stand out; once
    // it's finished everything returns to full strength as the answer key.
    matched.has(id) && !isDone && styles.matchLocked,
    isDone && answerState.status !== 'skipped' && styles.matchDone,
  ];

  return (
    <>
      {!isDone && <Text style={styles.hint}>Tap a photo, then its name</Text>}
      <View style={styles.matchColumns}>
        <View style={styles.matchColPhotos}>
          {photoOrder.map((p) => (
            <Touchable
              key={p.id}
              style={tileStyle(p.id, photoSel === p.id, wrong?.photo === p.id)}
              onPress={() => tapPhoto(p.id)}
              disabled={isLocked(p.id)}
              accessibilityRole="button"
              accessibilityLabel={isLocked(p.id) ? `Photo of ${p.label}` : 'Photo'}
            >
              <Image source={{ uri: p.imageUrl }} style={styles.matchImage} contentFit="cover" transition={150} />
            </Touchable>
          ))}
        </View>
        <View style={styles.matchColNames}>
          {/* Once finished, each name sits beside its own photo so the
              answer reads row by row. */}
          {(isDone ? photoOrder : nameOrder).map((p) => (
            <Touchable
              key={p.id}
              style={[...tileStyle(p.id, nameSel === p.id, wrong?.name === p.id), styles.matchName]}
              onPress={() => tapName(p.id)}
              disabled={isLocked(p.id)}
              accessibilityRole="button"
              accessibilityLabel={p.label}
            >
              <Text style={styles.matchNameText} numberOfLines={3}>
                {p.label}
              </Text>
            </Touchable>
          ))}
        </View>
      </View>

      {isDone ? (
        <>
          {answered && (
            <View style={[styles.feedback, answered.isCorrect ? styles.feedbackOk : styles.feedbackNo]}>
              <Text style={styles.feedbackLabel}>
                {answered.isCorrect ? '✓  All matched' : '✗  Matched, with a few slips'}
              </Text>
              {!answered.isCorrect && (
                <Text style={styles.feedbackText}>
                  A mixed-up pair counts as a miss, so this set comes back for review.
                </Text>
              )}
            </View>
          )}
          <Button label="Continue  →" onPress={onNext} style={styles.nextBtn} />
        </>
      ) : (
        <View style={styles.actionRowSingle}>
          <Touchable onPress={onSkip} style={styles.skipBtnSingle}>
            <Text style={styles.skipText}>Skip</Text>
          </Touchable>
        </View>
      )}
    </>
  );
}

const VERDICT_LABELS: Record<OpenAnswerGrade['verdict'], string> = {
  nailed: '✓  Nailed it',
  close: '✓  Close enough',
  partial: '✗  Partly there',
  missed: '✗  Not quite',
};

function GradeCard({ grade }: { grade: OpenAnswerGrade }) {
  const passed = grade.verdict === 'nailed' || grade.verdict === 'close';
  return (
    <View style={[styles.feedback, passed ? styles.feedbackOk : styles.feedbackNo, styles.gradeCard]}>
      <View style={styles.gradeHead}>
        <Text style={styles.feedbackLabel}>{VERDICT_LABELS[grade.verdict]}</Text>
        <Text style={styles.gradeScore}>{grade.score}%</Text>
      </View>
      <View style={styles.gradeTrack}>
        <View
          style={[
            styles.gradeFill,
            { width: `${grade.score}%`, backgroundColor: passed ? C.primary : C.error },
          ]}
        />
      </View>
      {grade.missedPoints.length > 0 && (
        <Text style={styles.feedbackText}>Missing: {grade.missedPoints.join(' · ')}</Text>
      )}
    </View>
  );
}

function OpenAnswerView({
  question,
  answerState,
  onReveal,
  onSkip,
  onNext,
}: {
  question: OpenAnswerQuestion;
  answerState: AnswerState;
  onReveal: (text: string, grade?: OpenAnswerGrade) => void;
  onSkip: () => void;
  onNext: () => void;
}) {
  const [text, setText] = useState(
    answerState.status === 'answered_open' ? answerState.writtenAnswer : '',
  );
  const [grading, setGrading] = useState(false);
  const isSkipped = answerState.status === 'skipped';
  const isRevealed = answerState.status === 'answered_open' && answerState.revealed;
  const isDone = isSkipped || isRevealed;
  const grade = answerState.status === 'answered_open' ? answerState.grade : undefined;
  const hasText = text.trim().length > 0;

  // With something written, grade it first (Jev answers in well under a
  // second); with nothing written, just show the model answer.
  const check = async () => {
    if (!hasText) {
      onReveal(text);
      return;
    }
    setGrading(true);
    const result = await gradeOpenAnswer(question.question, question.modelAnswer, text);
    setGrading(false);
    onReveal(text, result ?? undefined);
  };

  return (
    <>
      <TextInput
        style={[styles.textarea, isDone && styles.textareaDisabled]}
        value={text}
        onChangeText={setText}
        multiline
        numberOfLines={5}
        placeholder="Write your answer here…"
        placeholderTextColor={C.textMuted}
        editable={!isDone}
        textAlignVertical="top"
        accessibilityLabel="Open answer text input"
      />

      {isDone ? (
        <>
          {grade && <GradeCard grade={grade} />}
          {isRevealed && (
            <View style={styles.modelAnswer}>
              <Text style={styles.modelAnswerLabel}>Model Answer</Text>
              <Text style={styles.modelAnswerText}>{question.modelAnswer || '—'}</Text>
            </View>
          )}
          <Button label="Continue  →" onPress={onNext} style={styles.nextBtn} />
        </>
      ) : (
        <View style={styles.actionRow}>
          <Touchable onPress={onSkip} style={styles.skipBtn}>
            <Text style={styles.skipText}>Skip</Text>
          </Touchable>
          <Button
            label={grading ? 'Checking…' : hasText ? 'Check my answer' : 'Show model answer'}
            onPress={() => void check()}
            disabled={grading}
            style={styles.submitBtn}
          />
        </View>
      )}
    </>
  );
}

export function QuizQuestionScreen({
  question,
  questionNumber,
  totalQuestions,
  correctCount,
  answeredCount,
  answerState,
  hasPrev,
  onAnswerMC,
  onAnswerMatch,
  onRevealOpen,
  onSkip,
  onNext,
  onPrev,
  onExit,
  setLabel,
  badge,
}: QuizQuestionScreenProps) {
  const [showExitModal, setShowExitModal] = useState(false);
  // One seed per Quiz screen visit: a session keeps its hidden-options picks;
  // the next session hides a different third.
  const [revealSeed] = useState(() => String(Date.now()));

  const pctCorrect = answeredCount > 0 ? Math.round((correctCount / answeredCount) * 100) : null;

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.scoreRow}>
          <Text style={styles.scorePill}>
            {correctCount}/{answeredCount}
            {pctCorrect !== null ? <Text style={styles.scorePct}>  {pctCorrect}%</Text> : null}
          </Text>
        </View>
        <View style={styles.headerRight}>
          <Text style={styles.questionCounter}>
            {setLabel ? `${setLabel}  ·  ` : ''}
            {questionNumber} / {totalQuestions}
          </Text>
          <Touchable
            feedback="tint"
            onPress={() => setShowExitModal(true)}
            style={styles.exitBtn}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            accessibilityRole="button"
            accessibilityLabel="Exit quiz"
          >
            <Text style={styles.exitBtnText}>✕</Text>
          </Touchable>
        </View>
      </View>

      <ProgressBar current={questionNumber - 1} total={totalQuestions} />

      {/* Card */}
      <View style={styles.card}>
        {/* Meta row */}
        <View style={styles.meta}>
          {question.topics[0] ? (
            <Text style={styles.metaCategory}>{question.topics[0]}</Text>
          ) : null}
          {badge ? (
            <View style={styles.reviewBadge}>
              <Text style={styles.reviewBadgeText}>{badge}</Text>
            </View>
          ) : null}
          <View style={styles.formatBadge}>
            <Text style={styles.formatBadgeText}>
              {question.passage ? 'Spot the Mistake' : FORMAT_LABELS[question.format]}
            </Text>
          </View>
          {question.item ? (
            <Text style={styles.metaItem}>{question.item}</Text>
          ) : null}
        </View>

        {/* Question text */}
        <Text style={styles.questionText}>{question.question}</Text>

        {question.passage ? (
          <Passage
            text={question.passage}
            // Revealed once answered: the wrong phrase is the correct option.
            mistake={
              answerState.status !== 'unanswered' && question.format !== 'OA' && question.format !== 'MP'
                ? question.options.find((o) => o.isCorrect)?.text
                : undefined
            }
          />
        ) : null}

        {/* Image */}
        {question.imageUrl ? (
          <View style={[styles.imageWrap, question.imageWidth ? styles.photoWrap : null]}>
            {/* Menu photos fill a fixed 4:3 frame (cropping a little of a
                portrait shot) so the options stay above the fold. */}
            <ImageWithFallback
              uri={question.imageUrl}
              aspectRatio={question.imageWidth ? 4 / 3 : 16 / 9}
              contentFit={question.imageWidth ? 'cover' : 'contain'}
              accessibilityLabel={question.imageWidth ? 'Photo of the menu item' : 'Question image'}
            />
          </View>
        ) : null}

        {/* Divider */}
        <View style={styles.divider} />

        {/* Answer area */}
        {/* Keyed per question so in-progress picks (multi-select, match
            links) never carry over to the next question. */}
        {question.format === 'MP' ? (
          <MatchPairsView
            key={`${question.sourceType}:${question.id}:${questionNumber}`}
            question={question}
            answerState={answerState}
            onComplete={onAnswerMatch}
            onSkip={onSkip}
            onNext={onNext}
          />
        ) : question.format === 'OA' ? (
          <OpenAnswerView
            key={`${question.sourceType}:${question.id}:${questionNumber}`}
            question={question as OpenAnswerQuestion}
            answerState={answerState}
            onReveal={onRevealOpen}
            onSkip={onSkip}
            onNext={onNext}
          />
        ) : (
          <MultipleChoiceView
            key={`${question.sourceType}:${question.id}:${questionNumber}`}
            question={question as MultipleChoiceQuestion}
            answerState={answerState}
            onAnswer={onAnswerMC}
            onSkip={onSkip}
            onNext={onNext}
            revealSeed={revealSeed}
          />
        )}
      </View>

      {hasPrev && (
        <Touchable onPress={onPrev} style={styles.prevBtn}>
          <Text style={styles.prevBtnText}>← Previous</Text>
        </Touchable>
      )}

      <Modal visible={showExitModal} transparent animationType="fade" onRequestClose={() => setShowExitModal(false)}>
        <View style={styles.overlay}>
          <View style={styles.confirmCard}>
            <Text style={styles.confirmTitle}>Leave quiz?</Text>
            <Text style={styles.confirmBody}>Your progress will be saved.</Text>
            <View style={styles.confirmBtns}>
              <Touchable feedback="tint" style={styles.confirmBtnKeep} onPress={() => setShowExitModal(false)}>
                <Text style={styles.confirmBtnKeepText}>Keep going</Text>
              </Touchable>
              <Touchable feedback="tint" style={styles.confirmBtnLeave} onPress={() => { setShowExitModal(false); onExit(); }}>
                <Text style={styles.confirmBtnLeaveText}>Leave</Text>
              </Touchable>
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  revealButton: {
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: C.borderBright,
    borderRadius: 14,
    paddingVertical: 22,
    paddingHorizontal: 16,
    alignItems: 'center',
    gap: 6,
    backgroundColor: C.surface,
  },
  revealTitle: { fontSize: 14, fontFamily: FONT.medium, color: C.textSub },
  revealAction: { fontSize: 16, fontFamily: FONT.bold, color: C.primary },
  scroll: { flex: 1 },
  content: { padding: 16, paddingBottom: 48, maxWidth: 820, width: '100%', alignSelf: 'center' },

  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  scoreRow:       { flexDirection: 'row', alignItems: 'center' },
  scorePill:      { fontSize: 15, color: C.text, fontFamily: FONT.bold },
  scorePct:       { color: C.primary, fontFamily: FONT.bold },
  headerRight:    { flexDirection: 'row', alignItems: 'center', gap: 12 },
  questionCounter:{ fontSize: 13, color: C.textSub, fontFamily: FONT.medium },
  exitBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  exitBtnText: { fontSize: 16, color: C.textSub, fontFamily: FONT.semiBold },

  card: {
    backgroundColor: 'transparent',
    borderWidth: 0,
    borderRadius: 0,
    padding: 0,
    paddingTop: 8,
    marginBottom: 12,
  },

  meta:        { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14, alignItems: 'center' },
  metaCategory:{ fontSize: 10.5, letterSpacing: 1.5, textTransform: 'uppercase', color: C.greenLabel, fontFamily: FONT.bold },
  formatBadge: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 6,
    backgroundColor: C.primaryMuted,
  },
  reviewBadge: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 6,
    backgroundColor: C.goldMuted,
  },
  reviewBadgeText: { fontSize: 10.5, color: C.goldText, fontFamily: FONT.bold, letterSpacing: 1.5, textTransform: 'uppercase' },
  formatBadgeText: { fontSize: 10.5, color: C.greenLabel, fontFamily: FONT.bold, letterSpacing: 1.5, textTransform: 'uppercase' },
  metaItem: { fontSize: 11, color: C.textMuted, fontFamily: FONT.regular },

  imageWrap: { marginBottom: 16, borderRadius: 10, overflow: 'hidden' },
  passage: {
    marginBottom: 16,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderLeftWidth: 3,
    borderLeftColor: C.borderBright,
    backgroundColor: C.surface,
    borderRadius: 8,
  },
  passageText: { fontSize: 15.5, lineHeight: 24, color: C.textBody, fontFamily: FONT.medium },
  passageMistake: {
    color: C.error,
    backgroundColor: C.errorMuted,
    fontFamily: FONT.bold,
    textDecorationLine: 'line-through',
  },
  photoWrap: { width: '100%', maxWidth: 440, alignSelf: 'center' },

  // Capped so desktop doesn't blow four photos up to poster size.
  pictureGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
  },
  pictureOption: {
    width: '48%',
    flexGrow: 1,
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: 8,
    padding: 6,
  },
  pictureFrame: { aspectRatio: 1, borderRadius: 8, overflow: 'hidden', backgroundColor: C.track },
  pictureImage: { width: '100%', height: '100%' },
  pictureLetter: {
    position: 'absolute',
    top: 6,
    left: 6,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.92)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pictureName: {
    fontSize: 13,
    color: C.text,
    fontFamily: FONT.semiBold,
    lineHeight: 18,
    paddingHorizontal: 4,
    paddingBottom: 2,
  },

  matchColumns: { flexDirection: 'row', gap: 10, width: '100%', maxWidth: 560, alignSelf: 'center' },
  matchColPhotos: { flex: 4, gap: 8 },
  matchColNames: { flex: 6, gap: 8 },
  matchTile: {
    height: 84,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
    overflow: 'hidden',
  },
  matchImage: { width: '100%', height: '100%' },
  matchName: { justifyContent: 'center', paddingHorizontal: 12 },
  matchNameText: { fontSize: 14, color: C.text, fontFamily: FONT.semiBold, lineHeight: 19 },
  matchLocked: { borderColor: C.accent, borderWidth: 1.5, opacity: 0.45 },
  matchDone: { borderColor: C.accent, borderWidth: 1.5, backgroundColor: C.accentMuted },

  questionText: {
    fontSize: 19,
    lineHeight: 26,
    color: C.text,
    fontFamily: FONT.extraBold,
    marginBottom: 16,
  },

  divider: {
    height: 1,
    backgroundColor: C.border,
    marginBottom: 18,
  },

  hint: {
    fontSize: 12,
    color: C.gold,
    fontFamily: FONT.medium,
    marginBottom: 12,
    letterSpacing: 0.2,
  },

  optionsContainer: { gap: 8 },
  option: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingVertical: 14,
    paddingHorizontal: 15,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  optionPending: {
    borderWidth: 1.5,
    borderColor: C.primary,
    backgroundColor: C.primaryMuted,
  },
  optionCorrect: {
    borderWidth: 1.5,
    borderColor: C.accent,
    backgroundColor: C.accentMuted,
  },
  optionWrong: {
    borderWidth: 1.5,
    borderColor: C.error,
    backgroundColor: C.errorMuted,
  },
  optionDim: { opacity: 0.4 },

  optionBullet: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: C.borderBright,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
    flexShrink: 0,
  },
  optionBulletCheckbox: {
    borderRadius: 6,
  },
  optionLetter: {
    fontSize: 11,
    color: C.textSub,
    fontFamily: FONT.bold,
  },
  checkmark: { fontSize: 12, color: C.primary, fontFamily: FONT.bold },
  optionBody: { flex: 1, gap: 2 },
  optionText: { color: C.text, fontSize: 14.5, fontFamily: FONT.semiBold, lineHeight: 21 },
  optionNote: { color: C.error, fontSize: 12.5, fontFamily: FONT.semiBold },

  feedback: {
    marginTop: 16,
    paddingVertical: 2,
    paddingLeft: 12,
    borderLeftWidth: 3,
  },
  feedbackOk: {
    borderLeftColor: C.primary,
  },
  feedbackNo: {
    borderLeftColor: C.error,
  },
  feedbackLabel: {
    fontSize: 12,
    letterSpacing: 1,
    textTransform: 'uppercase',
    color: C.text,
    fontFamily: FONT.bold,
    marginBottom: 4,
  },
  feedbackText: { fontSize: 13, color: C.textBody, fontFamily: FONT.regular, lineHeight: 20 },

  gradeCard: { marginTop: 0, marginBottom: 4, gap: 6 },
  gradeHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  gradeScore: { fontSize: 13, fontFamily: FONT.bold, color: C.text },
  gradeTrack: { height: 4, borderRadius: 2, backgroundColor: C.track, overflow: 'hidden' },
  gradeFill: { height: 4, borderRadius: 2 },
  modelAnswer: {
    marginTop: 14,
    padding: 14,
    backgroundColor: C.goldMuted,
    borderLeftWidth: 3,
    borderLeftColor: C.gold,
    borderRadius: 10,
  },
  modelAnswerLabel: {
    fontSize: 10,
    letterSpacing: 2,
    textTransform: 'uppercase',
    color: C.gold,
    fontFamily: FONT.semiBold,
    marginBottom: 6,
  },
  modelAnswerText: { fontSize: 14, color: C.text, fontFamily: FONT.regular, lineHeight: 22 },

  textarea: {
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 14,
    color: C.text,
    fontSize: 15,
    fontFamily: FONT.regular,
    minHeight: 120,
    lineHeight: 23,
    marginBottom: 14,
  },
  textareaDisabled: { opacity: 0.55 },

  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 14,
  },
  actionRowSingle: {
    flexDirection: 'row',
    marginTop: 14,
  },
  submitBtn: { flex: 5 },
  skipBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderWidth: 1,
    borderColor: C.borderBright,
    borderRadius: 10,
    backgroundColor: C.surface,
    minHeight: 50,
  },
  skipBtnSingle: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: C.borderBright,
    borderRadius: 10,
    backgroundColor: C.surface,
  },
  skipText: {
    fontSize: 14,
    fontFamily: FONT.bold,
    color: C.textSub,
  },
  nextBtn: { marginTop: 14 },

  prevBtn:     { paddingVertical: 12, alignItems: 'center' },
  prevBtnText: { color: C.textMuted, fontSize: 13, fontFamily: FONT.medium },

  overlay: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center', justifyContent: 'center', padding: 32,
  },
  confirmCard: {
    backgroundColor: C.surface, borderRadius: 20, padding: 24,
    width: '100%', maxWidth: 340, borderWidth: 1, borderColor: C.border,
  },
  confirmTitle:        { fontSize: 18, fontFamily: FONT.semiBold, color: C.text, marginBottom: 8 },
  confirmBody:         { fontSize: 14, color: C.textSub, fontFamily: FONT.regular, marginBottom: 24, lineHeight: 20 },
  confirmBtns:         { flexDirection: 'row', gap: 10 },
  confirmBtnKeep:      { flex: 1, paddingVertical: 13, borderRadius: 12, borderWidth: 1, borderColor: C.border, alignItems: 'center' },
  confirmBtnKeepText:  { color: C.textSub, fontSize: 15, fontFamily: FONT.medium },
  confirmBtnLeave:     { flex: 1, paddingVertical: 13, borderRadius: 12, backgroundColor: C.error, alignItems: 'center' },
  confirmBtnLeaveText: { color: '#fff', fontSize: 15, fontFamily: FONT.semiBold },
});

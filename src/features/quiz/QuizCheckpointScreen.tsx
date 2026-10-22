import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  Animated,
  AccessibilityInfo,
  Easing,
  Platform,
} from 'react-native';
import type { MultipleChoiceQuestion, QuizResults, QuizSession } from '../../types/quiz';
import type { GamificationResult } from '../../services/gamificationService';
import { Button } from '../../components/ui/Button';
import { Touchable } from '../../components/ui/Touchable';
import { C, FONT, LABEL } from '../../constants/theme';

export const CHECKPOINT_AUTO_CONTINUE_MS = 3000;

interface QuizCheckpointScreenProps {
  session: QuizSession;
  results: QuizResults;
  gamificationResult: GamificationResult | null;
  /** Running tally for the whole run, this set included. */
  runCorrect: number;
  runAnswered: number;
  /** What the next set holds, e.g. "2 reviews of earlier misses + 8 new". null = nothing left to ask. */
  upNext: string | null;
  onContinue: () => void;
  onExit: () => void;
}

// Shown between sets of the continuous stream instead of a full results page:
// a quick score + coins beat, then the next set starts on its own. Any tap
// (or opening the misses) stops the countdown so nobody gets yanked forward
// while reading.
export function QuizCheckpointScreen({
  session,
  results,
  gamificationResult,
  runCorrect,
  runAnswered,
  upNext,
  onContinue,
  onExit,
}: QuizCheckpointScreenProps) {
  const [paused, setPaused] = useState(false);
  const [showMisses, setShowMisses] = useState(false);
  const progress = useRef(new Animated.Value(0)).current;
  const continuedRef = useRef(false);
  const onContinueRef = useRef(onContinue);
  onContinueRef.current = onContinue;

  const continueOnce = () => {
    if (continuedRef.current) return;
    continuedRef.current = true;
    onContinueRef.current();
  };

  // Screen-reader users get no countdown — auto-advancing would cut off
  // whatever is being read out. Native only: react-native-web's
  // isScreenReaderEnabled always resolves true.
  useEffect(() => {
    if (Platform.OS === 'web') return;
    let cancelled = false;
    AccessibilityInfo.isScreenReaderEnabled()
      .then((on) => {
        if (on && !cancelled) setPaused(true);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const canAutoContinue = !paused && upNext !== null;
  useEffect(() => {
    if (!canAutoContinue) return;
    const anim = Animated.timing(progress, {
      toValue: 1,
      duration: CHECKPOINT_AUTO_CONTINUE_MS,
      easing: Easing.linear,
      useNativeDriver: false,
    });
    anim.start(({ finished }) => {
      if (finished) continueOnce();
    });
    return () => anim.stop();
  }, [canAutoContinue, progress]);

  const pause = () => setPaused(true);
  const runPct = runAnswered > 0 ? Math.round((runCorrect / runAnswered) * 100) : null;
  const setNumber = session.stream?.setNumber ?? 1;
  const misses = results.incorrectIndices.flatMap((i) => {
    const q = session.questions[i];
    const a = session.answers[i];
    // Match pairs are left out — every pair ends up matched, so there's no
    // "you said X" to show.
    if (!q || q.format === 'OA' || q.format === 'MP' || a?.status !== 'answered_mc') return [];
    return [{ q: q as MultipleChoiceQuestion, selected: a.selectedIndices }];
  });

  const headline =
    results.answeredQuestions === 0
      ? 'Set skipped'
      : results.score === 100
        ? 'Perfect set'
        : results.score >= 80
          ? 'Nice set'
          : results.score >= 50
            ? 'Set done'
            : 'Tough set';

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
      <Touchable feedback={false} onPress={pause} style={styles.card} accessibilityLabel="Pause">
        <Text style={styles.eyebrow}>
          {session.isQuizOfDay ? 'Daily challenge complete' : `Set ${setNumber} complete`}
        </Text>
        <Text style={styles.headline}>{headline}</Text>

        <View style={styles.statRow}>
          <View style={styles.stat}>
            <Text style={styles.statValue}>
              {results.correctCount}/{results.answeredQuestions}
            </Text>
            <Text style={styles.statLabel}>This set</Text>
          </View>
          <View style={styles.stat}>
            <Text style={styles.statValue}>
              {gamificationResult ? `+${gamificationResult.pointsAwarded}` : '…'}
            </Text>
            <Text style={styles.statLabel}>Coins</Text>
          </View>
          <View style={styles.stat}>
            <Text style={styles.statValue}>{runPct !== null ? `${runPct}%` : '—'}</Text>
            <Text style={styles.statLabel}>
              {setNumber > 1 ? `Run · ${runAnswered} answers` : 'Accuracy'}
            </Text>
          </View>
        </View>

        {gamificationResult &&
          (gamificationResult.currentStreak > 0 || gamificationResult.newlyUnlocked.length > 0) && (
            <View style={styles.chips}>
              {gamificationResult.currentStreak > 0 && (
                <View style={styles.chip}>
                  <Text style={styles.chipText}>
                    🔥 {gamificationResult.currentStreak}-day streak
                  </Text>
                </View>
              )}
              {gamificationResult.newlyUnlocked.map((a) => (
                <View key={a.code} style={[styles.chip, styles.chipGold]}>
                  <Text style={styles.chipText}>
                    {a.icon} {a.name}
                  </Text>
                </View>
              ))}
            </View>
          )}

        {upNext !== null ? (
          <View style={styles.next}>
            <Text style={styles.nextText}>
              <Text style={styles.nextLabel}>Up next </Text>
              {upNext}
            </Text>
            {!paused && (
              <View style={styles.track}>
                <Animated.View
                  style={[
                    styles.fill,
                    {
                      width: progress.interpolate({
                        inputRange: [0, 1],
                        outputRange: ['0%', '100%'],
                      }),
                    },
                  ]}
                />
              </View>
            )}
          </View>
        ) : (
          <Text style={styles.nextText}>
            That’s every question for now. New ones land as your menu and SOPs grow.
          </Text>
        )}

        <View style={styles.btnRow}>
          <Button label="Back to hub" variant="secondary" onPress={onExit} style={styles.btn} />
          {upNext !== null && (
            <Button
              label={paused ? 'Keep going  →' : 'Next set  →'}
              onPress={continueOnce}
              style={styles.btn}
            />
          )}
        </View>
        {!paused && upNext !== null && <Text style={styles.tapHint}>Tap anywhere to pause</Text>}
      </Touchable>

      {misses.length > 0 && (
        <>
          <Touchable
            feedback="tint"
            style={styles.missToggle}
            onPress={() => {
              pause();
              setShowMisses((v) => !v);
            }}
            accessibilityRole="button"
          >
            <Text style={styles.missToggleText}>
              {showMisses ? 'Hide' : 'See'} what you missed ({misses.length})
            </Text>
          </Touchable>
          {showMisses &&
            misses.map(({ q, selected }) => (
              <View key={q.id} style={styles.miss}>
                <Text style={styles.missQ}>{q.question}</Text>
                <Text style={styles.missWrong}>
                  You:{' '}
                  {selected
                    .map((i) => q.options[i]?.text)
                    .filter(Boolean)
                    .join(', ') || '—'}
                </Text>
                <Text style={styles.missRight}>
                  Answer:{' '}
                  {q.options
                    .filter((o) => o.isCorrect)
                    .map((o) => o.text)
                    .join(', ')}
                </Text>
              </View>
            ))}
          {showMisses && (
            <Text style={styles.missFoot}>
              Misses come back for review tomorrow, then in 3 and 7 days.
            </Text>
          )}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  content: {
    padding: 16,
    paddingBottom: 40,
    maxWidth: 560,
    width: '100%',
    alignSelf: 'center',
    gap: 12,
  },
  card: {
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 18,
    padding: 22,
    marginTop: 24,
    gap: 14,
  },
  eyebrow: { ...LABEL, color: C.greenLabel },
  headline: {
    fontFamily: FONT.extraBold,
    fontSize: 28,
    color: C.text,
    letterSpacing: -0.6,
    marginTop: -6,
  },

  statRow: { flexDirection: 'row', gap: 10 },
  stat: {
    flex: 1,
    backgroundColor: C.bg,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 12,
  },
  statValue: { fontFamily: FONT.extraBold, fontSize: 20, color: C.text },
  statLabel: { fontFamily: FONT.medium, fontSize: 11.5, color: C.textMuted, marginTop: 2 },

  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 20,
    backgroundColor: C.primaryMuted,
  },
  chipGold: { backgroundColor: C.goldMuted },
  chipText: { fontFamily: FONT.semiBold, fontSize: 12.5, color: C.text },

  next: { gap: 10 },
  nextLabel: { ...LABEL, color: C.textMuted },
  nextText: { fontFamily: FONT.medium, fontSize: 14, color: C.textBody, lineHeight: 20 },
  track: { height: 4, borderRadius: 2, backgroundColor: C.track, overflow: 'hidden' },
  fill: { height: 4, borderRadius: 2, backgroundColor: C.primary },

  btnRow: { flexDirection: 'row', gap: 10 },
  btn: { flex: 1 },
  tapHint: {
    fontFamily: FONT.regular,
    fontSize: 12,
    color: C.textMuted,
    textAlign: 'center',
    marginTop: -4,
  },

  missToggle: { paddingVertical: 10, alignItems: 'center' },
  missToggleText: { fontFamily: FONT.bold, fontSize: 13.5, color: C.greenLabel },
  miss: {
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    padding: 14,
    gap: 4,
  },
  missQ: { fontFamily: FONT.bold, fontSize: 14.5, color: C.text, lineHeight: 20, marginBottom: 4 },
  missWrong: { fontFamily: FONT.regular, fontSize: 13, color: C.error },
  missRight: { fontFamily: FONT.semiBold, fontSize: 13, color: C.primary },
  missFoot: { fontFamily: FONT.regular, fontSize: 12, color: C.textMuted, textAlign: 'center' },
});

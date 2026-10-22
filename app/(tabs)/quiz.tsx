import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQueryClient } from '@tanstack/react-query';
import { C } from '../../src/constants/theme';
import { useAuth } from '../../src/features/auth/AuthContext';
import { useLocation } from '../../src/contexts/LocationContext';
import { useQuizSession } from '../../src/features/quiz/useQuizSession';
import { useQuizOfDayQuestions, useQuizOfDayStatus } from '../../src/services/quizOfDayService';
import { todayUtcDateString } from '../../src/features/quiz/quizOfDaySeed';
import {
  useUserStats,
  useAllAchievements,
  useUserAchievements,
  useDailyQuests,
} from '../../src/services/gamificationService';
import {
  useMissedQuestions,
  useQuizHistory,
  fetchQuizHistory,
} from '../../src/services/missedQuestionsService';
import { fetchQuizQuestions, useQuizQuestions } from '../../src/services/quizService';
import { QUERY_KEYS } from '../../src/constants/queryKeys';
import {
  buildStreamSet,
  latestWrongKeys,
  questionKey,
  type HistoryEntry,
} from '../../src/features/quiz/streamFeed';
import { buildMenuVisualQuestions } from '../../src/features/quiz/menuVisualQuestions';
import { buildGuestQuestions } from '../../src/features/quiz/guestQuestions';
import { useConfirmedGuestTags } from '../../src/services/guestTagsService';
import { GuestTagsModal } from '../../src/features/quiz/admin/GuestTagsScreen';
import { useMenuItems } from '../../src/services/menuService';
import { QuizCheckpointScreen } from '../../src/features/quiz/QuizCheckpointScreen';
import { useQuizHubInsights } from '../../src/services/quizHubService';
import { QuizHubScreen, type PausedSessionSummary } from '../../src/features/quiz/QuizHubScreen';
import { QuizOptionsSheet, AchievementsSheet } from '../../src/features/quiz/QuizHubSheets';
import { QuizSetupScreen } from '../../src/features/quiz/QuizSetupScreen';
import { QuizQuestionScreen } from '../../src/features/quiz/QuizQuestionScreen';
import { QuizResultsScreen } from '../../src/features/quiz/QuizResultsScreen';
import { QuizReviewQueueModal } from '../../src/features/quiz/admin/QuizReviewQueueModal';
import { QuizBulkGenerateModal } from '../../src/features/quiz/admin/QuizBulkGenerateModal';
import { AdaptiveDifficultySettingsModal } from '../../src/features/profile/AdaptiveDifficultySettingsModal';
import { LoadingState } from '../../src/components/ui/LoadingState';
import type { ParsedQuestion, QuizFilters, QuizSession, StreamMeta } from '../../src/types/quiz';
import { gradedCorrectness } from '../../src/types/quiz';

const EMPTY_FILTERS: QuizFilters = {
  topics: [],
  positions: [],
  locations: [],
  item: '',
  randomizeOrder: false,
};
const achievementsSeenKey = (userId: string) => `quiz_achievements_seen_at:${userId}`;

interface PreparedSet {
  questions: ParsedQuestion[];
  qotd?: { date: string };
  meta: StreamMeta;
}

function countGraded(session: QuizSession): { correct: number; answered: number } {
  let correct = 0;
  let answered = 0;
  for (const a of session.answers) {
    const c = gradedCorrectness(a);
    if (c === null) continue;
    answered++;
    if (c) correct++;
  }
  return { correct, answered };
}

// Picks the next set of the continuous stream: today's daily challenge if
// it's still open (and wasn't just played), otherwise the spaced-review +
// fresh-question feed. `prev` is the set that just finished, null for the
// first set of a run.
function prepareStreamSet({
  prev,
  qotdOpen,
  qotdQuestions,
  pool,
  history,
}: {
  prev: QuizSession | null;
  qotdOpen: boolean;
  qotdQuestions: ParsedQuestion[];
  pool: ParsedQuestion[];
  history: HistoryEntry[];
}): PreparedSet | null {
  const prevMeta = prev?.stream;
  const tally = prev ? countGraded(prev) : { correct: 0, answered: 0 };
  const askedKeys = prevMeta?.askedKeys ?? [];
  const base = {
    setNumber: (prevMeta?.setNumber ?? 0) + 1,
    priorCorrect: (prevMeta?.priorCorrect ?? 0) + tally.correct,
    priorAnswered: (prevMeta?.priorAnswered ?? 0) + tally.answered,
  };

  // qotdStatus can lag a few seconds behind the save, so a just-finished
  // daily set also counts as done.
  if (qotdOpen && !prev?.isQuizOfDay && qotdQuestions.length > 0) {
    return {
      questions: qotdQuestions,
      qotd: { date: todayUtcDateString() },
      meta: {
        ...base,
        askedKeys: [...askedKeys, ...qotdQuestions.map(questionKey)],
        reviewKeys: [],
      },
    };
  }

  const next = buildStreamSet({ pool, history, excludeKeys: askedKeys });
  if (next.questions.length === 0) return null;
  return {
    questions: next.questions,
    meta: {
      ...base,
      askedKeys: [...askedKeys, ...next.questions.map(questionKey)],
      reviewKeys: next.reviewKeys,
    },
  };
}

function describeSet(set: PreparedSet): string {
  if (set.qotd) return `Today’s daily challenge · ${set.questions.length} questions, +50 bonus`;
  const reviews = set.meta.reviewKeys.length;
  const rest = set.questions.length - reviews;
  if (reviews === 0) return `${rest} more questions`;
  return `${reviews} review${reviews === 1 ? '' : 's'} of earlier misses · ${rest} more`;
}

export default function QuizTab() {
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  const isQotdMode = mode === 'qotd';
  const { user, isAdmin, fullName } = useAuth();
  const { location, position } = useLocation();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();

  // 'playing' = the question/results screen is in front. An unfinished
  // session can exist while view === 'hub' — that's a paused round, surfaced
  // by the banner's Continue button.
  const [view, setView] = useState<'hub' | 'setup' | 'playing'>('hub');
  const [showOptions, setShowOptions] = useState(false);
  const [showAchievements, setShowAchievements] = useState(false);
  const [showReviewQueue, setShowReviewQueue] = useState(false);
  const [showBulkGenerate, setShowBulkGenerate] = useState(false);
  const [showAdaptiveDifficulty, setShowAdaptiveDifficulty] = useState(false);
  const [showGuestTags, setShowGuestTags] = useState(false);

  const {
    session,
    isComplete,
    results,
    gamificationResult,
    startSession,
    answerMC,
    answerMatch,
    revealOpenAnswer,
    skipQuestion,
    goToNext,
    goToPrev,
    endSession,
  } = useQuizSession();

  const { data: qotdQuestions } = useQuizOfDayQuestions(location, position);
  const { data: qotdStatus } = useQuizOfDayStatus(user?.id);
  const { data: userStats } = useUserStats(user?.id);
  const { data: insights } = useQuizHubInsights(user?.id);
  const { data: dailyQuests } = useDailyQuests(user?.id);
  const { data: allAchievements } = useAllAchievements();
  const { data: userAchievements } = useUserAchievements(user?.id);
  const { data: storedMissed } = useMissedQuestions(user?.id);
  const { data: questionPool } = useQuizQuestions(location, position);
  const { data: quizHistory } = useQuizHistory(user?.id);
  const { data: menuItems } = useMenuItems(location);
  const { data: guestTags } = useConfirmedGuestTags(!!user);

  // Photo and guest-recommendation questions are rebuilt from the menu on
  // the fly (nothing stored),
  // so they join the stream pool here, and their misses are found from
  // answer history rather than a question-table lookup.
  const generatedQuestions = useMemo(
    () => [
      ...(menuItems ? buildMenuVisualQuestions(menuItems, location) : []),
      ...(menuItems && guestTags ? buildGuestQuestions(menuItems, guestTags) : []),
    ],
    [menuItems, location, guestTags],
  );
  const streamPool = useMemo(
    () => [...(questionPool ?? []), ...generatedQuestions],
    [questionPool, generatedQuestions],
  );
  const missedQuestions = useMemo(() => {
    if (!storedMissed) return undefined;
    const wrong = latestWrongKeys(quizHistory ?? []);
    return [...storedMissed, ...generatedQuestions.filter((q) => wrong.has(questionKey(q)))];
  }, [storedMissed, quizHistory, generatedQuestions]);

  const unlockedAt = useMemo(
    () => new Map((userAchievements ?? []).map((a) => [a.achievementId, a.unlockedAt])),
    [userAchievements],
  );

  // "New" achievements = unlocked since the user last opened the list. First
  // visit just records a baseline so existing unlocks don't all read as new.
  const [achievementsSeenAt, setAchievementsSeenAt] = useState<string | null>(null);
  useEffect(() => {
    if (!user) return;
    const key = achievementsSeenKey(user.id);
    AsyncStorage.getItem(key)
      .then((v) => {
        if (v) setAchievementsSeenAt(v);
        else {
          const now = new Date().toISOString();
          setAchievementsSeenAt(now);
          void AsyncStorage.setItem(key, now);
        }
      })
      .catch(() => {});
  }, [user]);
  const newAchievementCount = achievementsSeenAt
    ? [...unlockedAt.values()].filter((t) => t > achievementsSeenAt).length
    : 0;
  const handleOpenAchievements = () => {
    setShowAchievements(true);
    if (!user) return;
    const now = new Date().toISOString();
    setAchievementsSeenAt(now);
    void AsyncStorage.setItem(achievementsSeenKey(user.id), now).catch(() => {});
  };

  const play = useCallback(
    (
      questions: ParsedQuestion[],
      filters: QuizFilters,
      qotd?: { date: string },
      stream?: StreamMeta,
    ) => {
      startSession(questions, filters, qotd, stream);
      setView('playing');
    },
    [startSession],
  );

  const qotdOpen = qotdStatus ? !qotdStatus.completed : false;

  // Starts the first set of a new run. The pool/history may still be loading
  // if Continue is tapped right after opening the tab, so wait for them
  // (cache hits resolve immediately).
  const startStream = async () => {
    if (!user) return;
    const [storedPool, history] = await Promise.all([
      questionPool ??
        queryClient.fetchQuery({
          queryKey: QUERY_KEYS.quizQuestions(location, position),
          queryFn: () => fetchQuizQuestions(location, position),
        }),
      quizHistory ??
        queryClient.fetchQuery({ queryKey: QUERY_KEYS.quizHistory(user.id), queryFn: fetchQuizHistory }),
    ]).catch(() => [[], []] as [ParsedQuestion[], HistoryEntry[]]);
    const first = prepareStreamSet({
      prev: null,
      qotdOpen,
      qotdQuestions: qotdQuestions ?? [],
      pool: [...storedPool, ...generatedQuestions],
      history,
    });
    if (first) play(first.questions, EMPTY_FILTERS, first.qotd, first.meta);
    else setView('setup');
  };

  // The next set is chosen once, when the checkpoint appears, so its
  // "Up next" line describes exactly what Continue will start.
  const finishedStreamSession = view === 'playing' && session?.stream && isComplete ? session : null;
  const [nextSet, setNextSet] = useState<{ afterSessionId: string; set: PreparedSet | null } | null>(
    null,
  );
  useEffect(() => {
    if (!finishedStreamSession || nextSet?.afterSessionId === finishedStreamSession.sessionId) return;
    setNextSet({
      afterSessionId: finishedStreamSession.sessionId,
      set: prepareStreamSet({
        prev: finishedStreamSession,
        qotdOpen,
        qotdQuestions: qotdQuestions ?? [],
        pool: streamPool,
        history: quizHistory ?? [],
      }),
    });
  }, [finishedStreamSession, nextSet, qotdOpen, qotdQuestions, streamPool, quizHistory]);
  const preparedNext =
    nextSet && finishedStreamSession && nextSet.afterSessionId === finishedStreamSession.sessionId
      ? nextSet.set
      : undefined;

  const handleNextSet = () => {
    if (!finishedStreamSession) return;
    const next =
      preparedNext !== undefined
        ? preparedNext
        : prepareStreamSet({
            prev: finishedStreamSession,
            qotdOpen,
            qotdQuestions: qotdQuestions ?? [],
            pool: streamPool,
            history: quizHistory ?? [],
          });
    if (next) play(next.questions, EMPTY_FILTERS, next.qotd, next.meta);
  };

  const handleStartDailyQuiz = () => {
    void startStream();
  };

  // Deep-link from Home's Quiz-of-Day card: auto-start once per mount, and
  // only if today's isn't already done — otherwise land on the hub instead
  // of silently restarting a completed quiz. Guarded by a ref (not just
  // `!session` in the deps) so exiting an in-progress QOTD session doesn't
  // re-trigger this on the next render. A paused session of any kind wins:
  // the hub shows it with Continue rather than overwriting it.
  const autoStartAttempted = useRef(false);
  useEffect(() => {
    if (!isQotdMode || autoStartAttempted.current) return;
    if (session) {
      autoStartAttempted.current = true;
      return;
    }
    if (qotdQuestions === undefined || qotdStatus === undefined) return;
    autoStartAttempted.current = true;
    if (!qotdStatus.completed && qotdQuestions.length > 0) {
      play(qotdQuestions, EMPTY_FILTERS, { date: todayUtcDateString() }, {
        setNumber: 1,
        priorCorrect: 0,
        priorAnswered: 0,
        askedKeys: qotdQuestions.map(questionKey),
        reviewKeys: [],
      });
    }
  }, [isQotdMode, session, qotdQuestions, qotdStatus, play]);

  const handleFinish = async () => {
    await endSession();
    setView('hub');
  };

  const handlePracticeAgain = () => {
    if (!session) return;
    play(session.questions, session.filters);
  };

  const handleStartMissedPractice = () => {
    if (!missedQuestions || missedQuestions.length === 0) return;
    play(missedQuestions, { ...EMPTY_FILTERS, randomizeOrder: true });
  };

  // Banner Continue: resume a paused round, else jump into the stream
  // (which opens with today's challenge if it's still open).
  const handleContinue = () => {
    if (session && !isComplete) setView('playing');
    else void startStream();
  };

  const pausedSession: PausedSessionSummary | null =
    session && !isComplete
      ? {
          answered: session.answers.filter((a) => a.status !== 'unanswered').length,
          total: session.questions.length,
          isQuizOfDay: session.isQuizOfDay,
        }
      : null;

  // Header is hidden for this tab (the hub banner carries location/profile),
  // so full-screen quiz views pad for the status bar themselves.
  const padTop = { paddingTop: insets.top };

  // Waiting on the QOTD deep-link to resolve (loading data, deciding whether
  // to auto-start or fall through to the hub).
  if (isQotdMode && !autoStartAttempted.current && !session) {
    return (
      <View style={[styles.root, padTop]}>
        <LoadingState message="Loading today’s quiz…" />
      </View>
    );
  }

  // Stream set complete → checkpoint, which rolls into the next set
  if (finishedStreamSession && results) {
    const tally = countGraded(finishedStreamSession);
    const meta = finishedStreamSession.stream;
    return (
      <View style={[styles.root, padTop]}>
        <QuizCheckpointScreen
          // Remount per set so the countdown/paused state starts fresh.
          key={finishedStreamSession.sessionId}
          session={finishedStreamSession}
          results={results}
          gamificationResult={gamificationResult}
          runCorrect={(meta?.priorCorrect ?? 0) + tally.correct}
          runAnswered={(meta?.priorAnswered ?? 0) + tally.answered}
          upNext={preparedNext ? describeSet(preparedNext) : preparedNext === null ? null : '…'}
          onContinue={handleNextSet}
          onExit={handleFinish}
        />
      </View>
    );
  }

  // Session complete → show results
  if (view === 'playing' && session && isComplete && results) {
    return (
      <View style={[styles.root, padTop]}>
        <QuizResultsScreen
          session={session}
          results={results}
          gamificationResult={gamificationResult}
          onBackToHub={handleFinish}
          onPracticeAgain={session.isQuizOfDay ? undefined : handlePracticeAgain}
        />
      </View>
    );
  }

  // Active session → show question
  if (view === 'playing' && session) {
    const currentQuestion = session.questions[session.currentIndex];
    if (!currentQuestion) return null;

    const currentAnswer = session.answers[session.currentIndex] ?? { status: 'unanswered' };
    const { correct: correctCount, answered: answeredCount } = countGraded(session);
    // In the stream the header tally runs across every set of this run.
    const stream = session.stream;
    const isReview = !!stream?.reviewKeys.includes(questionKey(currentQuestion));

    return (
      <View style={[styles.root, padTop]}>
        <QuizQuestionScreen
          question={currentQuestion}
          questionNumber={session.currentIndex + 1}
          totalQuestions={session.questions.length}
          correctCount={correctCount + (stream?.priorCorrect ?? 0)}
          answeredCount={answeredCount + (stream?.priorAnswered ?? 0)}
          setLabel={stream ? (session.isQuizOfDay ? 'Daily' : `Set ${stream.setNumber}`) : undefined}
          badge={isReview ? 'Review' : undefined}
          answerState={currentAnswer}
          hasPrev={session.currentIndex > 0}
          onAnswerMC={answerMC}
          onAnswerMatch={answerMatch}
          onRevealOpen={revealOpenAnswer}
          onSkip={skipQuestion}
          onNext={goToNext}
          onPrev={goToPrev}
          // Leaving pauses the round (it stays saved); Continue on the hub resumes.
          onExit={() => setView('hub')}
        />
      </View>
    );
  }

  if (view === 'setup') {
    return (
      <View style={[styles.root, padTop]}>
        <QuizSetupScreen onStart={play} onBack={() => setView('hub')} />
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <QuizHubScreen
        firstName={fullName?.trim().split(' ')[0] || null}
        userStats={userStats}
        insights={insights}
        dailyQuests={dailyQuests}
        qotdStatus={qotdStatus}
        qotdQuestionCount={qotdQuestions?.length ?? 0}
        pausedSession={pausedSession}
        allAchievements={allAchievements}
        unlockedAt={unlockedAt}
        newAchievementCount={newAchievementCount}
        missedCount={missedQuestions?.length ?? 0}
        onContinue={handleContinue}
        onStartDailyQuiz={handleStartDailyQuiz}
        onStartMissedPractice={handleStartMissedPractice}
        onOpenOptions={() => setShowOptions(true)}
        onOpenAchievements={handleOpenAchievements}
      />
      <QuizOptionsSheet
        visible={showOptions}
        onClose={() => setShowOptions(false)}
        isAdmin={isAdmin}
        hasPausedSession={!!pausedSession}
        onStartPractice={() => setView('setup')}
        onDiscardPaused={() => void endSession()}
        onOpenReviewQueue={() => setShowReviewQueue(true)}
        onOpenBulkGenerate={() => setShowBulkGenerate(true)}
        onOpenAdaptiveDifficulty={() => setShowAdaptiveDifficulty(true)}
        onOpenGuestTags={() => setShowGuestTags(true)}
      />
      <GuestTagsModal visible={showGuestTags} onClose={() => setShowGuestTags(false)} />
      <AchievementsSheet
        visible={showAchievements}
        onClose={() => setShowAchievements(false)}
        allAchievements={allAchievements}
        unlockedAt={unlockedAt}
      />
      <QuizReviewQueueModal visible={showReviewQueue} onClose={() => setShowReviewQueue(false)} />
      <QuizBulkGenerateModal
        visible={showBulkGenerate}
        onClose={() => setShowBulkGenerate(false)}
      />
      <AdaptiveDifficultySettingsModal
        visible={showAdaptiveDifficulty}
        onClose={() => setShowAdaptiveDifficulty(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
});

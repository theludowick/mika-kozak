import React, { useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  Switch,
  RefreshControl,
} from 'react-native';
import { Touchable } from '../../components/ui/Touchable';
import { useQuizQuestions } from '../../services/quizService';
import { useLocation } from '../../contexts/LocationContext';
import type { ParsedQuestion, QuizFilters } from '../../types/quiz';
import { LoadingState } from '../../components/ui/LoadingState';
import { ErrorState } from '../../components/ui/ErrorState';
import { Button } from '../../components/ui/Button';
import { C, FONT } from '../../constants/theme';

interface QuizSetupScreenProps {
  onStart: (questions: ParsedQuestion[], filters: QuizFilters) => void;
  onBack?: () => void;
}

export function QuizSetupScreen({ onStart, onBack }: QuizSetupScreenProps) {
  const { location, position, isAll } = useLocation();
  const { data: questions, isLoading, isError, error, refetch } = useQuizQuestions(location, position);

  const [randomize, setRandomize] = useState(true);

  const questionCount = questions?.length ?? 0;

  const handleStart = () => {
    if (!questions) return;
    const filters: QuizFilters = {
      topics: [],
      positions: isAll || !position ? [] : [position],
      locations: [location],
      item: '',
      randomizeOrder: randomize,
    };
    onStart(questions, filters);
  };

  if (isLoading) return <LoadingState message="Loading question bank…" />;
  if (isError)
    return <ErrorState message={(error as Error).message} onRetry={() => void refetch()} />;

  const canStart = questionCount > 0;

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={isLoading}
          onRefresh={() => void refetch()}
          tintColor={C.primary}
        />
      }
    >
      {onBack && (
        <Touchable onPress={onBack} style={styles.backBtn}>
          <Text style={styles.backBtnText}>← Back to Hub</Text>
        </Touchable>
      )}

      {/* Hero */}
      <View style={styles.hero}>
        <Text style={styles.heroTitle}>Ready to level up?</Text>
        <Text style={styles.heroSub}>
          <Text style={styles.heroBold}>{questionCount}</Text> questions for your location
          {!isAll && position ? ` & position` : ''}
        </Text>
      </View>

      {/* Randomize */}
      <View style={styles.toggleRow}>
        <View>
          <Text style={styles.toggleLabel}>Randomize order</Text>
          <Text style={styles.toggleSub}>Shuffle questions every session</Text>
        </View>
        <Switch
          value={randomize}
          onValueChange={setRandomize}
          trackColor={{ false: C.track, true: C.primary }}
          thumbColor="#fff"
          {...({ activeThumbColor: '#fff' } as object)}
        />
      </View>

      {/* Start */}
      <Button
        label={`Start  ·  ${questionCount} questions`}
        onPress={handleStart}
        disabled={!canStart}
        style={styles.startBtn}
      />

      {questionCount === 0 && (
        <Text style={styles.noMatch}>
          No questions available for your current location{!isAll && position ? ' and position' : ''}.
        </Text>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  content: { padding: 20, paddingBottom: 48, maxWidth: 820, width: '100%', alignSelf: 'center' },

  backBtn: { alignSelf: 'flex-start', paddingVertical: 8, marginBottom: 8 },
  backBtnText: { color: C.textMuted, fontSize: 13, fontFamily: FONT.medium },

  hero: {
    backgroundColor: C.primary,
    borderRadius: 12,
    paddingVertical: 15,
    paddingHorizontal: 17,
    marginBottom: 24,
  },
  heroTitle:  { color: C.bg,   fontSize: 18, fontFamily: FONT.extraBold, marginBottom: 4 },
  heroSub:    { color: C.bg,   fontSize: 13, fontFamily: FONT.regular, opacity: 0.85, marginBottom: 0 },
  heroBold:   { color: C.gold, fontFamily: FONT.bold },

  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 10,
    paddingVertical: 13,
    paddingHorizontal: 15,
    marginBottom: 24,
  },
  toggleLabel: { color: C.text,    fontSize: 14, fontFamily: FONT.bold },
  toggleSub:   { color: C.textSub, fontSize: 11.5, fontFamily: FONT.regular, marginTop: 2 },

  startBtn: { marginBottom: 12 },
  noMatch: {
    color: C.textMuted,
    fontSize: 13,
    fontFamily: FONT.regular,
    textAlign: 'center',
    lineHeight: 20,
    marginTop: 4,
  },
});

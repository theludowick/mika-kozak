import React from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator } from 'react-native';
import { Touchable } from '../../components/ui/Touchable';
import { Button } from '../../components/ui/Button';
import { C, FONT, LABEL } from '../../constants/theme';
import { SourceLink } from './TrainSessionScreen';
import type { Area, SessionSummary, TrainHome } from '../../services/trainingService';

// The Train tab around a session: home (today's training, knowledge by area,
// free practice) and the Mission complete summary. XP, levels and the weekly
// streak arrive in Phase 4.

export function TrainHomeScreen({
  firstName,
  home,
  loading,
  error,
  starting,
  onStartToday,
  onPractice,
}: {
  firstName: string | null;
  home: TrainHome | undefined;
  loading: boolean;
  error: string | null;
  starting: 'today' | Area | null;
  onStartToday: () => void;
  onPractice: (area: Area) => void;
}) {
  const open = home?.openSession;
  const doneToday = (home?.completedToday ?? 0) > 0;
  const hasContent = (home?.areas.length ?? 0) > 0;

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.eyebrow}>Train</Text>
      <Text style={styles.title}>{firstName ? `Ready, ${firstName}?` : 'Ready to train?'}</Text>

      {loading ? (
        <ActivityIndicator color={C.primary} style={styles.loading} />
      ) : error ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Training isn’t available right now</Text>
          <Text style={styles.cardText}>{error}</Text>
        </View>
      ) : !hasContent ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Nothing to train on yet</Text>
          <Text style={styles.cardText}>
            Your training appears here once your managers have published content for your location
            and position.
          </Text>
        </View>
      ) : (
        <>
          <View style={[styles.card, styles.hero]}>
            <Text style={styles.heroEyebrow}>
              {open ? 'In progress' : doneToday ? 'Done for today ✓' : 'Today’s training'}
            </Text>
            <Text style={styles.heroTitle}>
              {open
                ? `${open.answered} of ${open.total} answered`
                : doneToday
                  ? 'Nice work — come back tomorrow'
                  : 'About 3–5 minutes'}
            </Text>
            <Text style={styles.heroText}>
              {home!.dueNow > 0
                ? `${home!.dueNow} fact${home!.dueNow === 1 ? '' : 's'} due for review`
                : 'Reviews, a weak spot and something new'}
            </Text>
            <Button
              label={open ? 'Continue' : doneToday ? 'Keep training' : 'Start today’s training'}
              onPress={onStartToday}
              loading={starting === 'today'}
              disabled={starting !== null}
              variant="secondary"
              style={styles.heroButton}
            />
          </View>

          <Text style={styles.section}>Your knowledge</Text>
          {home!.areas.map((a) => {
            const coverage = a.total ? a.assessed / a.total : 0;
            return (
              <View key={a.area} style={styles.card}>
                <View style={styles.areaRow}>
                  <Text style={styles.cardTitle}>{a.label}</Text>
                  <Text style={styles.areaMeta}>
                    {a.recall === null ? 'Not started' : `${Math.round(a.recall * 100)}% recall`}
                  </Text>
                </View>
                <View style={styles.track}>
                  <View style={[styles.fill, { width: `${coverage * 100}%` }]} />
                </View>
                <Text style={styles.cardText}>
                  {a.assessed} of {a.total} facts met · {a.known} solid
                </Text>
                <Touchable
                  feedback="tint"
                  onPress={() => onPractice(a.area)}
                  disabled={starting !== null}
                  style={styles.practice}
                >
                  {starting === a.area ? (
                    <ActivityIndicator color={C.primary} size="small" />
                  ) : (
                    <Text style={styles.practiceText}>Free practice →</Text>
                  )}
                </Touchable>
              </View>
            );
          })}
        </>
      )}
    </ScrollView>
  );
}

export function MissionCompleteScreen({
  summary,
  onDone,
}: {
  summary: SessionSummary;
  onDone: () => void;
}) {
  const stats = [
    { label: 'New facts', value: summary.learned },
    { label: 'Reviewed', value: summary.reviewed },
    { label: 'Weak spots fixed', value: summary.weakFixed },
    { label: 'Challenge', value: summary.challengeSolved },
  ].filter((s) => s.value > 0);

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.eyebrow}>Mission complete</Text>
      <Text style={styles.title}>
        {summary.correct} of {summary.answered} correct
      </Text>

      {stats.length > 0 && (
        <View style={styles.statRow}>
          {stats.map((s) => (
            <View key={s.label} style={styles.stat}>
              <Text style={styles.statValue}>{s.value}</Text>
              <Text style={styles.statLabel}>{s.label}</Text>
            </View>
          ))}
        </View>
      )}

      {summary.missed.length > 0 && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Worth another look</Text>
          {summary.missed.map((m, i) => (
            <View key={i} style={styles.missed}>
              <Text style={styles.cardText}>{m.prompt}</Text>
              <SourceLink source={m.source} />
            </View>
          ))}
          <Text style={styles.hint}>These come back in a later session, asked differently.</Text>
        </View>
      )}

      <Text style={styles.next}>
        {summary.dueSoon > 0
          ? `${summary.dueSoon} fact${summary.dueSoon === 1 ? '' : 's'} due for review in the next day.`
          : 'Nothing due for review in the next day.'}
      </Text>
      <Button label="Done" onPress={onDone} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: {
    padding: 16,
    paddingBottom: 40,
    gap: 12,
    maxWidth: 640,
    width: '100%',
    alignSelf: 'center',
  },
  eyebrow: { ...LABEL, color: C.greenLabel, marginTop: 8 },
  title: { fontSize: 26, fontFamily: FONT.extraBold, color: C.text, marginBottom: 4 },
  loading: { marginTop: 40 },
  section: { ...LABEL, color: C.textSub, marginTop: 12 },
  card: {
    backgroundColor: C.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: C.border,
    padding: 16,
    gap: 8,
  },
  cardTitle: { fontSize: 16, fontFamily: FONT.bold, color: C.text },
  cardText: { fontSize: 14, lineHeight: 20, fontFamily: FONT.regular, color: C.textBody },
  hero: { backgroundColor: C.primary, borderColor: C.primary, padding: 20 },
  heroEyebrow: { ...LABEL, color: C.gold },
  heroTitle: { fontSize: 20, fontFamily: FONT.bold, color: C.bg },
  heroText: { fontSize: 14, fontFamily: FONT.regular, color: C.primaryMuted },
  heroButton: { marginTop: 8 },
  areaRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  areaMeta: { fontSize: 13, fontFamily: FONT.semiBold, color: C.textSub },
  track: { height: 8, borderRadius: 4, backgroundColor: C.track, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: C.primary, borderRadius: 4 },
  practice: { alignSelf: 'flex-start', paddingVertical: 4, borderRadius: 6, minHeight: 24 },
  practiceText: { fontSize: 14, fontFamily: FONT.semiBold, color: C.primary },
  statRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  stat: {
    flexGrow: 1,
    minWidth: 130,
    backgroundColor: C.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.border,
    padding: 14,
  },
  statValue: { fontSize: 24, fontFamily: FONT.extraBold, color: C.primary },
  statLabel: { fontSize: 13, fontFamily: FONT.medium, color: C.textSub },
  missed: { gap: 2, paddingTop: 6, borderTopWidth: 1, borderTopColor: C.border },
  hint: { fontSize: 13, fontFamily: FONT.medium, color: C.textSub },
  next: { fontSize: 14, fontFamily: FONT.medium, color: C.textSub, marginVertical: 8 },
});

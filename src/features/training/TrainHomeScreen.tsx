import React from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator } from 'react-native';
import { Touchable } from '../../components/ui/Touchable';
import { Button } from '../../components/ui/Button';
import { C, FONT, LABEL } from '../../constants/theme';
import { SourceLink } from './TrainSessionScreen';
import type {
  Achievement,
  Area,
  LevelInfo,
  ProRank,
  SessionResult,
  StreakInfo,
  TrainHome,
  TrainAssignment,
  WeeklyChallenge,
} from '../../services/trainingService';

// The Train tab around a session: home (level, weekly streak, today's
// training, weekly challenges, professional rank, knowledge by area, free
// practice, achievements) and the Mission complete summary. XP, streak,
// challenge and rank rules live server-side in
// supabase/functions/_shared/engagement.ts.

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
          {home!.progress && home!.streak && (
            <ProgressCard progress={home!.progress} streak={home!.streak} />
          )}

          {(home!.assignments ?? []).map((a) => (
            <AssignmentCard key={a.id} assignment={a} />
          ))}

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

          {!!home!.challenges?.length && (
            <>
              <Text style={styles.section}>This week’s challenges</Text>
              <View style={styles.card}>
                {home!.challenges.map((c, i) => (
                  <ChallengeRow key={c.code} challenge={c} first={i === 0} />
                ))}
              </View>
            </>
          )}

          <Text style={styles.section}>Your knowledge</Text>
          {home!.rank && <RankCard rank={home!.rank} />}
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

          {!!home!.achievements?.length && (
            <>
              <Text style={styles.section}>Achievements</Text>
              <View style={styles.badgeGrid}>
                {home!.achievements.map((a) => (
                  <Badge key={a.code} achievement={a} locked={!a.unlockedAt} />
                ))}
              </View>
            </>
          )}

          <Text style={styles.privacy}>
            Your manager can see your progress by topic and the questions you missed — not your
            chat.
          </Text>
        </>
      )}
    </ScrollView>
  );
}

/** Level, XP to the next level, and this week's sessions toward the goal. */
function ProgressCard({ progress, streak }: { progress: LevelInfo; streak: StreakInfo }) {
  const span = progress.nextLevelXp - progress.levelXp;
  const fraction = span > 0 ? (progress.xp - progress.levelXp) / span : 1;
  const left = Math.max(0, streak.goal - streak.thisWeek);
  const nudge =
    left === 0
      ? 'Weekly goal met ✓'
      : streak.atRisk
        ? `${left} more session${left === 1 ? '' : 's'} this week to save your streak`
        : `${left} more session${left === 1 ? '' : 's'} to hit this week’s goal`;

  return (
    <View style={styles.card}>
      <View style={styles.areaRow}>
        <Text style={styles.cardTitle}>
          Level {progress.level} · {progress.title}
        </Text>
        <Text style={styles.areaMeta}>{progress.xp} XP</Text>
      </View>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${Math.min(1, fraction) * 100}%` }]} />
      </View>
      <Text style={styles.hint}>
        {progress.nextLevelXp - progress.xp} XP to level {progress.level + 1}
      </Text>

      <View style={[styles.areaRow, styles.streakRow]}>
        <View style={styles.dots}>
          {Array.from({ length: streak.goal }, (_, i) => (
            <View key={i} style={[styles.dot, i < streak.thisWeek && styles.dotOn]} />
          ))}
          <Text style={styles.streakText}>{nudge}</Text>
        </View>
        {streak.current > 0 && (
          <Text style={styles.areaMeta}>
            🔥 {streak.current} week{streak.current === 1 ? '' : 's'}
          </Text>
        )}
      </View>
    </View>
  );
}

const percent = (n: number) => `${Math.round(n * 100)}%`;

/** One weekly challenge: what to do, how far along, and its XP. */
function ChallengeRow({ challenge: c, first }: { challenge: WeeklyChallenge; first: boolean }) {
  return (
    <View style={[styles.challenge, !first && styles.challengeDivider]}>
      <View style={styles.areaRow}>
        <Text style={[styles.cardText, styles.challengeTitle]}>
          {c.icon} {c.title}
        </Text>
        <Text style={[styles.areaMeta, c.done && styles.challengeDone]}>
          {c.done ? (c.paid ? `✓ +${c.xp} XP` : '✓ Done') : `${c.progress}/${c.target}`}
        </Text>
      </View>
      {!c.done && (
        <View style={styles.track}>
          <View style={[styles.fill, { width: `${(c.progress / c.target) * 100}%` }]} />
        </View>
      )}
      {c.done && !c.paid && (
        <Text style={styles.hint}>+{c.xp} XP when you next finish a session</Text>
      )}
    </View>
  );
}

/** The competence rank the person is eligible for, and what the next one needs. */
export const DUE_TEXT: Record<TrainAssignment['due'], string> = {
  upcoming: 'Due',
  due_soon: 'Due tomorrow,',
  due_today: 'Due today,',
  overdue: 'Overdue — was due',
};

export function shortDate(date: string): string {
  return new Date(`${date}T12:00:00`).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

/** Training a manager assigned: due date and facts left. */
function AssignmentCard({ assignment: a }: { assignment: TrainAssignment }) {
  const late = a.due === 'overdue';
  return (
    <View style={[styles.card, late && styles.cardLate]}>
      <Text style={[styles.assignedEyebrow, late && styles.lateText]}>Assigned training</Text>
      <View style={styles.areaRow}>
        <Text style={[styles.cardTitle, styles.assignedTitle]}>{a.title}</Text>
        <Text style={styles.areaMeta}>
          {a.done}/{a.total}
        </Text>
      </View>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${a.total ? (a.done / a.total) * 100 : 0}%` }]} />
      </View>
      <Text style={[styles.hint, late && styles.lateText]}>
        {DUE_TEXT[a.due]} {shortDate(a.dueDate)} · today’s training brings these up first
      </Text>
    </View>
  );
}

function RankCard({ rank }: { rank: ProRank & { confirmed?: { name: string } | null } }) {
  return (
    <View style={styles.card}>
      <View style={styles.areaRow}>
        <Text style={styles.cardTitle}>
          Professional rank · {rank.confirmed ? rank.confirmed.name : rank.name}
        </Text>
        <Text style={styles.areaMeta}>{rank.confirmed ? 'Confirmed ✓' : 'Eligible'}</Text>
      </View>
      <Text style={styles.cardText}>
        {rank.next
          ? `${rank.next.name} needs ${percent(rank.next.coverage)} of your material met (now ${percent(rank.coverage)}) with ${percent(rank.next.recall)} recall (now ${percent(rank.recall)}).`
          : `You’ve met ${percent(rank.coverage)} of your material with ${percent(rank.recall)} recall.`}
      </Text>
      <Text style={styles.hint}>Your manager confirms ranks.</Text>
    </View>
  );
}

function Badge({ achievement, locked }: { achievement: Achievement; locked: boolean }) {
  return (
    <View
      style={[styles.badge, locked && styles.badgeLocked]}
      accessibilityLabel={`${achievement.name}${locked ? ' (locked)' : ''}: ${achievement.description}`}
    >
      <Text style={styles.badgeIcon}>{achievement.icon}</Text>
      <Text style={styles.badgeName}>{achievement.name}</Text>
      <Text style={styles.badgeText}>{achievement.description}</Text>
    </View>
  );
}

export function MissionCompleteScreen({
  result,
  onDone,
}: {
  result: SessionResult;
  onDone: () => void;
}) {
  const { summary, progress, streak, unlocked, challengesDone } = result;
  const earned = summary.rewards?.xpEarned ?? 0;
  const levelledUp = !!progress && progress.level > result.levelBefore;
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

      {progress && streak && (
        <View style={[styles.card, styles.hero]}>
          <Text style={styles.heroEyebrow}>{levelledUp ? 'Level up!' : 'XP earned'}</Text>
          <Text style={styles.heroTitle}>
            {levelledUp
              ? `Level ${progress.level} · ${progress.title}`
              : earned > 0
                ? `+${earned} XP`
                : 'No new XP this time'}
          </Text>
          <Text style={styles.heroText}>
            {levelledUp && earned > 0 ? `+${earned} XP · ` : ''}
            {progress.nextLevelXp - progress.xp} XP to level {progress.level + 1}
          </Text>
          <Text style={styles.heroText}>
            {summary.rewards?.credited
              ? `Session ${streak.thisWeek} of ${streak.goal} this week${streak.thisWeek >= streak.goal ? ' — weekly goal met ✓' : ''}`
              : streak.creditedToday
                ? 'Today already counts toward your weekly goal'
                : 'Answer at least 5 questions for a session to count toward your weekly goal'}
          </Text>
        </View>
      )}

      {!!challengesDone?.length && (
        <>
          <Text style={styles.section}>Challenge complete</Text>
          <View style={styles.card}>
            {challengesDone.map((c) => (
              <View key={c.code} style={styles.areaRow}>
                <Text style={[styles.cardText, styles.challengeTitle]}>
                  {c.icon} {c.title}
                </Text>
                <Text style={[styles.areaMeta, styles.challengeDone]}>+{c.xp} XP</Text>
              </View>
            ))}
          </View>
        </>
      )}

      {!!unlocked?.length && (
        <>
          <Text style={styles.section}>Unlocked</Text>
          <View style={styles.badgeGrid}>
            {unlocked.map((a) => (
              <Badge key={a.code} achievement={a} locked={false} />
            ))}
          </View>
        </>
      )}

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
  streakRow: { alignItems: 'center', marginTop: 4 },
  dots: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  dot: { width: 12, height: 12, borderRadius: 6, backgroundColor: C.track },
  dotOn: { backgroundColor: C.gold },
  streakText: {
    fontSize: 13,
    fontFamily: FONT.medium,
    color: C.textBody,
    marginLeft: 4,
    flexShrink: 1,
  },
  badgeGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  badge: {
    flexGrow: 1,
    flexBasis: 140,
    backgroundColor: C.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.border,
    padding: 12,
    gap: 2,
  },
  badgeLocked: { opacity: 0.45 },
  badgeIcon: { fontSize: 22 },
  badgeName: { fontSize: 14, fontFamily: FONT.bold, color: C.text },
  badgeText: { fontSize: 12, lineHeight: 16, fontFamily: FONT.regular, color: C.textSub },
  cardLate: { borderColor: C.error },
  assignedEyebrow: { ...LABEL, color: C.greenLabel },
  assignedTitle: { flexShrink: 1, marginRight: 8 },
  lateText: { color: C.error },
  privacy: { fontSize: 12.5, fontFamily: FONT.medium, color: C.textSub, marginTop: 8 },
  challenge: { gap: 6 },
  challengeDivider: { paddingTop: 10, borderTopWidth: 1, borderTopColor: C.border },
  challengeTitle: { flexShrink: 1, marginRight: 8 },
  challengeDone: { color: C.primary },
});

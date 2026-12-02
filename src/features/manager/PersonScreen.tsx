import React, { useState } from 'react';
import { View, Text, TextInput, StyleSheet, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import { Button } from '../../components/ui/Button';
import { showAppAlert } from '../../components/ui/AppAlert';
import { C, FONT } from '../../constants/theme';
import { SourceLink } from '../training/TrainSessionScreen';
import {
  pct,
  useConfirmRank,
  useManagerScope,
  usePersonDetail,
  useSignoff,
} from '../../services/managerService';
import { DUE_LABELS, prettyDate } from './TrainingScreen';
import { LinkText, Loading, Meter, Notice, ReadinessBadge, Section, ui } from './ui';

// One person's training as their manager sees it: what they know by area and
// by dish/SOP, critical facts that need attention, the questions they missed,
// and — secondary — their week, challenges, rank, XP and achievements.

const CRITICAL_STATUS = {
  weak: 'Forgotten or often missed',
  overdue: 'Review overdue',
  not_met: 'Not met yet',
} as const;

const WEEK_STATE: Record<string, string> = {
  met: '✓',
  recovered: '↺',
  missed: '✗',
  in_progress: '…',
};

const SOURCES_SHOWN = 12;
const CRITICAL_NOT_MET_SHOWN = 5;

export function PersonScreen({ userId }: { userId: string }) {
  const { data: scope } = useManagerScope();
  const { data: p, isLoading, error } = usePersonDetail(userId);
  const [allSources, setAllSources] = useState(false);
  const [allCritical, setAllCritical] = useState(false);
  const router = useRouter();
  const signoff = useSignoff();
  const confirmRank = useConfirmRank();
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const [note, setNote] = useState('');

  const record = (skillId: string, result: 'passed' | 'needs_work') =>
    signoff.mutate(
      { userId, skillId, result, notes: noteFor === skillId ? note : '' },
      {
        onSuccess: (r) => {
          setNoteFor(null);
          setNote('');
          if (r.xp) showAppAlert('Signed off', `+${r.xp} XP for this skill.`);
        },
        onError: (e) => showAppAlert('Couldn’t record it', (e as Error).message),
      },
    );

  if (error) {
    return (
      <View style={ui.page}>
        <Notice title="This person isn’t available" text={(error as Error).message} />
      </View>
    );
  }
  if (isLoading || !p) return <Loading />;

  const positionName = (code: string) =>
    code === 'all'
      ? 'All positions'
      : (scope?.codeNames[code] ?? code);
  const locationName = (code: string) =>
    scope?.locations.find((l) => l.code === code)?.name ?? code;
  const sources = allSources ? p.sources : p.sources.slice(0, SOURCES_SHOWN);
  const unlocked = p.achievements.filter((a) => a.unlockedAt);
  // Forgotten or overdue critical facts always show; not-yet-met ones are capped.
  const criticalAlerts = p.critical.items.filter((c) => c.status !== 'not_met');
  const criticalShown = allCritical
    ? p.critical.items
    : [
        ...criticalAlerts,
        ...p.critical.items.filter((c) => c.status === 'not_met').slice(0, CRITICAL_NOT_MET_SHOWN),
      ];

  return (
    <ScrollView contentContainerStyle={ui.page}>
      <View style={styles.head}>
        <Text style={ui.title}>{p.name}</Text>
        <Text style={ui.hint}>
          {p.assignments
            .map((a) => `${positionName(a.position)} · ${locationName(a.location)}`)
            .join(', ')}
          {p.inferred ? ' · no position assigned — shown where they last trained' : ''}
        </Text>
        <View style={styles.headRow}>
          <ReadinessBadge value={p.readiness} />
          <Text style={ui.meta}>
            {pct(p.coverage)} of their material met · {pct(p.recall)} recall
          </Text>
        </View>
      </View>

      <Section title="By area">
        <View style={ui.card}>
          {p.areas.map((a, i) => (
            <View key={a.area} style={[styles.block, i > 0 && ui.rowDivider]}>
              <View style={ui.row}>
                <Text style={ui.cardTitle}>{a.label}</Text>
                <Text style={ui.meta}>
                  {a.recall === null ? 'Not started' : `${pct(a.recall)} recall`}
                </Text>
              </View>
              <Meter value={a.total ? a.assessed / a.total : 0} />
              <Text style={ui.hint}>
                {a.assessed} of {a.total} facts met · {a.known} solid
              </Text>
            </View>
          ))}
        </View>
      </Section>

      <Section title={`Critical facts · ${p.critical.assessed} of ${p.critical.total} met`}>
        <View style={ui.card}>
          {p.critical.items.length === 0 ? (
            <Text style={ui.cardText}>
              {p.critical.total
                ? 'All critical facts met and current. ✓'
                : 'No critical facts for this role.'}
            </Text>
          ) : (
            criticalShown.map((c, i) => (
              <View key={c.unitId} style={[styles.block, i > 0 && ui.rowDivider]}>
                <Text style={ui.cardText}>{c.statement}</Text>
                <Text style={[styles.status, c.status !== 'not_met' && styles.statusAlert]}>
                  {CRITICAL_STATUS[c.status]} · {c.source.label}
                </Text>
              </View>
            ))
          )}
          {criticalShown.length < p.critical.items.length && (
            <LinkText
              label={`Show ${p.critical.items.length - criticalShown.length} more not met yet`}
              onPress={() => setAllCritical(true)}
            />
          )}
        </View>
      </Section>

      <Section title="Recently missed">
        <View style={ui.card}>
          {p.missed.length === 0 ? (
            <Text style={ui.cardText}>No missed questions yet.</Text>
          ) : (
            p.missed.map((m, i) => (
              <View key={`${m.at}:${i}`} style={[styles.block, i > 0 && ui.rowDivider]}>
                <Text style={ui.cardTitle}>{m.prompt}</Text>
                <Text style={styles.wrong}>✗ {m.theirAnswer}</Text>
                <Text style={styles.right}>✓ {m.correctAnswer}</Text>
                <Text style={ui.hint}>
                  {new Date(m.at).toLocaleDateString(undefined, {
                    month: 'short',
                    day: 'numeric',
                  })}
                </Text>
                <SourceLink source={m.source} />
              </View>
            ))
          )}
        </View>
      </Section>

      <Section title="By dish and SOP">
        <View style={ui.card}>
          {sources.map((s, i) => (
            <View key={s.key} style={[styles.block, i > 0 && ui.rowDivider]}>
              <View style={ui.row}>
                <Text style={[ui.cardText, ui.grow]}>{s.source.label}</Text>
                <Text style={ui.meta}>{s.recall === null ? 'Not started' : pct(s.recall)}</Text>
              </View>
              <Text style={ui.hint}>
                {s.assessed} of {s.total} facts met
              </Text>
            </View>
          ))}
          {p.sources.length > SOURCES_SHOWN && (
            <LinkText
              label={allSources ? 'Show fewer' : `Show all ${p.sources.length}`}
              onPress={() => setAllSources((v) => !v)}
            />
          )}
        </View>
      </Section>

      <Section title="Training habit">
        <View style={ui.card}>
          <Text style={ui.cardText}>
            {p.weekly.thisWeek} of {p.weekly.goal} sessions this week
            {p.weekly.current ? ` · 🔥 ${p.weekly.current}-week streak` : ''}
            {p.weekly.best > p.weekly.current ? ` · best ${p.weekly.best}` : ''}
          </Text>
          <View style={styles.weeks}>
            {p.weekly.history.map((w) => (
              <View key={w.week} style={styles.week}>
                <Text style={styles.weekState}>{WEEK_STATE[w.state] ?? '·'}</Text>
                <Text style={styles.weekCredits}>{w.credits}</Text>
              </View>
            ))}
          </View>
          <Text style={ui.hint}>
            Sessions per week, oldest first (✓ goal met, ↺ recovered, ✗ missed).
          </Text>
        </View>
      </Section>

      {p.challenges.length > 0 && (
        <Section title="This week’s challenges">
          <View style={ui.card}>
            {p.challenges.map((c) => (
              <View key={c.code} style={ui.row}>
                <Text style={[ui.cardText, ui.grow]}>
                  {c.icon} {c.title}
                </Text>
                <Text style={ui.meta}>{c.done ? '✓' : `${c.progress}/${c.target}`}</Text>
              </View>
            ))}
          </View>
        </Section>
      )}

      <Section
        title="Assigned training"
        action={
          <LinkText
            label="Assign →"
            onPress={() => router.push('/manage/training' as never)}
          />
        }
      >
        <View style={ui.card}>
          {p.assigned.length === 0 ? (
            <Text style={ui.cardText}>Nothing assigned right now.</Text>
          ) : (
            p.assigned.map((a, i) => (
              <View key={a.id} style={[styles.block, i > 0 && ui.rowDivider]}>
                <View style={ui.row}>
                  <Text style={[ui.cardTitle, ui.grow]}>{a.title}</Text>
                  <Text style={[styles.status, a.due === 'overdue' && !a.complete && styles.statusAlert]}>
                    {a.complete ? 'Done ✓' : `${DUE_LABELS[a.due]} ${prettyDate(a.dueDate)}`}
                  </Text>
                </View>
                <Meter value={a.total ? a.done / a.total : 0} />
                <Text style={ui.hint}>
                  {a.done} of {a.total} facts answered correctly
                </Text>
              </View>
            ))
          )}
        </View>
      </Section>

      <Section
        title="Practical skills"
        action={<LinkText label="Manage skills →" onPress={() => router.push('/manage/skills' as never)} />}
      >
        <View style={ui.card}>
          {p.rankStatus.skills.length === 0 ? (
            <Text style={ui.cardText}>No practical skills for this role yet.</Text>
          ) : (
            p.rankStatus.skills.map((k, i) => (
              <View key={k.id} style={[styles.block, i > 0 && ui.rowDivider]}>
                <View style={ui.row}>
                  <Text style={[ui.cardTitle, ui.grow]}>{k.name}</Text>
                  <Text style={[styles.status, k.passed && styles.passed]}>
                    {k.passed ? 'Passed ✓' : k.latest ? 'Needs work' : 'Not checked'}
                  </Text>
                </View>
                {!!k.description && <Text style={ui.hint}>{k.description}</Text>}
                {k.latest && (
                  <Text style={ui.hint}>
                    Last checked{' '}
                    {new Date(k.latest.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                    {k.latest.notes ? ` — ${k.latest.notes}` : ''}
                  </Text>
                )}
                {noteFor === k.id && (
                  <TextInput
                    value={note}
                    onChangeText={setNote}
                    placeholder="Note (optional)"
                    placeholderTextColor={C.textMuted}
                    style={styles.input}
                  />
                )}
                <View style={styles.links}>
                  <LinkText label="Pass" onPress={() => record(k.id, 'passed')} />
                  <LinkText label="Needs work" onPress={() => record(k.id, 'needs_work')} />
                  {noteFor !== k.id && <LinkText label="Add note" onPress={() => setNoteFor(k.id)} />}
                </View>
              </View>
            ))
          )}
          <Text style={ui.hint}>A first pass gives +50 XP.</Text>
        </View>
      </Section>

      <Section title="Rank and progress">
        <View style={ui.card}>
          <Text style={ui.cardTitle}>
            {p.rankStatus.confirmed ? `Confirmed: ${p.rankStatus.confirmed.name}` : 'No confirmed rank yet'}
          </Text>
          <Text style={ui.cardText}>Eligible: {p.rank.name}</Text>
          {p.rankStatus.canConfirm ? (
            <Button
              label={`Confirm ${p.rank.name}`}
              loading={confirmRank.isPending}
              onPress={() =>
                confirmRank.mutate(
                  { userId },
                  {
                    onSuccess: (r) => showAppAlert('Rank confirmed', `${p.name} is now ${r.rank}.`),
                    onError: (e) => showAppAlert('Couldn’t confirm', (e as Error).message),
                  },
                )
              }
            />
          ) : (
            p.rank.code !== 'beginner' &&
            p.rankStatus.missingSkills.length > 0 && (
              <Text style={ui.hint}>
                To confirm {p.rank.name}, sign off: {p.rankStatus.missingSkills.join(', ')}.
              </Text>
            )
          )}
          {p.rank.next && (
            <Text style={ui.hint}>
              {p.rank.next.name} needs {pct(p.rank.next.coverage)} met with{' '}
              {pct(p.rank.next.recall)} recall.
            </Text>
          )}
          <Text style={ui.cardText}>
            Level {p.progress.level} · {p.progress.title} · {p.progress.xp} XP
          </Text>
          <Text style={ui.hint}>
            {unlocked.length} of {p.achievements.length} achievements
            {unlocked.length ? `: ${unlocked.map((a) => `${a.icon} ${a.name}`).join(', ')}` : ''}
          </Text>
          <Text style={ui.hint}>XP rewards effort; it isn’t a measure of what someone knows.</Text>
        </View>
      </Section>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  head: { gap: 6, marginTop: 8 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  block: { gap: 4 },
  status: { fontSize: 13, fontFamily: FONT.semiBold, color: C.textSub },
  statusAlert: { color: C.error },
  wrong: { fontSize: 14, fontFamily: FONT.medium, color: C.error },
  right: { fontSize: 14, fontFamily: FONT.semiBold, color: C.primary },
  passed: { color: C.primary },
  links: { flexDirection: 'row', gap: 18 },
  input: {
    backgroundColor: C.bg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 14,
    fontFamily: FONT.regular,
    color: C.text,
  },
  weeks: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  week: {
    width: 36,
    alignItems: 'center',
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: C.surfaceHigh,
  },
  weekState: { fontSize: 14, fontFamily: FONT.bold, color: C.text },
  weekCredits: { fontSize: 11, fontFamily: FONT.medium, color: C.textSub },
});

import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import { Touchable } from '../../components/ui/Touchable';
import { C, FONT } from '../../constants/theme';
import { useAuth } from '../auth/AuthContext';
import { TrainingContentModal } from '../trainingContent/TrainingContentModal';
import {
  pct,
  useAttentionAct,
  useManagerScope,
  useTeamOverview,
  type AttentionItem,
  type TeamFilters,
} from '../../services/managerService';
import {
  DEFAULT_FILTERS,
  FilterBar,
  filtersToParams,
  LinkText,
  Loading,
  Meter,
  MetricCard,
  Notice,
  PERIODS,
  Section,
  StackedBar,
  ui,
} from './ui';

// The manager's Home: how the team is doing in about two minutes, and where
// to look next. Numbers come from the manager edge function; nothing here
// ranks people or changes anyone's training.

const ATTENTION_ICONS: Record<AttentionItem['kind'], string> = {
  critical_gap: '⚠️',
  overdue_assignment: '⏰',
  topic_gap: '📉',
  unclear_question: '❓',
  reported_issue: '🚩',
  pending_review: '📝',
};

function weekLabel(week: string): string {
  return new Date(`${week}T12:00:00Z`).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function ManagerOverview({ header }: { header?: React.ReactNode }) {
  const router = useRouter();
  const { isAdmin } = useAuth();
  const [filters, setFilters] = useState<TeamFilters>(DEFAULT_FILTERS);
  const [contentOpen, setContentOpen] = useState(false);
  const { data: scope, error: scopeError } = useManagerScope();
  const { data, isLoading, error } = useTeamOverview(filters);
  const act = useAttentionAct();
  const screenFor = (screen: AttentionItem['link']['screen']) =>
    screen === 'issues' ? '/manage/issues' : screen === 'training' ? '/manage/training' : '/manage/knowledge';
  const params = filtersToParams(filters);
  const go = (pathname: string, extra: Record<string, string> = {}) =>
    router.push({ pathname: pathname as never, params: { ...params, ...extra } });
  const periodLabel = PERIODS.find((p) => p.value === filters.period)!.label.toLowerCase();
  const failure = (scopeError ?? error) as Error | null;

  return (
    <ScrollView contentContainerStyle={ui.page}>
      {header}
      <FilterBar scope={scope} filters={filters} onChange={setFilters} />

      {failure ? (
        <Notice title="The team view isn’t available right now" text={failure.message} />
      ) : isLoading || !data ? (
        <Loading />
      ) : data.tooLarge ? (
        <Notice
          title="Pick a location"
          text="This many people is too much to show at once — choose one or a few locations."
        />
      ) : data.eligible === 0 ? (
        <Notice
          title="No one to show yet"
          text={
            data.pending
              ? `${data.pending} invited ${data.pending === 1 ? 'person hasn’t' : 'people haven’t'} signed in yet.`
              : 'People appear here once they have a location and position in People.'
          }
        />
      ) : (
        <>
          <View style={ui.grid}>
            <MetricCard
              label="Knowledge readiness"
              value={data.cards.readiness.ready}
              total={data.cards.readiness.total}
              hint={
                data.cards.readiness.unassessed
                  ? `${data.cards.readiness.unassessed} not yet assessed`
                  : 'Meeting their role’s targets'
              }
              onPress={() => go('/manage/team')}
            />
            <MetricCard
              label="Participation"
              value={data.cards.participation.active}
              total={data.cards.participation.total}
              hint={`Trained ${filters.period === 'week' ? 'this week' : `in the last ${periodLabel}`}`}
              onPress={() => go('/manage/team')}
            />
            <MetricCard
              label="Weekly goal"
              value={data.cards.weeklyGoal.met}
              total={data.cards.weeklyGoal.total}
              hint={
                filters.period === 'week'
                  ? '3 sessions so far this week'
                  : 'Weeks with 3 sessions, of all person-weeks'
              }
            />
            <MetricCard
              label="Open items"
              value={data.cards.openItems}
              hint="Reported issues and reviews"
              onPress={() => go('/manage/issues')}
            />
          </View>
          {(data.pending > 0 || data.unassigned > 0) && (
            <Text style={ui.hint}>
              {[
                data.pending &&
                  `${data.pending} invited ${data.pending === 1 ? 'person' : 'people'} not signed in yet`,
                data.unassigned &&
                  `${data.unassigned} ${data.unassigned === 1 ? 'member has' : 'members have'} no location assigned`,
              ]
                .filter(Boolean)
                .join(' · ')}{' '}
              — not counted above.
            </Text>
          )}

          <Section title="Needs your attention">
            <View style={ui.card}>
              {data.attention.length === 0 ? (
                <Text style={ui.cardText}>Nothing needs you right now. ✓</Text>
              ) : (
                data.attention.map((item, i) => (
                  <View key={`${item.kind}:${item.key}`} style={i > 0 && ui.rowDivider}>
                    <Touchable
                      feedback="tint"
                      onPress={() => go(screenFor(item.link.screen), item.link.params)}
                      style={styles.attention}
                    >
                      <Text style={styles.attentionIcon}>{ATTENTION_ICONS[item.kind]}</Text>
                      <View style={ui.grow}>
                        <Text style={ui.cardTitle} numberOfLines={2}>
                          {item.title}
                        </Text>
                        <Text style={ui.hint}>
                          {item.detail}
                          {item.snoozed ? ' · snoozed' : ''}
                        </Text>
                      </View>
                      <Text style={styles.chevron}>›</Text>
                    </Touchable>
                    <View style={styles.attentionActions}>
                      {item.kind === 'critical_gap' && (
                        <LinkText
                          label="Assign refresher"
                          onPress={() =>
                            go('/manage/assign', { unitIds: item.key, label: item.title })
                          }
                        />
                      )}
                      {!item.snoozed && (
                        <LinkText
                          label="Snooze 7 days"
                          onPress={() => act.mutate({ key: item.key, kind: item.kind, act: 'snooze' })}
                        />
                      )}
                      {item.snoozed && (
                        <LinkText
                          label="Unsnooze"
                          onPress={() => act.mutate({ key: item.key, kind: item.kind, act: 'clear' })}
                        />
                      )}
                      {item.kind !== 'critical_gap' && (
                        <LinkText
                          label="Dismiss"
                          onPress={() =>
                            act.mutate({
                              key: item.key,
                              kind: item.kind,
                              fingerprint: item.fingerprint,
                              act: 'dismiss',
                            })
                          }
                        />
                      )}
                    </View>
                  </View>
                ))
              )}
            </View>
          </Section>

          <Section
            title="Team knowledge"
            action={<LinkText label="See everyone →" onPress={() => go('/manage/team')} />}
          >
            <View style={ui.card}>
              <StackedBar counts={data.distribution} />
              <Text style={ui.hint}>
                Meeting targets: ≥60% of their material with ≥80% recall, and critical facts
                current. Under 10% met counts as not yet assessed.
              </Text>
            </View>
          </Section>

          <Section
            title="Knowledge by topic"
            action={<LinkText label="Explore →" onPress={() => go('/manage/knowledge')} />}
          >
            <View style={ui.card}>
              {data.topics.map((t, i) => (
                <Touchable
                  key={t.topic}
                  feedback="tint"
                  onPress={() => go('/manage/knowledge', { topic: t.topic })}
                  style={[styles.topic, i > 0 && ui.rowDivider]}
                >
                  <View style={ui.row}>
                    <Text style={[ui.cardText, ui.grow]}>{t.label}</Text>
                    <Text style={styles.topicRecall}>{pct(t.recall)}</Text>
                  </View>
                  <Meter value={t.coverage} />
                  <Text style={ui.hint}>
                    {t.people
                      ? `Recall · ${pct(t.coverage)} met · ${t.people} ${t.people === 1 ? 'person' : 'people'} assessed`
                      : 'Nobody has met these facts yet'}
                  </Text>
                </Touchable>
              ))}
            </View>
          </Section>

          <Section title="Last 8 weeks">
            <View style={ui.card}>
              {data.trend.map((w, i) => (
                <View key={w.week} style={[styles.trend, i > 0 && styles.trendDivider]}>
                  <Text style={styles.trendWeek}>{weekLabel(w.week)}</Text>
                  <View style={ui.grow}>
                    <Meter value={w.eligible ? w.participants / w.eligible : 0} />
                  </View>
                  <Text style={styles.trendText}>
                    {w.participants}/{w.eligible} trained · {w.newlyMet} new
                  </Text>
                </View>
              ))}
              <Text style={ui.hint}>
                People who trained that week, and facts met for the first time.
              </Text>
            </View>
          </Section>

          <View style={styles.links}>
            <LinkText label="Team" onPress={() => go('/manage/team')} />
            <LinkText label="Knowledge" onPress={() => go('/manage/knowledge')} />
            <LinkText label="Issues" onPress={() => go('/manage/issues')} />
            <LinkText label="Assigned training" onPress={() => go('/manage/training')} />
            <LinkText label="Practical skills" onPress={() => go('/manage/skills')} />
            {isAdmin && <LinkText label="Training content" onPress={() => setContentOpen(true)} />}
          </View>
          <Text style={ui.hint}>
            Updated{' '}
            {new Date(data.asOf).toLocaleTimeString(undefined, {
              hour: 'numeric',
              minute: '2-digit',
            })}
            . Quiz results show what people remember, not how well they do the job.
          </Text>
        </>
      )}

      {isAdmin && (
        <TrainingContentModal visible={contentOpen} onClose={() => setContentOpen(false)} />
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  attention: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  attentionIcon: { fontSize: 18 },
  chevron: { fontSize: 22, color: C.textMuted },
  attentionActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 16, marginLeft: 30 },
  topic: { gap: 6 },
  topicRecall: { fontSize: 15, fontFamily: FONT.bold, color: C.text },
  trend: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  trendDivider: { paddingTop: 6 },
  trendWeek: { width: 56, fontSize: 13, fontFamily: FONT.semiBold, color: C.textSub },
  trendText: {
    width: 150,
    textAlign: 'right',
    fontSize: 13,
    fontFamily: FONT.medium,
    color: C.textBody,
  },
  links: { flexDirection: 'row', flexWrap: 'wrap', gap: 20, marginTop: 8 },
});

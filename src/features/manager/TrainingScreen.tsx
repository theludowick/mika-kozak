import React from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import { Button } from '../../components/ui/Button';
import { showAppAlert } from '../../components/ui/AppAlert';
import { C, FONT } from '../../constants/theme';
import {
  useAssignments,
  useCancelAssignment,
  useManagerScope,
  type DueState,
} from '../../services/managerService';
import {
  FilterBar,
  filtersToParams,
  LinkText,
  Loading,
  Meter,
  Notice,
  ui,
  useRouteFilters,
} from './ui';

// Assigned training: what's active, who has finished, who is overdue.
// Completion means each fact was answered correctly once — it's shown
// separately from knowledge readiness, which needs retention.

export const DUE_LABELS: Record<DueState, string> = {
  upcoming: 'Due',
  due_soon: 'Due tomorrow',
  due_today: 'Due today',
  overdue: 'Overdue since',
};

export function prettyDate(date: string): string {
  return new Date(`${date}T12:00:00`).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

export function TrainingScreen() {
  const router = useRouter();
  const { filters, setFilters } = useRouteFilters();
  const { data: scope } = useManagerScope();
  const { data, isLoading, error } = useAssignments(filters);
  const cancel = useCancelAssignment();

  const confirmCancel = (id: string, title: string) =>
    showAppAlert('Cancel this assignment?', `“${title}” stops showing for everyone on it.`, [
      { text: 'Keep it', style: 'cancel' },
      {
        text: 'Cancel assignment',
        style: 'destructive',
        onPress: () =>
          cancel.mutate(
            { assignmentId: id },
            { onError: (e) => showAppAlert('Couldn’t cancel', (e as Error).message) },
          ),
      },
    ]);

  return (
    <ScrollView contentContainerStyle={ui.page}>
      <FilterBar scope={scope} filters={filters} onChange={setFilters} showPeriod={false} />
      <Button
        label="Assign training"
        onPress={() =>
          router.push({ pathname: '/manage/assign' as never, params: filtersToParams(filters) })
        }
      />

      {error ? (
        <Notice title="Assignments aren’t available right now" text={(error as Error).message} />
      ) : isLoading || !data ? (
        <Loading />
      ) : data.assignments.length === 0 ? (
        <Notice
          title="Nothing assigned"
          text="Assign a topic to people with a due date — from here, or from a gap in Knowledge."
        />
      ) : (
        data.assignments.map((a) => (
          <View key={a.id} style={ui.card}>
            <View style={ui.row}>
              <Text style={[ui.cardTitle, ui.grow]}>{a.title}</Text>
              <Text style={[styles.due, a.due === 'overdue' && styles.overdue]}>
                {DUE_LABELS[a.due]} {prettyDate(a.dueDate)}
              </Text>
            </View>
            <Meter value={a.people.length ? a.completed / a.people.length : 0} />
            <Text style={ui.hint}>
              {a.completed} of {a.people.length} finished
              {a.overdue ? ` · ${a.overdue} overdue` : ''}
            </Text>
            <View style={styles.people}>
              {a.people.map((p) => (
                <Text
                  key={p.userId}
                  style={[styles.person, p.complete && styles.personDone]}
                  onPress={() => router.push(`/manage/person/${p.userId}` as never)}
                >
                  {p.complete ? '✓ ' : ''}
                  {p.name} {p.complete ? '' : `${p.done}/${p.total}`}
                </Text>
              ))}
            </View>
            <LinkText label="Cancel assignment" onPress={() => confirmCancel(a.id, a.title)} />
          </View>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  due: { fontSize: 13, fontFamily: FONT.semiBold, color: C.textSub },
  overdue: { color: C.error },
  people: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  person: {
    fontSize: 13,
    fontFamily: FONT.semiBold,
    color: C.text,
    backgroundColor: C.surfaceHigh,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  personDone: { color: C.primary },
});

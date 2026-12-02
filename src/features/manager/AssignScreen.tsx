import React, { useState } from 'react';
import { View, Text, TextInput, StyleSheet, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import { Button } from '../../components/ui/Button';
import { FilterChip } from '../../components/ui/FilterChip';
import { showAppAlert } from '../../components/ui/AppAlert';
import { C, FONT } from '../../constants/theme';
import {
  useAssign,
  useManagerScope,
  useTeamList,
  type AssignTarget,
} from '../../services/managerService';
import type { Area } from '../../services/trainingService';
import { FilterBar, Loading, Notice, Section, ui, useRouteFilters } from './ui';

// Assign training: what (an area, or a topic / dish / SOP / fact handed in
// from Knowledge or "Needs your attention"), who (everyone shown, or picked
// people) and by when. It's done for a person once each fact is answered
// correctly; their daily training brings these facts up first.

const AREAS: { value: Area; label: string }[] = [
  { value: 'menu', label: 'Menu' },
  { value: 'service', label: 'Service & SOPs' },
  { value: 'safety', label: 'Safety & allergens' },
];

const DUE_OPTIONS = [3, 7, 14];

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

function addDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function prettyDate(date: string): string {
  return new Date(`${date}T12:00:00`).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

export function AssignScreen() {
  const router = useRouter();
  const { params, filters, setFilters } = useRouteFilters();
  const handed: AssignTarget = {
    area: one(params.area) as Area | undefined,
    topic: one(params.topic),
    source: one(params.source),
    unitIds: one(params.unitIds)?.split(',').filter(Boolean),
  };
  const handedLabel = one(params.label);
  const isHanded = !!(handed.area || handed.topic || handed.source || handed.unitIds?.length);

  const [area, setArea] = useState<Area>('safety');
  const [title, setTitle] = useState('');
  const [dueDays, setDueDays] = useState(7);
  const [pickPeople, setPickPeople] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const { data: scope } = useManagerScope();
  const { data: team, isLoading } = useTeamList(filters);
  const assign = useAssign();

  const people = (team?.people ?? []).filter((p) => !p.pending);
  const target: AssignTarget = isHanded ? handed : { area };
  const dueDate = addDays(dueDays);
  const count = pickPeople ? picked.size : people.length;

  const submit = () =>
    assign.mutate(
      {
        target,
        userIds: pickPeople ? [...picked] : undefined,
        locations: filters.locations,
        position: filters.position,
        dueDate,
        title: title.trim() || undefined,
      },
      {
        onSuccess: (r) => {
          showAppAlert(
            'Training assigned',
            `${r.facts} fact${r.facts === 1 ? '' : 's'} for ${r.people} ${r.people === 1 ? 'person' : 'people'}, due ${prettyDate(dueDate)}.` +
              (r.emailed ? ` ${r.emailed} email${r.emailed === 1 ? '' : 's'} sent.` : ''),
          );
          router.replace('/manage/training' as never);
        },
        onError: (e) => showAppAlert('Couldn’t assign', (e as Error).message),
      },
    );

  return (
    <ScrollView contentContainerStyle={ui.page}>
      <Section title="What">
        <View style={ui.card}>
          {isHanded ? (
            <Text style={ui.cardTitle}>{handedLabel ?? 'The selected facts'}</Text>
          ) : (
            <View style={styles.chips}>
              {AREAS.map((a) => (
                <FilterChip
                  key={a.value}
                  label={a.label}
                  selected={area === a.value}
                  onPress={() => setArea(a.value)}
                />
              ))}
            </View>
          )}
          {!isHanded && (
            <Text style={ui.hint}>
              To assign one dish, SOP or fact, open it in Knowledge and tap “Assign”.
            </Text>
          )}
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="Title (optional)"
            placeholderTextColor={C.textMuted}
            style={styles.input}
          />
        </View>
      </Section>

      <Section title="Who">
        <FilterBar scope={scope} filters={filters} onChange={setFilters} showPeriod={false} />
        <View style={ui.card}>
          <View style={styles.chips}>
            <FilterChip
              label={`Everyone shown (${people.length})`}
              selected={!pickPeople}
              onPress={() => setPickPeople(false)}
            />
            <FilterChip
              label="Pick people"
              selected={pickPeople}
              onPress={() => setPickPeople(true)}
            />
          </View>
          {isLoading ? (
            <Loading />
          ) : pickPeople ? (
            <View style={styles.chips}>
              {people.map((p) => (
                <FilterChip
                  key={p.userId}
                  label={p.name}
                  selected={picked.has(p.userId)}
                  onPress={() =>
                    setPicked((prev) => {
                      const next = new Set(prev);
                      if (next.has(p.userId)) next.delete(p.userId);
                      else next.add(p.userId);
                      return next;
                    })
                  }
                />
              ))}
            </View>
          ) : null}
          <Text style={ui.hint}>Only people who train on these facts get the assignment.</Text>
        </View>
      </Section>

      <Section title="Due">
        <View style={ui.card}>
          <View style={styles.chips}>
            {DUE_OPTIONS.map((d) => (
              <FilterChip
                key={d}
                label={`${d} days`}
                selected={dueDays === d}
                onPress={() => setDueDays(d)}
              />
            ))}
          </View>
          <Text style={ui.cardText}>Due {prettyDate(dueDate)}</Text>
        </View>
      </Section>

      {people.length === 0 && !isLoading ? (
        <Notice title="No one to assign to" text="Pick a location or role that has people in it." />
      ) : (
        <Button
          label={`Assign to ${count} ${count === 1 ? 'person' : 'people'}`}
          onPress={submit}
          loading={assign.isPending}
          disabled={count === 0 || assign.isPending}
        />
      )}
      <Text style={ui.hint}>
        Done once each fact has been answered correctly. Staff see it on Home and Train, and get an
        email when it’s assigned, the day before it’s due and if it becomes overdue.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  input: {
    backgroundColor: C.bg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 15,
    fontFamily: FONT.regular,
    color: C.text,
  },
});

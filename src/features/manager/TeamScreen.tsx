import React, { useState } from 'react';
import { View, Text, TextInput, StyleSheet, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import { Touchable } from '../../components/ui/Touchable';
import { C, FONT } from '../../constants/theme';
import { pct, useManagerScope, useTeamList } from '../../services/managerService';
import { FilterBar, Loading, Notice, ReadinessBadge, Section, ui, useRouteFilters } from './ui';

// Everyone in the manager's locations, alphabetically — never ranked. Each
// row opens that person's page.

export function TeamScreen() {
  const router = useRouter();
  const { filters, setFilters } = useRouteFilters();
  const [search, setSearch] = useState('');
  const { data: scope } = useManagerScope();
  const { data, isLoading, error } = useTeamList(filters);
  const query = search.trim().toLowerCase();
  const people = (data?.people ?? []).filter((p) => !query || p.name.toLowerCase().includes(query));
  const positionName = (code: string) =>
    code === 'all'
      ? 'All positions'
      : (scope?.codeNames[code] ?? code);
  const locationName = (code: string) =>
    scope?.locations.find((l) => l.code === code)?.name ?? code;

  return (
    <ScrollView contentContainerStyle={ui.page}>
      <FilterBar scope={scope} filters={filters} onChange={setFilters} showPeriod={false} />
      <TextInput
        value={search}
        onChangeText={setSearch}
        placeholder="Search by name"
        placeholderTextColor={C.textMuted}
        style={styles.search}
        accessibilityLabel="Search by name"
      />

      {error ? (
        <Notice title="The team list isn’t available right now" text={(error as Error).message} />
      ) : isLoading || !data ? (
        <Loading />
      ) : data.tooLarge ? (
        <Notice title="Pick a location" text="Choose one or a few locations to list people." />
      ) : people.length === 0 ? (
        <Notice title={query ? 'No one matches that name' : 'No one here yet'} />
      ) : (
        <View style={ui.card}>
          {people.map((p, i) => (
            <Touchable
              key={p.userId}
              feedback="tint"
              onPress={() => router.push(`/manage/person/${p.userId}` as never)}
              style={[styles.person, i > 0 && ui.rowDivider]}
            >
              <View style={ui.row}>
                <View style={ui.grow}>
                  <Text style={ui.cardTitle}>{p.name}</Text>
                  <Text style={ui.hint}>
                    {p.assignments
                      .map((a) => `${positionName(a.position)} · ${locationName(a.location)}`)
                      .join(', ')}
                    {p.inferred ? ' · no position assigned' : ''}
                  </Text>
                </View>
                {p.pending ? (
                  <Text style={ui.meta}>Invited</Text>
                ) : (
                  <ReadinessBadge value={p.readiness} />
                )}
              </View>
              {!p.pending && (
                <View style={styles.stats}>
                  <Stat label="Met" value={pct(p.coverage)} />
                  <Stat label="Recall" value={pct(p.recall)} />
                  <Stat label="This week" value={`${p.thisWeek}/${p.goal}`} />
                  <Stat label="Streak" value={p.streak ? `🔥 ${p.streak}` : '—'} />
                  {p.critical.weak + p.critical.overdue > 0 && (
                    <Stat label="Critical" value={`⚠️ ${p.critical.weak + p.critical.overdue}`} />
                  )}
                  {p.focus && <Stat label="Focus" value={p.focus} />}
                </View>
              )}
            </Touchable>
          ))}
        </View>
      )}

      {!!data?.unassigned?.length && (
        <Section title="No location assigned">
          <View style={ui.card}>
            <Text style={ui.cardText}>{data.unassigned.map((u) => u.name).join(', ')}</Text>
            <Text style={ui.hint}>
              Give them a location and position in People to include them.
            </Text>
          </View>
        </Section>
      )}
    </ScrollView>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.statValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  search: {
    backgroundColor: C.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 15,
    fontFamily: FONT.regular,
    color: C.text,
  },
  person: { gap: 8 },
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: 18 },
  stat: { gap: 1 },
  statLabel: { fontSize: 11, fontFamily: FONT.semiBold, color: C.textSub },
  statValue: { fontSize: 14, fontFamily: FONT.bold, color: C.text },
});

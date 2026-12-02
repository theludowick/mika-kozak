import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import { Touchable } from '../../components/ui/Touchable';
import { C, FONT } from '../../constants/theme';
import { useAuth } from '../auth/AuthContext';
import { SourceLink } from '../training/TrainSessionScreen';
import { TrainingContentModal } from '../trainingContent/TrainingContentModal';
import {
  pct,
  useKnowledgeView,
  useManagerScope,
  type KnowledgeQuery,
} from '../../services/managerService';
import type { Area } from '../../services/trainingService';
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

// What the team knows, from the top down: area → dish/SOP → fact → its
// questions. A weak spot can mean missing knowledge, unclear source content
// or a poor question — so facts link to their source and questions show
// first-try accuracy, never an automatic verdict.

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const STRUGGLING_SHOWN = 4;

export function KnowledgeScreen() {
  const router = useRouter();
  const { isAdmin } = useAuth();
  const { params, filters, setFilters } = useRouteFilters();
  const [contentOpen, setContentOpen] = useState(false);
  const query: KnowledgeQuery = {
    area: one(params.area) as Area | undefined,
    topic: one(params.topic),
    source: one(params.source),
    unitId: one(params.unitId),
  };
  const { data: scope } = useManagerScope();
  const { data, isLoading, error } = useKnowledgeView(filters, query);

  const drill = (next: KnowledgeQuery) =>
    router.push({
      pathname: '/manage/knowledge' as never,
      params: { ...filtersToParams(filters), ...withoutEmpty({ ...next }) },
    });
  const openPerson = (userId: string) => router.push(`/manage/person/${userId}` as never);

  return (
    <ScrollView contentContainerStyle={ui.page}>
      <FilterBar scope={scope} filters={filters} onChange={setFilters} showPeriod={false} />

      {error ? (
        <Notice title="Knowledge isn’t available right now" text={(error as Error).message} />
      ) : isLoading || !data ? (
        <Loading />
      ) : data.tooLarge ? (
        <Notice title="Pick a location" text="Choose one or a few locations to explore." />
      ) : (
        <>
          <Text style={styles.title}>{data.title}</Text>
          {data.level === 'unit' && data.rows[0]?.source && (
            <SourceLink source={data.rows[0].source} />
          )}
          {data.level !== 'area' && (
            <LinkText
              label="Assign this as training →"
              onPress={() =>
                router.push({
                  pathname: '/manage/assign' as never,
                  params: {
                    ...filtersToParams(filters),
                    ...withoutEmpty({
                      area: query.area,
                      topic: query.topic,
                      source: query.source,
                      unitIds: query.unitId,
                    }),
                    label: data.title,
                  },
                })
              }
            />
          )}

          {data.rows.length === 0 ? (
            <Notice title="Nothing here for these filters" />
          ) : (
            <View style={ui.card}>
              {data.rows.map((r, i) => {
                const next: KnowledgeQuery | null =
                  data.level === 'area'
                    ? { area: r.key as Area }
                    : data.level === 'source'
                      ? { source: r.key }
                      : data.level === 'fact'
                        ? { unitId: r.key }
                        : null;
                const content = (
                  <>
                    <View style={ui.row}>
                      <Text
                        style={[ui.cardText, ui.grow]}
                        numberOfLines={data.level === 'unit' ? undefined : 3}
                      >
                        {r.importance === 'critical' ? '⚠️ ' : ''}
                        {r.label}
                      </Text>
                      <Text style={styles.recall}>{pct(r.recall)}</Text>
                    </View>
                    <Meter value={r.coverage} />
                    <Text style={ui.hint}>
                      {r.people
                        ? `Recall · ${pct(r.coverage)} met · ${r.people} ${r.people === 1 ? 'person' : 'people'} assessed`
                        : 'Nobody has met this yet'}
                    </Text>
                    {r.struggling.length > 0 && (
                      <Struggling
                        people={r.struggling}
                        expanded={data.level === 'unit'}
                        onOpen={openPerson}
                      />
                    )}
                  </>
                );
                return next ? (
                  <Touchable
                    key={r.key}
                    feedback="tint"
                    onPress={() => drill(next)}
                    style={[styles.row, i > 0 && ui.rowDivider]}
                  >
                    {content}
                  </Touchable>
                ) : (
                  <View key={r.key} style={[styles.row, i > 0 && ui.rowDivider]}>
                    {content}
                  </View>
                );
              })}
            </View>
          )}

          {data.level === 'unit' && (
            <>
              <Text style={styles.section}>Questions</Text>
              <View style={ui.card}>
                {data.questions.length === 0 ? (
                  <Text style={ui.cardText}>No live questions for this fact.</Text>
                ) : (
                  data.questions.map((q, i) => (
                    <View key={q.questionId} style={[styles.row, i > 0 && ui.rowDivider]}>
                      <Text style={ui.cardText}>{q.prompt}</Text>
                      <Text style={ui.hint}>
                        {q.people
                          ? `${pct(q.accuracy)} right first try · ${q.people} ${q.people === 1 ? 'person' : 'people'}`
                          : 'Not asked yet'}
                      </Text>
                      {q.possiblyUnclear && (
                        <Text style={styles.flag}>
                          Possibly unclear — check the wording and the source before blaming the
                          team.
                        </Text>
                      )}
                    </View>
                  ))
                )}
                {isAdmin && data.questions.length > 0 && (
                  <LinkText
                    label="Edit questions in Training content →"
                    onPress={() => setContentOpen(true)}
                  />
                )}
              </View>
            </>
          )}
        </>
      )}

      {isAdmin && (
        <TrainingContentModal visible={contentOpen} onClose={() => setContentOpen(false)} />
      )}
    </ScrollView>
  );
}

function withoutEmpty(q: { [key: string]: string | undefined }): Record<string, string> {
  return Object.fromEntries(Object.entries(q).filter(([, v]) => !!v)) as Record<string, string>;
}

/** Who is weak on, or overdue for, something here — each opens their page. */
function Struggling({
  people,
  expanded,
  onOpen,
}: {
  people: { userId: string; name: string }[];
  expanded: boolean;
  onOpen: (userId: string) => void;
}) {
  const shown = expanded ? people : people.slice(0, STRUGGLING_SHOWN);
  return (
    <View style={styles.struggling}>
      <Text style={styles.strugglingLabel}>Needs a refresh:</Text>
      {shown.map((p) => (
        <Touchable
          key={p.userId}
          feedback="tint"
          onPress={() => onOpen(p.userId)}
          style={styles.chip}
        >
          <Text style={styles.chipText}>{p.name}</Text>
        </Touchable>
      ))}
      {people.length > shown.length && (
        <Text style={ui.hint}>+{people.length - shown.length} more</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 22, fontFamily: FONT.extraBold, color: C.text, marginTop: 4 },
  section: { fontSize: 13, fontFamily: FONT.bold, color: C.textSub, marginTop: 8 },
  row: { gap: 6 },
  recall: { fontSize: 15, fontFamily: FONT.bold, color: C.text },
  flag: { fontSize: 13, fontFamily: FONT.semiBold, color: C.error },
  struggling: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  strugglingLabel: { fontSize: 12.5, fontFamily: FONT.semiBold, color: C.textSub },
  chip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: C.surfaceHigh,
  },
  chipText: { fontSize: 12.5, fontFamily: FONT.semiBold, color: C.primary },
});

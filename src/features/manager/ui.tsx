import React from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { FilterChip } from '../../components/ui/FilterChip';
import { Touchable } from '../../components/ui/Touchable';
import { C, FONT, LABEL } from '../../constants/theme';
import type { ManagerScope, Period, Readiness, TeamFilters } from '../../services/managerService';

// Building blocks shared by the manager dashboard screens. Filters travel
// between screens as route params (loc, pos, period) so every page shows the
// same slice of the team.

export const PERIODS: { value: Period; label: string }[] = [
  { value: 'week', label: 'This week' },
  { value: '4w', label: '4 weeks' },
  { value: '12w', label: '12 weeks' },
];

export const DEFAULT_FILTERS: TeamFilters = { locations: [], position: 'all', period: 'week' };

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export function filtersFromParams(params: Params): TeamFilters {
  const loc = one(params.loc);
  const period = one(params.period) as Period | undefined;
  return {
    locations: loc ? loc.split(',').filter(Boolean) : [],
    position: one(params.pos) || 'all',
    period: period && PERIODS.some((p) => p.value === period) ? period : 'week',
  };
}

export function filtersToParams(f: TeamFilters): Record<string, string> {
  return { loc: f.locations.join(','), pos: f.position, period: f.period };
}

/** A sub-page's filters, read from and written back to its route params. */
export function useRouteFilters() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const filters = filtersFromParams(params);
  const setFilters = (next: TeamFilters) => router.setParams(filtersToParams(next));
  return { params, filters, setFilters };
}

/** Location, position and period filters. */
export function FilterBar({
  scope,
  filters,
  onChange,
  showPeriod = true,
}: {
  scope: ManagerScope | undefined;
  filters: TeamFilters;
  onChange: (next: TeamFilters) => void;
  showPeriod?: boolean;
}) {
  if (!scope) return null;
  const many = scope.locations.length > 1;
  const toggleLocation = (code: string) => {
    const has = filters.locations.includes(code);
    const next = has ? filters.locations.filter((c) => c !== code) : [...filters.locations, code];
    // Every location picked is the same as "All".
    onChange({ ...filters, locations: next.length === scope.locations.length ? [] : next });
  };
  return (
    <View style={styles.filters}>
      {many && (
        <ChipRow>
          <FilterChip
            label="All locations"
            selected={!filters.locations.length}
            onPress={() => onChange({ ...filters, locations: [] })}
          />
          {scope.locations.map((l) => (
            <FilterChip
              key={l.code}
              label={l.name}
              selected={filters.locations.includes(l.code)}
              onPress={() => toggleLocation(l.code)}
            />
          ))}
        </ChipRow>
      )}
      {scope.positions.length > 0 && (
        <ChipRow>
          <FilterChip
            label="All roles"
            selected={filters.position === 'all'}
            onPress={() => onChange({ ...filters, position: 'all' })}
          />
          {scope.positions.map((p) => (
            <FilterChip
              key={p.code}
              label={p.name}
              selected={filters.position === p.code}
              onPress={() => onChange({ ...filters, position: p.code })}
            />
          ))}
        </ChipRow>
      )}
      {showPeriod && (
        <ChipRow>
          {PERIODS.map((p) => (
            <FilterChip
              key={p.value}
              label={p.label}
              selected={filters.period === p.value}
              onPress={() => onChange({ ...filters, period: p.value })}
            />
          ))}
        </ChipRow>
      )}
    </View>
  );
}

function ChipRow({ children }: { children: React.ReactNode }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.chipRow}
    >
      {children}
    </ScrollView>
  );
}

/** A headline number with what it's out of — "No data" when there's nothing to count. */
export function MetricCard({
  label,
  value,
  total,
  hint,
  onPress,
}: {
  label: string;
  value: number;
  /** Omit for a plain count. */
  total?: number;
  hint?: string;
  onPress?: () => void;
}) {
  const hasTotal = total !== undefined;
  const empty = hasTotal && total === 0;
  const body = (
    <>
      <Text style={styles.metricLabel}>{label}</Text>
      <Text style={styles.metricValue}>
        {empty ? 'No data' : hasTotal ? `${Math.round((value / total) * 100)}%` : value}
      </Text>
      {hasTotal && !empty && (
        <Text style={styles.metricSub}>
          {value} of {total}
        </Text>
      )}
      {!!hint && <Text style={styles.metricHint}>{hint}</Text>}
    </>
  );
  return onPress ? (
    <Touchable feedback="tint" onPress={onPress} style={styles.metric}>
      {body}
    </Touchable>
  ) : (
    <View style={styles.metric}>{body}</View>
  );
}

export const READINESS_LABELS: Record<Readiness, string> = {
  ready: 'Meeting targets',
  developing: 'Needs development',
  unassessed: 'Not yet assessed',
};

const READINESS_COLORS: Record<Readiness, string> = {
  ready: C.primary,
  developing: C.gold,
  unassessed: C.track,
};

const READINESS_ORDER: Readiness[] = ['ready', 'developing', 'unassessed'];

/** Ready · developing · unassessed as one bar, with counts. */
export function StackedBar({ counts }: { counts: Record<Readiness, number> }) {
  const total = READINESS_ORDER.reduce((s, k) => s + counts[k], 0);
  return (
    <View style={styles.stacked}>
      <View style={styles.stackedTrack}>
        {total > 0 &&
          READINESS_ORDER.map((k) =>
            counts[k] ? (
              <View key={k} style={{ flex: counts[k], backgroundColor: READINESS_COLORS[k] }} />
            ) : null,
          )}
      </View>
      <View style={styles.legend}>
        {READINESS_ORDER.map((k) => (
          <View key={k} style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: READINESS_COLORS[k] }]} />
            <Text style={styles.legendText}>
              {READINESS_LABELS[k]} {counts[k]}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

export function ReadinessBadge({ value }: { value: Readiness }) {
  return (
    <View
      style={[
        styles.badge,
        { backgroundColor: value === 'developing' ? C.goldMuted : READINESS_COLORS[value] },
      ]}
    >
      <Text style={[styles.badgeText, value === 'ready' && styles.badgeTextReady]}>
        {READINESS_LABELS[value]}
      </Text>
    </View>
  );
}

/** A thin progress bar for a 0–1 value. */
export function Meter({ value }: { value: number }) {
  return (
    <View style={styles.track}>
      <View style={[styles.fill, { width: `${Math.max(0, Math.min(1, value)) * 100}%` }]} />
    </View>
  );
}

export function Section({
  title,
  children,
  action,
}: {
  title: string;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <View style={styles.sectionWrap}>
      <View style={styles.sectionHead}>
        <Text style={styles.section}>{title}</Text>
        {action}
      </View>
      {children}
    </View>
  );
}

export function LinkText({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Touchable feedback="tint" onPress={onPress} style={styles.link}>
      <Text style={styles.linkText}>{label}</Text>
    </Touchable>
  );
}

export function Loading() {
  return <ActivityIndicator color={C.primary} style={styles.loading} />;
}

export function Notice({ title, text }: { title: string; text?: string }) {
  return (
    <View style={ui.card}>
      <Text style={ui.cardTitle}>{title}</Text>
      {!!text && <Text style={ui.cardText}>{text}</Text>}
    </View>
  );
}

/** Shared page and card styles, matching the Train tab. */
export const ui = StyleSheet.create({
  page: {
    padding: 16,
    paddingBottom: 40,
    gap: 12,
    maxWidth: 1040,
    width: '100%',
    alignSelf: 'center',
  },
  eyebrow: { ...LABEL, color: C.greenLabel, marginTop: 8 },
  title: { fontSize: 26, fontFamily: FONT.extraBold, color: C.text },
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
  hint: { fontSize: 13, fontFamily: FONT.medium, color: C.textSub },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  rowDivider: { paddingTop: 10, borderTopWidth: 1, borderTopColor: C.border },
  meta: { fontSize: 13, fontFamily: FONT.semiBold, color: C.textSub },
  grow: { flex: 1, flexShrink: 1 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
});

const styles = StyleSheet.create({
  filters: { gap: 8 },
  chipRow: { gap: 8, paddingRight: 8 },
  metric: {
    flexGrow: 1,
    flexBasis: 200,
    backgroundColor: C.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: C.border,
    padding: 16,
    gap: 2,
  },
  metricLabel: { ...LABEL, color: C.textSub },
  metricValue: { fontSize: 28, fontFamily: FONT.extraBold, color: C.primary, marginTop: 4 },
  metricSub: { fontSize: 13, fontFamily: FONT.semiBold, color: C.textBody },
  metricHint: { fontSize: 12, fontFamily: FONT.medium, color: C.textSub, marginTop: 2 },
  stacked: { gap: 10 },
  stackedTrack: {
    height: 14,
    borderRadius: 7,
    backgroundColor: C.track,
    overflow: 'hidden',
    flexDirection: 'row',
  },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 10, height: 10, borderRadius: 5 },
  legendText: { fontSize: 13, fontFamily: FONT.semiBold, color: C.textBody },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, alignSelf: 'flex-start' },
  badgeText: { fontSize: 11.5, fontFamily: FONT.bold, color: C.text },
  badgeTextReady: { color: C.bg },
  track: { height: 6, borderRadius: 3, backgroundColor: C.track, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: C.primary, borderRadius: 3 },
  sectionWrap: { gap: 8, marginTop: 8 },
  sectionHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  section: { ...LABEL, color: C.textSub },
  link: { paddingVertical: 4, borderRadius: 6 },
  linkText: { fontSize: 14, fontFamily: FONT.semiBold, color: C.primary },
  loading: { marginTop: 32 },
});

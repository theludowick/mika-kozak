import React from 'react';
import { View, Text, ScrollView, StyleSheet, Platform, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path, Polygon } from 'react-native-svg';
import { Touchable } from '../../components/ui/Touchable';
import { ProgressBar } from '../../components/ui/ProgressBar';
import { ActionIcon } from '../../components/ui/ListActionsMenu';
import { LocationHeaderButton } from '../../contexts/LocationContext';
import { useProfileSheet } from '../../contexts/ProfileSheetContext';
import type { QuizOfDayStatus } from '../../services/quizOfDayService';
import type {
  UserStats,
  DailyQuest,
  AchievementDefinition,
} from '../../services/gamificationService';
import type { QuizHubInsights } from '../../services/quizHubService';
import { getRankProgress } from './ranks';
import { C, FONT } from '../../constants/theme';

const DESKTOP_BREAKPOINT = 900;
// Above this many questions the per-question segments get too thin to read —
// fall back to one continuous bar.
const MAX_PROGRESS_SEGMENTS = 24;

// Banner palette (on the dark green hero)
const ON_DARK = C.bg;
const ON_DARK_SUB = 'rgba(247,245,238,0.72)';
const ON_DARK_MUTED = 'rgba(247,245,238,0.55)';
const ON_DARK_FAINT = 'rgba(247,245,238,0.14)';

export interface PausedSessionSummary {
  answered: number;
  total: number;
  isQuizOfDay: boolean;
}

interface QuizHubScreenProps {
  firstName: string | null;
  userStats: UserStats | null | undefined;
  insights: QuizHubInsights | undefined;
  dailyQuests: DailyQuest[] | undefined;
  qotdStatus: QuizOfDayStatus | null | undefined;
  qotdQuestionCount: number;
  pausedSession: PausedSessionSummary | null;
  allAchievements: AchievementDefinition[] | undefined;
  /** achievementId → unlockedAt (ISO) */
  unlockedAt: Map<string, string>;
  newAchievementCount: number;
  missedCount: number;
  onContinue: () => void;
  onStartDailyQuiz: () => void;
  onStartMissedPractice: () => void;
  onOpenOptions: () => void;
  onOpenAchievements: () => void;
}

export function QuizHubScreen(props: QuizHubScreenProps) {
  const { width } = useWindowDimensions();
  const isDesktop = Platform.OS === 'web' && width >= DESKTOP_BREAKPOINT;
  // Title + stats side by side needs ~1000px of content (sidebar is 212px).
  const heroSideBySide = isDesktop && width >= 1240;
  const insets = useSafeAreaInsets();

  const daily = <DailyChallengeCard {...props} isDesktop={isDesktop} />;
  const comeback = (
    <ComebackCard
      missedCount={props.missedCount}
      onPress={props.onStartMissedPractice}
      isDesktop={isDesktop}
    />
  );
  const rank = <RankCard totalCorrect={props.userStats?.totalCorrectAnswers ?? 0} />;
  const achievements = (
    <AchievementsCard
      allAchievements={props.allAchievements}
      unlockedAt={props.unlockedAt}
      newCount={props.newAchievementCount}
      onPress={props.onOpenAchievements}
    />
  );
  const quests =
    props.dailyQuests && props.dailyQuests.length > 0 ? (
      <DailyQuestsCard quests={props.dailyQuests} />
    ) : null;

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
      <Hero
        {...props}
        isDesktop={isDesktop}
        sideBySide={heroSideBySide}
        topInset={isDesktop ? 0 : insets.top}
      />
      {isDesktop ? (
        <View style={styles.bodyDesktop}>
          <View style={styles.bodyMain}>
            <View style={styles.cardRow}>
              <View style={styles.flex1}>{daily}</View>
              <View style={styles.flex1}>{comeback}</View>
            </View>
            {quests}
          </View>
          <View style={styles.bodySide}>
            {rank}
            {achievements}
          </View>
        </View>
      ) : (
        <View style={styles.bodyMobile}>
          {daily}
          {comeback}
          {rank}
          {achievements}
          {quests}
        </View>
      )}
    </ScrollView>
  );
}

// ── Hero banner ────────────────────────────────────────────────────────────────

function Hero({
  firstName,
  userStats,
  insights,
  pausedSession,
  qotdStatus,
  qotdQuestionCount,
  onContinue,
  onOpenOptions,
  isDesktop,
  sideBySide,
  topInset,
}: QuizHubScreenProps & { isDesktop: boolean; sideBySide: boolean; topInset: number }) {
  const { openProfile, initials, hasUnresolved } = useProfileSheet();
  const round = (userStats?.totalQuizAttempts ?? 0) + 1;
  const progress = getBannerProgress(pausedSession, qotdStatus, qotdQuestionCount);
  const greeting = firstName
    ? `Ready for your next win, ${firstName}?`
    : 'Ready for your next win?';

  const accuracy = (
    <Stat
      value={insights?.recentAccuracy != null ? `${insights.recentAccuracy}%` : '—'}
      label={
        insights && insights.recentAnswerCount > 0
          ? `Last ${insights.recentAnswerCount}`
          : 'Accuracy'
      }
      big={isDesktop}
    />
  );
  const coins = (
    <Stat value={(userStats?.totalPoints ?? 0).toLocaleString()} label="Coins" big={isDesktop} />
  );

  return (
    <View
      style={[
        styles.hero,
        isDesktop ? styles.heroDesktop : styles.heroMobile,
        { paddingTop: (isDesktop ? 20 : 16) + topInset },
      ]}
    >
      <View style={styles.heroTopRow}>
        <Text style={styles.heroEyebrow}>Round {round}</Text>
        <View style={styles.heroTopRight}>
          <LocationHeaderButton variant="onDark" />
          <Touchable
            style={styles.avatar}
            onPress={openProfile}
            accessibilityRole="button"
            accessibilityLabel="Profile"
          >
            <Text style={styles.avatarText}>{initials}</Text>
            {hasUnresolved && <View style={styles.redDot} />}
          </Touchable>
        </View>
      </View>

      {isDesktop ? (
        <View style={sideBySide ? styles.heroMainDesktop : styles.heroMainStacked}>
          <View style={styles.heroTitleBlock}>
            <Text style={[styles.heroTitle, styles.heroTitleDesktop]}>{greeting}</Text>
            {insights && (
              <Text style={[styles.heroCoach, { maxWidth: 420 }]}>{insights.coachingLine}</Text>
            )}
          </View>
          <View style={[styles.heroStatsDesktop, !sideBySide && { alignSelf: 'flex-start' }]}>
            {accuracy}
            {coins}
            <View style={styles.vDivider} />
            <StreakBlock userStats={userStats} insights={insights} compact />
          </View>
        </View>
      ) : (
        <>
          <View style={{ gap: 10 }}>
            <Text style={styles.heroTitle}>{greeting}</Text>
            {insights && <Text style={styles.heroCoach}>{insights.coachingLine}</Text>}
          </View>
          <View style={styles.heroStatsMobile}>
            <View style={styles.flex1}>{accuracy}</View>
            <View style={styles.vDividerFull} />
            <View style={styles.flex1}>{coins}</View>
          </View>
          <StreakBlock userStats={userStats} insights={insights} />
        </>
      )}

      <View style={isDesktop ? styles.resumeRowDesktop : styles.resumeColMobile}>
        <View style={isDesktop ? styles.resumeProgressDesktop : { gap: 8 }}>
          <View style={isDesktop ? styles.flex1 : undefined}>
            <SegmentedProgress answered={progress.answered} total={progress.total} isDesktop={isDesktop} />
          </View>
          <Text style={styles.resumeLabel}>{progress.label}</Text>
        </View>
        <View style={styles.resumeButtons}>
          <GearButton onPress={onOpenOptions} size={isDesktop ? 48 : 52} />
          <Touchable
            style={[
              styles.continueBtn,
              isDesktop ? { width: 200, height: 48 } : { flex: 1, height: 52 },
            ]}
            onPress={onContinue}
            accessibilityRole="button"
          >
            <Text style={styles.continueText}>Continue</Text>
          </Touchable>
        </View>
      </View>
    </View>
  );
}

// What the banner's progress row shows. Continue itself is always present;
// app/(tabs)/quiz.tsx decides what it starts using the same priority:
// paused round → today's challenge → done (practice).
function getBannerProgress(
  paused: PausedSessionSummary | null,
  qotdStatus: QuizOfDayStatus | null | undefined,
  qotdCount: number,
): { answered: number; total: number; label: string } {
  if (paused) {
    return {
      answered: paused.answered,
      total: paused.total,
      label: `${paused.isQuizOfDay ? 'Daily challenge · ' : ''}${paused.answered} of ${paused.total} answered`,
    };
  }
  if (qotdStatus?.completed) {
    const total = Math.max(qotdCount, 1);
    return { answered: total, total, label: `Daily done · ${Math.round(qotdStatus.score ?? 0)}%` };
  }
  if (qotdCount > 0) {
    return { answered: 0, total: qotdCount, label: `Today’s challenge · 0 of ${qotdCount} answered` };
  }
  return { answered: 0, total: 1, label: 'Practice round' };
}

function Stat({ value, label, big }: { value: string; label: string; big?: boolean }) {
  return (
    <View style={styles.stat}>
      <Text style={[styles.statValue, big && styles.statValueBig]}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

function StreakBlock({
  userStats,
  insights,
  compact,
}: {
  userStats: UserStats | null | undefined;
  insights: QuizHubInsights | undefined;
  compact?: boolean;
}) {
  const streak = userStats?.effectiveCurrentStreak ?? 0;
  const days = insights?.last7Days ?? [];
  const lastIdx = days.length - 1;
  const dotSize = compact ? 24 : 28;

  return (
    <View style={{ gap: 9 }}>
      <View style={[styles.streakHeader, !compact && { justifyContent: 'space-between' }]}>
        <Text style={[styles.streakTitle, compact && { fontSize: 17 }]}>
          {streak > 0 ? `${streak} day streak` : 'Start a streak today'}
        </Text>
        {insights && insights.coinsLast7Days > 0 && (
          <Text style={styles.streakCoins}>
            +{insights.coinsLast7Days.toLocaleString()} coins this week
          </Text>
        )}
      </View>
      <View style={styles.dotsRow}>
        {days.map((d, i) => {
          const isToday = i === lastIdx;
          const bg = d.played ? C.gold : isToday ? C.bg : ON_DARK_FAINT;
          return (
            <View
              key={d.date}
              style={[
                styles.dot,
                compact ? { width: dotSize, height: dotSize } : { flex: 1, height: dotSize },
                { borderRadius: dotSize / 2, backgroundColor: bg },
              ]}
              accessibilityLabel={`${d.date}: ${d.played ? 'played' : isToday ? 'today, not played yet' : 'missed'}`}
            >
              {d.played && <Text style={styles.dotCheck}>✓</Text>}
            </View>
          );
        })}
      </View>
      <Text style={styles.streakFoot}>Last 7 days · +50 coins for each daily challenge</Text>
    </View>
  );
}

function SegmentedProgress({
  answered,
  total,
  isDesktop,
}: {
  answered: number;
  total: number;
  isDesktop: boolean;
}) {
  const h = isDesktop ? 10 : 8;
  if (total > MAX_PROGRESS_SEGMENTS) {
    const pct = total > 0 ? Math.min(1, answered / total) : 0;
    return (
      <View
        style={{
          height: h,
          borderRadius: h / 2,
          backgroundColor: ON_DARK_FAINT,
          overflow: 'hidden',
        }}
      >
        <View
          style={{
            width: `${pct * 100}%`,
            height: '100%',
            backgroundColor: C.gold,
            borderRadius: h / 2,
          }}
        />
      </View>
    );
  }
  return (
    <View style={{ flexDirection: 'row', gap: isDesktop ? 5 : 4 }}>
      {Array.from({ length: total }, (_, i) => (
        <View
          key={i}
          style={{
            flex: 1,
            height: h,
            borderRadius: h / 2,
            backgroundColor: i < answered ? C.gold : ON_DARK_FAINT,
          }}
        />
      ))}
    </View>
  );
}

function GearButton({ onPress, size }: { onPress: () => void; size: number }) {
  return (
    <Touchable
      style={[styles.gearBtn, { width: size, height: size }]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="Quiz options"
    >
      <ActionIcon name="setting" size={20} color={ON_DARK} />
    </Touchable>
  );
}

// ── Body cards ────────────────────────────────────────────────────────────────

function DailyChallengeCard({
  qotdStatus,
  qotdQuestionCount,
  pausedSession,
  onStartDailyQuiz,
  onContinue,
  isDesktop,
}: QuizHubScreenProps & { isDesktop: boolean }) {
  const inProgress = !!pausedSession?.isQuizOfDay;
  const completed = !!qotdStatus?.completed;

  let subtitle: string;
  let action: { label: string; onPress: () => void } | null = null;
  if (inProgress && pausedSession) {
    subtitle = `In progress · ${pausedSession.answered} of ${pausedSession.total} answered`;
    action = { label: 'Resume →', onPress: onContinue };
  } else if (completed) {
    subtitle = `Done today · ${Math.round(qotdStatus?.score ?? 0)}%. New one tomorrow.`;
  } else if (qotdQuestionCount === 0) {
    subtitle = 'No questions for your position yet';
  } else {
    subtitle = `${qotdQuestionCount} question${qotdQuestionCount === 1 ? '' : 's'} · a fresh challenge today`;
    action = { label: 'Play today’s quiz →', onPress: onStartDailyQuiz };
  }

  return (
    <View style={[styles.featureCard, styles.dailyCard, isDesktop && styles.featureCardDesktop]}>
      <View style={styles.featureHead}>
        <View style={[styles.featureIcon, { backgroundColor: '#F1DFAE' }]}>
          <Text style={styles.featureEmoji}>{completed ? '✓' : '☀'}</Text>
        </View>
        <View style={styles.flex1}>
          <Text style={styles.featureTitle}>Daily challenge</Text>
          <Text style={styles.featureSub}>{subtitle}</Text>
        </View>
      </View>
      {action && (
        <Touchable
          style={[styles.featureBtn, { backgroundColor: C.gold }]}
          onPress={action.onPress}
          accessibilityRole="button"
        >
          <Text style={[styles.featureBtnText, { color: C.primaryDark }]}>{action.label}</Text>
        </Touchable>
      )}
    </View>
  );
}

function ComebackCard({
  missedCount,
  onPress,
  isDesktop,
}: {
  missedCount: number;
  onPress: () => void;
  isDesktop: boolean;
}) {
  const hasMisses = missedCount > 0;
  return (
    <View style={[styles.featureCard, styles.comebackCard, isDesktop && styles.featureCardDesktop]}>
      <View style={styles.featureHead}>
        <View style={[styles.featureIcon, { backgroundColor: '#D5E5D7' }]}>
          <Text style={[styles.featureEmoji, { color: C.primary }]}>↻</Text>
        </View>
        <View style={styles.flex1}>
          <Text style={styles.featureTitle}>Make a comeback</Text>
          <Text style={[styles.featureSub, { color: '#43604D' }]}>
            {hasMisses
              ? `${missedCount} missed question${missedCount === 1 ? '' : 's'}. Another shot.`
              : 'No missed questions. Clean sheet.'}
          </Text>
        </View>
      </View>
      {hasMisses && (
        <Touchable
          style={[styles.featureBtn, { backgroundColor: '#CADDCC' }]}
          onPress={onPress}
          accessibilityRole="button"
        >
          <Text style={[styles.featureBtnText, { color: '#20402C' }]}>Review mistakes →</Text>
        </Touchable>
      )}
    </View>
  );
}

function RankCard({ totalCorrect }: { totalCorrect: number }) {
  const { current, next, fraction } = getRankProgress(totalCorrect);
  const r = 50;
  const half = Math.PI * r; // length of the semicircle arc
  const arc = `M ${60 - r} 60 A ${r} ${r} 0 0 1 ${60 + r} 60`;
  return (
    <View style={[styles.whiteCard, styles.rankCard]}>
      <View style={{ width: 146, height: 84 }}>
        <Svg width={146} height={84} viewBox="0 0 120 66">
          {/* Semicircle drawn left→right as a path (no rotate transform — breaks on web). */}
          <Path d={arc} fill="none" stroke={C.track} strokeWidth={11} strokeLinecap="round" />
          {fraction > 0 && (
            <Path
              d={arc}
              fill="none"
              stroke={C.primary}
              strokeWidth={11}
              strokeLinecap="round"
              strokeDasharray={`${half * fraction} ${half * 2}`}
            />
          )}
        </Svg>
        <View style={styles.gaugeLabel} pointerEvents="none">
          <Text style={styles.gaugeValue}>{totalCorrect.toLocaleString()}</Text>
          <Text style={styles.gaugeOf}>
            {next ? `OF ${next.minCorrect.toLocaleString()}` : 'TOP RANK'}
          </Text>
        </View>
      </View>
      <Text style={styles.rankEyebrow}>Your rank</Text>
      <Text style={styles.rankTitle}>{current.title}</Text>
      <Text style={styles.rankNext}>
        {next ? `Next rank: ${next.title}` : 'You’ve reached the top. Legendary.'}
      </Text>
      <Text style={styles.rankHint}>Ranks are earned with correct answers</Text>
    </View>
  );
}

export function HexBadge({
  icon,
  locked,
  size = 56,
}: {
  icon: string;
  locked?: boolean;
  size?: number;
}) {
  const h = size * 1.1;
  const pts = `${size / 2},0 ${size},${h * 0.25} ${size},${h * 0.75} ${size / 2},${h} 0,${h * 0.75} 0,${h * 0.25}`;
  return (
    <View style={{ width: size, height: h, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={h} style={StyleSheet.absoluteFill}>
        <Polygon points={pts} fill={locked ? C.surfaceHigh : '#EBD9A8'} />
      </Svg>
      <Text style={[styles.hexIcon, { fontSize: size * 0.42 }, locked && { opacity: 0.35 }]}>
        {icon}
      </Text>
    </View>
  );
}

function AchievementsCard({
  allAchievements,
  unlockedAt,
  newCount,
  onPress,
}: {
  allAchievements: AchievementDefinition[] | undefined;
  unlockedAt: Map<string, string>;
  newCount: number;
  onPress: () => void;
}) {
  const all = allAchievements ?? [];
  const unlocked = all
    .filter((a) => unlockedAt.has(a.id))
    .sort((a, b) => (unlockedAt.get(b.id) ?? '').localeCompare(unlockedAt.get(a.id) ?? ''));
  // Most recent unlocks first; if fewer than 3, pad with the next ones to chase.
  const locked = all.filter((a) => !unlockedAt.has(a.id));
  const shown = [...unlocked, ...locked].slice(0, 3);

  const sub =
    unlocked.length === 0
      ? `${all.length} to unlock`
      : `${unlocked.length} unlocked${newCount > 0 ? ` · ${newCount} new` : ''}`;

  return (
    <Touchable
      feedback="tint"
      style={[styles.whiteCard, styles.achCard]}
      onPress={onPress}
      accessibilityRole="button"
    >
      <View style={styles.achHead}>
        <View style={styles.achIcon}>
          <Text style={{ fontSize: 18 }}>🏆</Text>
        </View>
        <View style={styles.flex1}>
          <Text style={styles.achTitle}>Achievements</Text>
          <Text style={styles.achSub}>{sub}</Text>
        </View>
        {newCount > 0 && <View style={styles.newDot} />}
        <Text style={styles.chevron}>›</Text>
      </View>
      {shown.length > 0 && (
        <View style={styles.achRow}>
          {shown.map((a) => (
            <View key={a.id} style={styles.achItem}>
              <HexBadge icon={a.icon} locked={!unlockedAt.has(a.id)} />
              <Text style={styles.achName} numberOfLines={2}>
                {a.name}
              </Text>
            </View>
          ))}
        </View>
      )}
    </Touchable>
  );
}

function DailyQuestsCard({ quests }: { quests: DailyQuest[] }) {
  return (
    <View style={[styles.whiteCard, { padding: 16, gap: 12 }]}>
      <Text style={styles.achTitle}>Daily quests</Text>
      {quests.map((q) => (
        <View key={q.code} style={{ gap: 6 }}>
          <View style={styles.questHead}>
            <Text style={styles.questName}>
              {q.completed ? '✓ ' : ''}
              {q.name}
            </Text>
            <Text style={styles.questReward}>+{q.pointsReward} coins</Text>
          </View>
          <ProgressBar current={q.progress} total={q.target} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: C.bg },
  scrollContent: { flexGrow: 1 },
  flex1: { flex: 1, minWidth: 0 },

  // Hero
  hero: { backgroundColor: C.primaryDark },
  heroDesktop: { paddingHorizontal: 30, paddingBottom: 22, gap: 18 },
  heroMobile: { paddingHorizontal: 20, paddingBottom: 20, gap: 16 },
  heroTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  heroEyebrow: {
    fontFamily: FONT.bold,
    fontSize: 10,
    letterSpacing: 2.4,
    textTransform: 'uppercase',
    color: C.gold,
  },
  heroTopRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: C.gold,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontFamily: FONT.extraBold, fontSize: 12, color: C.primaryDark },
  redDot: {
    position: 'absolute',
    top: -2,
    right: -2,
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: C.error,
    borderWidth: 1.5,
    borderColor: C.primaryDark,
  },
  heroMainDesktop: { flexDirection: 'row', alignItems: 'flex-end', gap: 28 },
  heroMainStacked: { gap: 20 },
  heroTitleBlock: { flex: 1, gap: 12, minWidth: 0 },
  heroTitle: {
    fontFamily: FONT.extraBold,
    fontSize: 28,
    color: ON_DARK,
    letterSpacing: -1.1,
    lineHeight: 30,
  },
  heroTitleDesktop: { fontSize: 38, letterSpacing: -1.7, lineHeight: 40 },
  heroCoach: { fontFamily: FONT.semiBold, fontSize: 14.5, lineHeight: 22, color: ON_DARK_SUB },
  heroStatsDesktop: { flexDirection: 'row', alignItems: 'flex-end', gap: 24, paddingBottom: 2 },
  heroStatsMobile: {
    flexDirection: 'row',
    paddingVertical: 14,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: ON_DARK_FAINT,
  },
  stat: { alignItems: 'center', gap: 6 },
  statValue: {
    fontFamily: FONT.extraBold,
    fontSize: 36,
    color: ON_DARK,
    letterSpacing: -1.5,
    lineHeight: 38,
  },
  statValueBig: { fontSize: 42, letterSpacing: -1.8, lineHeight: 44 },
  statLabel: {
    fontFamily: FONT.bold,
    fontSize: 9.5,
    letterSpacing: 1.6,
    textTransform: 'uppercase',
    color: ON_DARK_MUTED,
  },
  vDivider: { width: 1, height: 54, backgroundColor: 'rgba(247,245,238,0.16)' },
  vDividerFull: { width: 1, backgroundColor: 'rgba(247,245,238,0.16)' },

  streakHeader: { flexDirection: 'row', alignItems: 'baseline', gap: 9 },
  streakTitle: { fontFamily: FONT.extraBold, fontSize: 15.5, color: C.gold, letterSpacing: -0.2 },
  streakCoins: { fontFamily: FONT.semiBold, fontSize: 12, color: 'rgba(247,245,238,0.6)' },
  dotsRow: { flexDirection: 'row', gap: 6 },
  dot: { alignItems: 'center', justifyContent: 'center' },
  dotCheck: { fontFamily: FONT.extraBold, fontSize: 12, color: C.primaryDark, lineHeight: 14 },
  streakFoot: { fontFamily: FONT.semiBold, fontSize: 11.5, color: 'rgba(247,245,238,0.5)' },

  resumeRowDesktop: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  resumeProgressDesktop: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 16 },
  resumeColMobile: { gap: 16 },
  resumeLabel: { fontFamily: FONT.semiBold, fontSize: 13, color: 'rgba(247,245,238,0.62)' },
  resumeButtons: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  gearBtn: {
    borderRadius: 10,
    backgroundColor: 'rgba(247,245,238,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  continueBtn: {
    borderRadius: 10,
    backgroundColor: C.gold,
    alignItems: 'center',
    justifyContent: 'center',
  },
  continueText: { fontFamily: FONT.extraBold, fontSize: 16, color: C.primaryDark },

  // Body
  bodyDesktop: {
    flexDirection: 'row',
    gap: 16,
    paddingHorizontal: 30,
    paddingTop: 20,
    paddingBottom: 24,
    alignItems: 'flex-start',
  },
  bodyMain: { flex: 1, gap: 16, minWidth: 0 },
  bodySide: { width: 300, gap: 16 },
  cardRow: { flexDirection: 'row', gap: 16, alignItems: 'stretch' },
  bodyMobile: { paddingHorizontal: 16, paddingTop: 18, paddingBottom: 32, gap: 14 },

  featureCard: { borderRadius: 14, borderWidth: 1, padding: 16, gap: 14 },
  featureCardDesktop: { padding: 18, flex: 1, justifyContent: 'space-between' },
  dailyCard: { backgroundColor: '#FBF3DF', borderColor: '#EEDFB6' },
  comebackCard: { backgroundColor: '#E8F0E8', borderColor: '#CFDFD1' },
  featureHead: { flexDirection: 'row', alignItems: 'center', gap: 13 },
  featureIcon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  featureEmoji: { fontSize: 20, color: '#8A6A22', fontFamily: FONT.bold },
  featureTitle: { fontFamily: FONT.extraBold, fontSize: 18, color: C.text, letterSpacing: -0.4 },
  featureSub: { fontFamily: FONT.semiBold, fontSize: 13, color: C.textMuted, marginTop: 2 },
  featureBtn: { height: 50, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  featureBtnText: { fontFamily: FONT.extraBold, fontSize: 15 },

  whiteCard: {
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 14,
  },
  rankCard: {
    paddingTop: 16,
    paddingHorizontal: 18,
    paddingBottom: 14,
    alignItems: 'center',
    gap: 3,
  },
  gaugeLabel: { position: 'absolute', left: 0, right: 0, top: 36, alignItems: 'center' },
  gaugeValue: {
    fontFamily: FONT.extraBold,
    fontSize: 29,
    color: C.text,
    letterSpacing: -1,
    lineHeight: 31,
  },
  gaugeOf: { fontFamily: FONT.extraBold, fontSize: 10.5, color: C.textMuted, letterSpacing: 1.4 },
  rankEyebrow: {
    fontFamily: FONT.bold,
    fontSize: 9.5,
    letterSpacing: 2,
    textTransform: 'uppercase',
    color: C.greenLabel,
    marginTop: 4,
  },
  rankTitle: {
    fontFamily: FONT.extraBold,
    fontSize: 19,
    lineHeight: 24,
    color: C.text,
    letterSpacing: -0.5,
    textAlign: 'center',
  },
  rankNext: {
    fontFamily: FONT.semiBold,
    fontSize: 12.5,
    color: C.textMuted,
    textAlign: 'center',
    marginTop: 3,
  },
  rankHint: {
    fontFamily: FONT.medium,
    fontSize: 11,
    color: C.chevron,
    textAlign: 'center',
    marginTop: 2,
  },

  achCard: { paddingVertical: 16, paddingHorizontal: 18, gap: 14 },
  achHead: { flexDirection: 'row', alignItems: 'center', gap: 11, minHeight: 44 },
  achIcon: {
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: C.goldMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  achTitle: { fontFamily: FONT.extraBold, fontSize: 16, color: C.text },
  achSub: { fontFamily: FONT.semiBold, fontSize: 12, color: C.textMuted, marginTop: 1 },
  newDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: C.gold },
  chevron: { fontFamily: FONT.bold, fontSize: 18, color: C.textMuted },
  achRow: { flexDirection: 'row', gap: 10 },
  achItem: { flex: 1, alignItems: 'center', gap: 7 },
  hexIcon: { textAlign: 'center' },
  achName: { fontFamily: FONT.semiBold, fontSize: 11.5, color: C.text, textAlign: 'center' },

  questHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: 8,
  },
  questName: { fontFamily: FONT.semiBold, fontSize: 13, color: C.textBody, flexShrink: 1 },
  questReward: { fontFamily: FONT.bold, fontSize: 11.5, color: '#8A6A22' },
});

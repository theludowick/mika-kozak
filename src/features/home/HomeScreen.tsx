import React, { useMemo, useState, useRef, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  useWindowDimensions,
  ActivityIndicator,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useAuth } from '../auth/AuthContext';
import { useLocation } from '../../contexts/LocationContext';
import { useMenuItems } from '../../services/menuService';
import { resolveField } from '../../types/menu';
import { blocksToPlainText } from '../../utils/blocksToText';
import { useSopsForLocation } from '../../services/sopService';
import { useLatestQuizAttempt } from '../../services/quizService';
import { useQuizOfDayStatus, type QuizOfDayStatus } from '../../services/quizOfDayService';
import {
  useUserStats,
  useDailyQuests,
  type UserStats,
  type DailyQuest,
} from '../../services/gamificationService';
import { useChatMutation, type ChatReference, type ChatImage } from '../../services/chatService';
import { loadChatHistory, saveChatHistory } from '../../services/chatHistoryStorage';
import { TOPIC_LIST } from '../../constants/topics';
import { Touchable } from '../../components/ui/Touchable';
import { ImageWithFallback } from '../../components/ui/ImageWithFallback';
import { ImageLightbox } from '../../components/ui/ImageLightbox';
import { ProgressBar } from '../../components/ui/ProgressBar';
import { renderSvgIcon, type IconSpec } from '../../components/ui/Icon';
import { C, FONT, LABEL } from '../../constants/theme';
import type { MenuItem, LocationCode } from '../../types/menu';
import type { SopListItem } from '../../types/sop';

interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
  /** Client-side failure notice — excluded when building history sent back to the model. */
  isError?: boolean;
  references?: ChatReference[];
  images?: ChatImage[];
}

const DESKTOP_BREAKPOINT = 900;

const SUGGESTED_QUESTIONS = [
  'Does the Banosh contain gluten?',
  'How do I handle a walk-out?',
  'What glass for the Old Fashioned?',
];

// Material "chat" / "send" glyphs — short, well-known paths, filled.
const CHAT_ICON: IconSpec = {
  viewBox: '0 0 24 24',
  d: ['M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2z'],
};
const SEND_ICON: IconSpec = { viewBox: '0 0 24 24', d: ['M2.01 21L23 12 2.01 3 2 10l15 2-15 2z'] };

function pickRandom<T>(arr: T[] | undefined): T | null {
  if (!arr || arr.length === 0) return null;
  return arr[Math.floor(Math.random() * arr.length)] ?? null;
}

function topicLabel(topics: string[]): string {
  if (topics.length === 0 || topics.length === TOPIC_LIST.length) return 'All Topics';
  if (topics.length === 1) return topics[0]!;
  return `${topics.length} topics`;
}

export function HomeScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const isDesktop = Platform.OS === 'web' && width >= DESKTOP_BREAKPOINT;

  const { user } = useAuth();
  const { location, position } = useLocation();

  const [chatInput, setChatInput] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const chatMutation = useChatMutation();

  // Load this user's on-device chat history once on mount, then persist any
  // change (capped at 5MB, oldest messages evicted first — see
  // chatHistoryStorage.ts). Skipped entirely without a signed-in user id so
  // history never gets written to/read from an unscoped, cross-account key.
  const historyLoadedRef = useRef(false);
  useEffect(() => {
    if (!user?.id) return;
    historyLoadedRef.current = false;
    loadChatHistory<ChatMessage>(user.id).then((saved) => {
      if (saved.length > 0) setMessages(saved);
      historyLoadedRef.current = true;
    });
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id || !historyLoadedRef.current) return;
    void saveChatHistory(user.id, messages);
  }, [user?.id, messages]);

  const { data: menuItems } = useMenuItems();
  const { data: sops } = useSopsForLocation(location, position);
  const { data: latestAttempt } = useLatestQuizAttempt(user?.id);
  const { data: qotdStatus } = useQuizOfDayStatus(user?.id);
  const { data: userStats } = useUserStats(user?.id);
  const { data: dailyQuests } = useDailyQuests(user?.id);

  const funFactItem = useMemo(() => {
    const candidates = (menuItems ?? []).filter(
      (item) =>
        item.locations.includes(location) &&
        blocksToPlainText(resolveField(item, location, 'facts')).trim().length > 0,
    );
    return pickRandom(candidates);
  }, [menuItems, location]);

  const featuredSop = useMemo(() => pickRandom(sops), [sops]);

  const handleSend = (raw: string) => {
    const question = raw.trim();
    if (!question || chatMutation.isPending) return;
    const history = messages.filter((m) => !m.isError).map(({ role, text }) => ({ role, text }));
    setChatInput('');
    setMessages((prev) => [...prev, { role: 'user', text: question }]);
    chatMutation.mutate(
      { question, location, position, history },
      {
        onSuccess: (data) => {
          setMessages((prev) => [
            ...prev,
            {
              role: 'assistant',
              text: data.answer,
              references: data.references,
              images: data.images,
            },
          ]);
        },
        onError: (err) => {
          setMessages((prev) => [
            ...prev,
            {
              role: 'assistant',
              text: `Sorry, something went wrong: ${(err as Error).message}`,
              isError: true,
            },
          ]);
        },
      },
    );
  };

  const askProps = {
    chatInput,
    setChatInput,
    onSend: handleSend,
    isSending: chatMutation.isPending,
  };

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      {isDesktop ? (
        <DesktopDashboard
          {...askProps}
          messages={messages}
          location={location}
          latestAttempt={latestAttempt}
          qotdStatus={qotdStatus}
          userStats={userStats}
          dailyQuests={dailyQuests}
          funFactItem={funFactItem}
          featuredSop={featuredSop}
          onOpenQuiz={() => router.push('/(tabs)/quiz?mode=qotd' as never)}
          onOpenMenuItem={(id) => router.push(`/menu/${id}`)}
          onOpenSop={(id) => router.push(`/sop/${id}` as never)}
        />
      ) : (
        <MobileHome
          {...askProps}
          messages={messages}
          latestAttempt={latestAttempt}
          qotdStatus={qotdStatus}
          userStats={userStats}
          dailyQuests={dailyQuests}
          onOpenQuiz={() => router.push('/(tabs)/quiz?mode=qotd' as never)}
          onOpenMenuItem={(id) => router.push(`/menu/${id}`)}
          onOpenSop={(id) => router.push(`/sop/${id}` as never)}
        />
      )}
    </KeyboardAvoidingView>
  );
}

// ── Shared bits ───────────────────────────────────────────────────────────────

function HeroIcon() {
  return (
    <View style={styles.heroIconBox}>
      {renderSvgIcon(CHAT_ICON, 22, C.gold) ?? <Text style={styles.heroIconGlyph}>💬</Text>}
    </View>
  );
}

function AskPrompt() {
  return (
    <>
      <HeroIcon />
      <Text style={styles.headline}>What do you need to know?</Text>
      <Text style={styles.subtext}>Answers come from the menu and SOP pages.</Text>
    </>
  );
}

function SuggestedQuestions({ onPress }: { onPress: (q: string) => void }) {
  // onPress both fills the input and immediately sends — see HomeScreen.onSend.
  return (
    <View style={styles.suggestions}>
      {SUGGESTED_QUESTIONS.map((q) => (
        <Touchable key={q} feedback="tint" style={styles.suggestionRow} onPress={() => onPress(q)}>
          <Text style={styles.suggestionText}>{q}</Text>
        </Touchable>
      ))}
    </View>
  );
}

function ChatInputBar({
  value,
  onChangeText,
  onSend,
  isSending,
}: {
  value: string;
  onChangeText: (v: string) => void;
  onSend: (v: string) => void;
  isSending: boolean;
}) {
  return (
    <View style={styles.chatInputRow}>
      <TextInput
        style={styles.chatInput}
        placeholder="Ask anything about menu or SOPs..."
        placeholderTextColor={C.textMuted}
        value={value}
        onChangeText={onChangeText}
        onSubmitEditing={() => onSend(value)}
        returnKeyType="send"
        editable={!isSending}
      />
      <Touchable
        style={[styles.sendBtn, isSending && styles.sendBtnDisabled]}
        onPress={() => onSend(value)}
        disabled={isSending}
        accessibilityRole="button"
        accessibilityLabel="Send"
      >
        {isSending ? (
          <ActivityIndicator size="small" color={C.bg} />
        ) : (
          (renderSvgIcon(SEND_ICON, 17, C.bg) ?? <Text style={styles.sendBtnGlyph}>➤</Text>)
        )}
      </Touchable>
    </View>
  );
}

function ChatThread({
  messages,
  isSending,
  onOpenSop,
  onOpenMenuItem,
}: {
  messages: ChatMessage[];
  isSending: boolean;
  onOpenSop?: (id: string) => void;
  onOpenMenuItem?: (id: string) => void;
}) {
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  return (
    <View style={styles.thread}>
      {messages.map((m, i) => (
        <View
          key={i}
          style={[
            styles.bubbleRow,
            m.role === 'user' ? styles.bubbleRowUser : styles.bubbleRowAssistant,
          ]}
        >
          <View
            style={[styles.bubble, m.role === 'user' ? styles.bubbleUser : styles.bubbleAssistant]}
          >
            <Text style={m.role === 'user' ? styles.bubbleTextUser : styles.bubbleTextAssistant}>
              {m.text}
            </Text>
            {!!m.images?.length && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.chatImageRow}
              >
                {m.images.map((img, j) => (
                  <Touchable key={j} feedback="lift" onPress={() => setLightboxUrl(img.url)}>
                    <ImageWithFallback
                      uri={img.url}
                      style={styles.chatImage}
                      aspectRatio={1}
                      contentFit="cover"
                      accessibilityLabel="Attached photo"
                    />
                  </Touchable>
                ))}
              </ScrollView>
            )}
            {!!m.references?.length && (
              <View style={styles.referenceRow}>
                {m.references.map((ref, j) => (
                  <Touchable
                    key={j}
                    feedback="tint"
                    style={styles.referenceChip}
                    onPress={() =>
                      ref.type === 'sop' ? onOpenSop?.(ref.id) : onOpenMenuItem?.(ref.id)
                    }
                  >
                    <Text style={styles.referenceChipText} numberOfLines={1}>
                      {ref.type === 'sop' ? 'SOP · ' : 'Menu · '}
                      {ref.title}
                    </Text>
                  </Touchable>
                ))}
              </View>
            )}
          </View>
        </View>
      ))}
      {isSending && (
        <View style={[styles.bubbleRow, styles.bubbleRowAssistant]}>
          <View style={[styles.bubble, styles.bubbleAssistant, styles.bubbleThinking]}>
            <ActivityIndicator size="small" color={C.textSub} />
          </View>
        </View>
      )}
      <ImageLightbox
        visible={!!lightboxUrl}
        imageUrl={lightboxUrl}
        onClose={() => setLightboxUrl(null)}
      />
    </View>
  );
}

function QuizOfDayCard({
  onPress,
  status,
  style,
}: {
  onPress: () => void;
  status: QuizOfDayStatus | null | undefined;
  style?: object;
}) {
  return (
    <Touchable style={[styles.quizDayCard, style]} onPress={onPress}>
      <Text style={styles.quizDayLabel}>QUIZ OF THE DAY</Text>
      <Text style={styles.quizDayTitle}>
        {status?.completed
          ? `✓ Completed — ${Math.round(status.score ?? 0)}%`
          : 'Take Today’s Quiz'}
      </Text>
      <Text style={styles.quizDayArrow}>→</Text>
    </Touchable>
  );
}

function StreakCard({ stats, style }: { stats: UserStats | null | undefined; style?: object }) {
  return (
    <View style={[styles.lastScoreCard, style]}>
      <Text style={styles.lastScoreLabel}>STREAK</Text>
      {stats && stats.effectiveCurrentStreak > 0 ? (
        <Text style={styles.lastScoreValue}>
          🔥 {stats.effectiveCurrentStreak}-day <Text style={styles.lastScoreDot}>·</Text>{' '}
          {stats.totalPoints} coins
        </Text>
      ) : (
        <Text style={styles.lastScoreEmpty}>Start a streak today</Text>
      )}
    </View>
  );
}

function DailyQuestsCard({ quests, style }: { quests: DailyQuest[] | undefined; style?: object }) {
  if (!quests || quests.length === 0) return null;
  return (
    <View style={[styles.sideCard, style]}>
      <Text style={styles.sideCardLabel}>DAILY QUESTS</Text>
      {quests.map((q) => (
        <View key={q.code} style={styles.questRow}>
          <Text style={styles.questName}>
            {q.completed ? '✓ ' : ''}
            {q.name}
          </Text>
          <ProgressBar current={q.progress} total={q.target} />
        </View>
      ))}
    </View>
  );
}

function LastScoreCard({
  attempt,
  style,
}: {
  attempt: { score: number; filters: { topics: string[] } } | null | undefined;
  style?: object;
}) {
  return (
    <View style={[styles.lastScoreCard, style]}>
      <Text style={styles.lastScoreLabel}>LAST QUIZ SCORE</Text>
      {attempt ? (
        <Text style={styles.lastScoreValue}>
          {Math.round(attempt.score)}% <Text style={styles.lastScoreDot}>·</Text>{' '}
          {topicLabel(attempt.filters.topics)}
        </Text>
      ) : (
        <Text style={styles.lastScoreEmpty}>Take your first quiz</Text>
      )}
    </View>
  );
}

// ── Mobile layout (matches the reference mock 1:1) ────────────────────────────

interface AskProps {
  chatInput: string;
  setChatInput: (v: string) => void;
  onSend: (v: string) => void;
  isSending: boolean;
}

function MobileHome({
  chatInput,
  setChatInput,
  onSend,
  isSending,
  messages,
  latestAttempt,
  qotdStatus,
  userStats,
  dailyQuests,
  onOpenQuiz,
  onOpenMenuItem,
  onOpenSop,
}: AskProps & {
  messages: ChatMessage[];
  latestAttempt: { score: number; filters: { topics: string[] } } | null | undefined;
  qotdStatus: QuizOfDayStatus | null | undefined;
  userStats: UserStats | null | undefined;
  dailyQuests: DailyQuest[] | undefined;
  onOpenQuiz: () => void;
  onOpenMenuItem: (id: string) => void;
  onOpenSop: (id: string) => void;
}) {
  const hasConversation = messages.length > 0;
  const scrollRef = useRef<ScrollView>(null);
  return (
    <ScrollView
      ref={scrollRef}
      contentContainerStyle={styles.mobileScroll}
      keyboardShouldPersistTaps="handled"
      onContentSizeChange={() => {
        if (hasConversation) scrollRef.current?.scrollToEnd({ animated: true });
      }}
    >
      {hasConversation ? (
        <ChatThread
          messages={messages}
          isSending={isSending}
          onOpenSop={onOpenSop}
          onOpenMenuItem={onOpenMenuItem}
        />
      ) : (
        <>
          <View style={styles.mobileTop}>
            <AskPrompt />
            <SuggestedQuestions onPress={onSend} />
          </View>
          <View style={styles.mobileSpacer} />
        </>
      )}

      <View style={styles.mobileTileRow}>
        <QuizOfDayCard onPress={onOpenQuiz} status={qotdStatus} style={styles.mobileTile} />
        <LastScoreCard attempt={latestAttempt} style={styles.mobileTile} />
      </View>
      <StreakCard stats={userStats} style={styles.mobileFullCard} />
      <DailyQuestsCard quests={dailyQuests} style={styles.mobileFullCard} />
      <ChatInputBar
        value={chatInput}
        onChangeText={setChatInput}
        onSend={onSend}
        isSending={isSending}
      />
    </ScrollView>
  );
}

// ── Desktop dashboard (wider viewport — more room, so more to look at) ───────

function DesktopDashboard({
  chatInput,
  setChatInput,
  onSend,
  isSending,
  messages,
  location,
  latestAttempt,
  qotdStatus,
  userStats,
  dailyQuests,
  funFactItem,
  featuredSop,
  onOpenQuiz,
  onOpenMenuItem,
  onOpenSop,
}: AskProps & {
  messages: ChatMessage[];
  location: LocationCode;
  latestAttempt: { score: number; filters: { topics: string[] } } | null | undefined;
  qotdStatus: QuizOfDayStatus | null | undefined;
  userStats: UserStats | null | undefined;
  dailyQuests: DailyQuest[] | undefined;
  funFactItem: MenuItem | null;
  featuredSop: SopListItem | null;
  onOpenQuiz: () => void;
  onOpenMenuItem: (id: string) => void;
  onOpenSop: (id: string) => void;
}) {
  const hasConversation = messages.length > 0;
  const threadScrollRef = useRef<ScrollView>(null);
  return (
    <ScrollView contentContainerStyle={styles.desktopScroll}>
      <View style={styles.desktopGrid}>
        <View style={styles.desktopMain}>
          <View style={styles.askCard}>
            {hasConversation ? (
              <ScrollView
                ref={threadScrollRef}
                style={styles.desktopThreadScroll}
                keyboardShouldPersistTaps="handled"
                onContentSizeChange={() => threadScrollRef.current?.scrollToEnd({ animated: true })}
              >
                <ChatThread
                  messages={messages}
                  isSending={isSending}
                  onOpenSop={onOpenSop}
                  onOpenMenuItem={onOpenMenuItem}
                />
              </ScrollView>
            ) : (
              <>
                <AskPrompt />
                <SuggestedQuestions onPress={onSend} />
              </>
            )}
            <ChatInputBar
              value={chatInput}
              onChangeText={setChatInput}
              onSend={onSend}
              isSending={isSending}
            />
          </View>
        </View>

        <View style={styles.desktopSidebar}>
          <QuizOfDayCard onPress={onOpenQuiz} status={qotdStatus} />
          <LastScoreCard attempt={latestAttempt} />
          <StreakCard stats={userStats} />
          <DailyQuestsCard quests={dailyQuests} />

          <View style={styles.sideCard}>
            <Text style={styles.sideCardLabel}>FUN FACT</Text>
            {funFactItem ? (
              <Touchable
                feedback="tint"
                style={styles.sideCardTouchArea}
                onPress={() => onOpenMenuItem(funFactItem.id)}
              >
                <Text style={styles.sideCardBody} numberOfLines={4}>
                  {blocksToPlainText(resolveField(funFactItem, location, 'facts'))}
                </Text>
                <Text style={styles.sideCardFooter}>— {funFactItem.name}</Text>
              </Touchable>
            ) : (
              <Text style={styles.sideCardEmpty}>Nothing to share yet.</Text>
            )}
          </View>

          <View style={styles.sideCard}>
            <Text style={styles.sideCardLabel}>FEATURED SOP</Text>
            {featuredSop ? (
              <Touchable
                feedback="tint"
                style={styles.sideCardTouchArea}
                onPress={() => onOpenSop(featuredSop.id)}
              >
                <Text style={styles.sideCardBody} numberOfLines={2}>
                  {featuredSop.title}
                </Text>
                <Text style={styles.sideCardFooter}>{featuredSop.categoryName}</Text>
              </Touchable>
            ) : (
              <Text style={styles.sideCardEmpty}>No SOPs published yet.</Text>
            )}
          </View>
        </View>
      </View>
    </ScrollView>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },

  heroIconBox: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: C.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  heroIconGlyph: { fontSize: 22 },
  headline: {
    fontSize: 22,
    color: C.text,
    fontFamily: FONT.extraBold,
    textAlign: 'center',
    letterSpacing: -0.3,
  },
  subtext: {
    fontSize: 13.5,
    color: C.textSub,
    fontFamily: FONT.regular,
    textAlign: 'center',
    marginTop: 6,
  },

  suggestions: { width: '100%', gap: 10, marginTop: 24 },
  suggestionRow: {
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  suggestionText: { fontSize: 14, color: C.text, fontFamily: FONT.medium },

  chatInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    width: '100%',
    backgroundColor: C.surface,
    borderWidth: 1.5,
    borderColor: C.primary,
    borderRadius: 26,
    paddingLeft: 18,
    paddingRight: 6,
    paddingVertical: 6,
  },
  chatInput: { flex: 1, fontSize: 14, color: C.text, fontFamily: FONT.regular, paddingVertical: 6 },
  sendBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: C.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnDisabled: { opacity: 0.6 },
  sendBtnGlyph: { color: C.bg, fontSize: 15 },

  thread: { width: '100%', gap: 10 },
  bubbleRow: { flexDirection: 'row', width: '100%' },
  bubbleRowUser: { justifyContent: 'flex-end' },
  bubbleRowAssistant: { justifyContent: 'flex-start' },
  bubble: { maxWidth: '85%', borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10 },
  bubbleUser: { backgroundColor: C.primary, borderBottomRightRadius: 4 },
  bubbleAssistant: {
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderBottomLeftRadius: 4,
  },
  bubbleThinking: { paddingVertical: 12, paddingHorizontal: 16 },
  bubbleTextUser: { fontSize: 14, color: C.bg, fontFamily: FONT.medium, lineHeight: 20 },
  bubbleTextAssistant: { fontSize: 14, color: C.text, fontFamily: FONT.regular, lineHeight: 20 },

  chatImageRow: { marginTop: 10 },
  chatImage: { width: 96, height: 96, borderRadius: 10, marginRight: 8 },

  referenceRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  referenceChip: {
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    maxWidth: 220,
  },
  referenceChipText: { fontSize: 12, color: C.primary, fontFamily: FONT.medium },

  quizDayCard: {
    backgroundColor: C.primary,
    borderRadius: 14,
    padding: 16,
    minHeight: 88,
    justifyContent: 'flex-end',
  },
  quizDayLabel: { ...LABEL, color: C.gold, marginBottom: 6 },
  quizDayTitle: { fontSize: 15, color: C.bg, fontFamily: FONT.bold, lineHeight: 19 },
  quizDayArrow: { color: C.bg, fontSize: 16, fontFamily: FONT.bold, marginTop: 4 },

  lastScoreCard: {
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 14,
    padding: 16,
    minHeight: 88,
    justifyContent: 'flex-end',
  },
  lastScoreLabel: { ...LABEL, color: C.textMuted, marginBottom: 6 },
  lastScoreValue: { fontSize: 15, color: C.text, fontFamily: FONT.bold, lineHeight: 19 },
  lastScoreDot: { color: C.textMuted },
  lastScoreEmpty: { fontSize: 13, color: C.textSub, fontFamily: FONT.medium, lineHeight: 18 },

  // ── Mobile ──────────────────────────────────────────────────────────────────
  mobileScroll: { flexGrow: 1, padding: 20, paddingBottom: 16 },
  mobileTop: { alignItems: 'center', marginTop: 32 },
  mobileSpacer: { flex: 1, minHeight: 32 },
  mobileTileRow: { flexDirection: 'row', gap: 10, marginBottom: 10 },
  mobileTile: { flex: 1 },
  mobileFullCard: { marginBottom: 10 },

  // ── Desktop ─────────────────────────────────────────────────────────────────
  desktopScroll: { padding: 32, alignItems: 'center' },
  desktopGrid: {
    flexDirection: 'row',
    gap: 24,
    width: '100%',
    maxWidth: 1120,
  },
  desktopMain: { flex: 1.7, minWidth: 0 },
  desktopSidebar: { flex: 1, minWidth: 300, maxWidth: 360, gap: 14 },

  askCard: {
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 20,
    padding: 36,
    alignItems: 'center',
    maxWidth: 720,
    alignSelf: 'center',
    width: '100%',
  },
  desktopThreadScroll: { maxHeight: 420, width: '100%', marginBottom: 20 },

  sideCard: {
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 14,
    padding: 16,
  },
  sideCardLabel: { ...LABEL, color: C.textMuted, marginBottom: 8 },
  sideCardTouchArea: {
    borderRadius: 8,
    marginHorizontal: -4,
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  sideCardBody: { fontSize: 13.5, color: C.textBody, fontFamily: FONT.medium, lineHeight: 19 },
  sideCardFooter: { fontSize: 11.5, color: C.primary, fontFamily: FONT.semiBold, marginTop: 8 },
  sideCardEmpty: { fontSize: 13, color: C.textMuted, fontFamily: FONT.regular },

  questRow: { marginTop: 4 },
  questName: { fontSize: 13, color: C.textBody, fontFamily: FONT.medium, marginBottom: 6 },
});

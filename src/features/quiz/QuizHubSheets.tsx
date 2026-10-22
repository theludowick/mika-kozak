import React from 'react';
import {
  View,
  Text,
  Modal,
  ScrollView,
  StyleSheet,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Touchable } from '../../components/ui/Touchable';
import type { AchievementDefinition } from '../../services/gamificationService';
import { HexBadge } from './QuizHubScreen';
import { C, FONT, LABEL } from '../../constants/theme';

// Bottom sheet on phones, centered card on wide web.
function Sheet({
  visible,
  onClose,
  title,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}) {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const centered = Platform.OS === 'web' && width >= 700;
  return (
    <Modal
      visible={visible}
      transparent
      animationType={centered ? 'fade' : 'slide'}
      onRequestClose={onClose}
    >
      <Touchable
        feedback={false}
        style={[styles.backdrop, centered ? styles.backdropCentered : styles.backdropBottom]}
        onPress={onClose}
        accessibilityLabel="Close"
      >
        <Touchable
          feedback={false}
          style={[
            styles.sheet,
            centered
              ? styles.sheetCentered
              : [styles.sheetBottom, { paddingBottom: 16 + insets.bottom }],
          ]}
        >
          <View style={styles.sheetHead}>
            <Text style={styles.sheetTitle}>{title}</Text>
            <Touchable
              feedback="tint"
              style={styles.closeBtn}
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close"
            >
              <Text style={styles.closeText}>✕</Text>
            </Touchable>
          </View>
          {children}
        </Touchable>
      </Touchable>
    </Modal>
  );
}

function Row({ label, sub, onPress }: { label: string; sub?: string; onPress: () => void }) {
  return (
    <Touchable feedback="tint" style={styles.row} onPress={onPress} accessibilityRole="button">
      <View style={{ flex: 1 }}>
        <Text style={styles.rowLabel}>{label}</Text>
        {sub && <Text style={styles.rowSub}>{sub}</Text>}
      </View>
      <Text style={styles.chevron}>›</Text>
    </Touchable>
  );
}

export function QuizOptionsSheet({
  visible,
  onClose,
  isAdmin,
  hasPausedSession,
  onStartPractice,
  onDiscardPaused,
  onOpenReviewQueue,
  onOpenBulkGenerate,
  onOpenAdaptiveDifficulty,
  onOpenGuestTags,
}: {
  visible: boolean;
  onClose: () => void;
  isAdmin: boolean;
  hasPausedSession: boolean;
  onStartPractice: () => void;
  onDiscardPaused: () => void;
  onOpenReviewQueue: () => void;
  onOpenBulkGenerate: () => void;
  onOpenAdaptiveDifficulty: () => void;
  onOpenGuestTags: () => void;
}) {
  // Close first so the next screen/modal isn't stacked under this one.
  const go = (fn: () => void) => () => {
    onClose();
    fn();
  };
  return (
    <Sheet visible={visible} onClose={onClose} title="Quiz options">
      <View style={styles.group}>
        <Row
          label="Practice round"
          sub="Pick topics and build your own round"
          onPress={go(onStartPractice)}
        />
        {hasPausedSession && (
          <Row
            label="Discard current quiz"
            sub="Throw away the paused round's progress"
            onPress={go(onDiscardPaused)}
          />
        )}
      </View>
      {isAdmin && (
        <>
          <Text style={styles.groupLabel}>Admin</Text>
          <View style={styles.group}>
            <Row
              label="Review queue"
              sub="Approve AI-generated questions"
              onPress={go(onOpenReviewQueue)}
            />
            <Row
              label="Bulk generate"
              sub="Create questions from menu & SOPs"
              onPress={go(onOpenBulkGenerate)}
            />
            <Row
              label="Guest tags"
              sub="Confirm dietary & allergy facts for guest questions"
              onPress={go(onOpenGuestTags)}
            />
            <Row
              label="Adaptive difficulty"
              sub="Difficulty-tuning settings"
              onPress={go(onOpenAdaptiveDifficulty)}
            />
          </View>
        </>
      )}
    </Sheet>
  );
}

export function AchievementsSheet({
  visible,
  onClose,
  allAchievements,
  unlockedAt,
}: {
  visible: boolean;
  onClose: () => void;
  allAchievements: AchievementDefinition[] | undefined;
  unlockedAt: Map<string, string>;
}) {
  const all = [...(allAchievements ?? [])].sort((a, b) => {
    const ua = unlockedAt.has(a.id) ? 0 : 1;
    const ub = unlockedAt.has(b.id) ? 0 : 1;
    return ua - ub || a.sortOrder - b.sortOrder;
  });
  return (
    <Sheet visible={visible} onClose={onClose} title="Achievements">
      <ScrollView style={{ maxHeight: 480 }} contentContainerStyle={styles.achGrid}>
        {all.map((a) => {
          const at = unlockedAt.get(a.id);
          return (
            <View key={a.id} style={styles.achTile}>
              <HexBadge icon={a.icon} locked={!at} size={52} />
              <Text style={styles.achName} numberOfLines={2}>
                {a.name}
              </Text>
              <Text style={styles.achDesc} numberOfLines={3}>
                {at ? `Unlocked ${new Date(at).toLocaleDateString()}` : a.description}
              </Text>
            </View>
          );
        })}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(32,38,31,0.45)' },
  backdropBottom: { justifyContent: 'flex-end' },
  backdropCentered: { justifyContent: 'center', alignItems: 'center', padding: 24 },
  sheet: { backgroundColor: C.bg, paddingHorizontal: 16, paddingTop: 14 },
  sheetBottom: { borderTopLeftRadius: 20, borderTopRightRadius: 20 },
  sheetCentered: { width: '100%', maxWidth: 460, borderRadius: 16, paddingBottom: 16 },
  sheetHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  sheetTitle: { fontFamily: FONT.extraBold, fontSize: 19, color: C.text, letterSpacing: -0.4 },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeText: { fontSize: 16, color: C.textMuted, fontFamily: FONT.bold },

  groupLabel: { ...LABEL, color: C.textMuted, marginTop: 16, marginBottom: 8, marginLeft: 4 },
  group: {
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 14,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 13,
    minHeight: 56,
  },
  rowLabel: { fontFamily: FONT.bold, fontSize: 15, color: C.text },
  rowSub: { fontFamily: FONT.regular, fontSize: 12, color: C.textMuted, marginTop: 2 },
  chevron: { fontSize: 18, color: C.chevron, fontFamily: FONT.regular },

  achGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingBottom: 8 },
  achTile: {
    width: '31%',
    flexGrow: 1,
    alignItems: 'center',
    gap: 6,
    padding: 10,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
  },
  achName: { fontFamily: FONT.bold, fontSize: 12, color: C.text, textAlign: 'center' },
  achDesc: { fontFamily: FONT.regular, fontSize: 11, color: C.textMuted, textAlign: 'center' },
});

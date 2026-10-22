import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, Modal, StyleSheet, ActivityIndicator } from 'react-native';
import { Touchable } from '../../components/ui/Touchable';
import { ProgressBar } from '../../components/ui/ProgressBar';
import { useResponseProgress, useUpdateIrtThreshold } from '../../services/irtService';
import { showAppAlert } from '../../components/ui/AppAlert';
import { C, FONT } from '../../constants/theme';

interface AdaptiveDifficultySettingsModalProps {
  visible: boolean;
  onClose: () => void;
}

export function AdaptiveDifficultySettingsModal({ visible, onClose }: AdaptiveDifficultySettingsModalProps) {
  const { data: progress, isLoading } = useResponseProgress();
  const updateMutation = useUpdateIrtThreshold();
  const [thresholdDraft, setThresholdDraft] = useState('');

  useEffect(() => {
    if (visible && progress) setThresholdDraft(String(progress.threshold));
  }, [visible, progress]);

  const handleSave = () => {
    const parsed = parseInt(thresholdDraft, 10);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      showAppAlert('Invalid threshold', 'Enter a positive number.');
      return;
    }
    updateMutation.mutate(parsed, { onError: (e) => showAppAlert('Error', (e as Error).message) });
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <Text style={styles.title}>Adaptive Difficulty</Text>
          <Text style={styles.subtitle}>
            Quiz responses accumulate toward a threshold. Adaptive difficulty (IRT-based question
            selection) isn&apos;t built yet — this just tracks progress toward having enough data to build it.
          </Text>

          {isLoading || !progress ? (
            <ActivityIndicator color={C.primary} style={{ marginVertical: 20 }} />
          ) : (
            <>
              <ProgressBar current={progress.count} total={progress.threshold} />
              <Text style={styles.countText}>
                {progress.count.toLocaleString()} / {progress.threshold.toLocaleString()} responses collected
              </Text>
            </>
          )}

          <Text style={styles.label}>Threshold</Text>
          <TextInput
            style={styles.input}
            value={thresholdDraft}
            onChangeText={setThresholdDraft}
            keyboardType="number-pad"
            placeholder="25000"
            placeholderTextColor={C.textMuted}
          />

          <View style={styles.btnRow}>
            <Touchable
              feedback="tint"
              style={[styles.primaryBtn, updateMutation.isPending && styles.btnDisabled]}
              onPress={handleSave}
              disabled={updateMutation.isPending}
            >
              {updateMutation.isPending
                ? <ActivityIndicator color="#fff" size="small" />
                : <Text style={styles.primaryBtnText}>Save</Text>}
            </Touchable>
            <Touchable feedback="tint" style={styles.ghostBtn} onPress={onClose}>
              <Text style={styles.ghostBtnText}>Close</Text>
            </Touchable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center', justifyContent: 'center', padding: 24,
  },
  card: {
    backgroundColor: C.surface, borderRadius: 20, padding: 24,
    width: '100%', maxWidth: 420, borderWidth: 1, borderColor: C.border,
  },
  title: { fontSize: 18, fontFamily: FONT.semiBold, color: C.text, marginBottom: 6 },
  subtitle: { fontSize: 12.5, fontFamily: FONT.regular, color: C.textSub, lineHeight: 18, marginBottom: 16 },
  countText: { fontSize: 12, fontFamily: FONT.medium, color: C.textMuted, marginTop: -8, marginBottom: 16 },

  label: { fontSize: 11, letterSpacing: 1, textTransform: 'uppercase', color: C.textMuted, fontFamily: FONT.semiBold, marginBottom: 6 },
  input: {
    backgroundColor: C.surfaceHigh, borderWidth: 1, borderColor: C.border,
    borderRadius: 12, paddingHorizontal: 14, paddingVertical: 11,
    color: C.text, fontFamily: FONT.regular, fontSize: 14,
  },

  btnRow: { flexDirection: 'row', gap: 10, marginTop: 18 },
  primaryBtn: { flex: 1, paddingVertical: 13, borderRadius: 12, backgroundColor: C.primary, alignItems: 'center' },
  primaryBtnText: { color: '#fff', fontSize: 15, fontFamily: FONT.semiBold },
  ghostBtn: { flex: 1, paddingVertical: 13, borderRadius: 12, borderWidth: 1, borderColor: C.border, alignItems: 'center' },
  ghostBtnText: { color: C.textSub, fontSize: 15, fontFamily: FONT.medium },
  btnDisabled: { opacity: 0.45 },
});

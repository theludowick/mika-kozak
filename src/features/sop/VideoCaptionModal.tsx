import React, { useState, useEffect } from 'react';
import { View, Text, TextInput, Modal, StyleSheet } from 'react-native';
import { Touchable } from '../../components/ui/Touchable';
import { C, FONT } from '../../constants/theme';

interface VideoCaptionModalProps {
  visible: boolean;
  caption: string;
  onSave: (caption: string) => void;
  onClose: () => void;
}

/**
 * Manual description entry for a SOP video block — unlike images, there's no
 * AI-generated caption here (Claude doesn't process video directly), so this
 * is a plain text field written straight to the block's own `caption` prop
 * via the existing save path. Same purpose as ImageCaptionModal: this is what
 * the chat assistant reads in place of the actual video.
 */
export function VideoCaptionModal({ visible, caption, onSave, onClose }: VideoCaptionModalProps) {
  const [text, setText] = useState(caption);

  useEffect(() => {
    if (visible) setText(caption);
  }, [visible, caption]);

  const handleSave = () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    onSave(trimmed);
    onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <Text style={styles.title}>Video Description</Text>
          <Text style={styles.body}>
            Describe what happens in this video — this is what the chat assistant reads in place of
            the actual video, since it cannot watch it directly.
          </Text>

          <TextInput
            style={styles.input}
            value={text}
            onChangeText={setText}
            placeholder="e.g. Demonstrates how to reset the POS terminal after a failed transaction: hold the power button for 5 seconds, wait for the Square logo, then log back in."
            placeholderTextColor={C.textMuted}
            multiline
            numberOfLines={6}
            textAlignVertical="top"
          />

          <View style={styles.btnRow}>
            <Touchable
              feedback="tint"
              style={[styles.primaryBtn, !text.trim() && styles.btnDisabled]}
              onPress={handleSave}
              disabled={!text.trim()}
            >
              <Text style={styles.primaryBtnText}>Save</Text>
            </Touchable>
            <Touchable feedback="tint" style={styles.ghostBtn} onPress={onClose}>
              <Text style={styles.ghostBtnText}>Cancel</Text>
            </Touchable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    backgroundColor: C.surface,
    borderRadius: 20,
    padding: 24,
    width: '100%',
    maxWidth: 420,
    borderWidth: 1,
    borderColor: C.border,
  },

  title: { fontSize: 18, fontFamily: FONT.semiBold, color: C.text, marginBottom: 6 },
  body: {
    fontSize: 13,
    color: C.textSub,
    fontFamily: FONT.regular,
    lineHeight: 19,
    marginBottom: 14,
  },

  input: {
    backgroundColor: C.surfaceHigh,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: C.text,
    fontFamily: FONT.regular,
    fontSize: 14,
    minHeight: 130,
    lineHeight: 21,
    marginBottom: 14,
  },

  btnRow: { flexDirection: 'row', gap: 10 },
  primaryBtn: {
    flex: 1,
    paddingVertical: 13,
    borderRadius: 12,
    backgroundColor: C.primary,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#fff', fontSize: 15, fontFamily: FONT.semiBold },
  ghostBtn: {
    flex: 1,
    paddingVertical: 13,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
  },
  ghostBtnText: { color: C.textSub, fontSize: 15, fontFamily: FONT.medium },
  btnDisabled: { opacity: 0.45 },
});

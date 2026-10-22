import React, { useState, useEffect } from 'react';
import { View, Text, TextInput, Modal, StyleSheet, ActivityIndicator, Image } from 'react-native';
import { Touchable } from '../../components/ui/Touchable';
import { fetchImageCaption, updateImageCaption, regenerateImageCaption } from '../../services/captionService';
import { C, FONT } from '../../constants/theme';

interface ImageCaptionModalProps {
  visible: boolean;
  imageUrl: string;
  onClose: () => void;
}

/**
 * Admin view/edit of a SOP image's cached AI description — the same text
 * the chat feature reads in place of the actual image. Editing here
 * overrides the AI-generated caption directly in `image_captions`.
 */
export function ImageCaptionModal({ visible, imageUrl, onClose }: ImageCaptionModalProps) {
  const [loading, setLoading]         = useState(true);
  const [caption, setCaption]         = useState('');
  const [saving, setSaving]           = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [error, setError]             = useState<string | null>(null);

  useEffect(() => {
    if (!visible || !imageUrl) return;
    setLoading(true);
    setError(null);
    fetchImageCaption(imageUrl)
      .then((c) => setCaption(c ?? ''))
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  }, [visible, imageUrl]);

  const handleSave = async () => {
    const trimmed = caption.trim();
    if (!trimmed) return;
    setSaving(true);
    setError(null);
    try {
      await updateImageCaption(imageUrl, trimmed);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleRegenerate = async () => {
    setRegenerating(true);
    setError(null);
    try {
      const fresh = await regenerateImageCaption(imageUrl);
      setCaption(fresh);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRegenerating(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <Text style={styles.title}>Image Description</Text>
          <Text style={styles.body}>
            This is what the chat assistant reads in place of the actual image. Edit it if the AI-written description missed something important.
          </Text>

          {!!imageUrl && <Image source={{ uri: imageUrl }} style={styles.thumb} resizeMode="cover" />}

          {loading ? (
            <View style={styles.loadingRow}>
              <ActivityIndicator color={C.primary} />
            </View>
          ) : (
            <TextInput
              style={styles.input}
              value={caption}
              onChangeText={setCaption}
              placeholder="No description yet — it will be generated automatically, or you can write one now."
              placeholderTextColor={C.textMuted}
              multiline
              numberOfLines={6}
              textAlignVertical="top"
              editable={!regenerating}
            />
          )}

          <Touchable
            feedback="tint"
            style={[styles.regenBtn, (regenerating || loading) && styles.btnDisabled]}
            onPress={() => void handleRegenerate()}
            disabled={regenerating || loading}
          >
            {regenerating
              ? <ActivityIndicator color={C.primary} size="small" />
              : <Text style={styles.regenBtnText}>↻ Re-cache this image</Text>}
          </Touchable>

          {error && <Text style={styles.error}>{error}</Text>}

          <View style={styles.btnRow}>
            <Touchable
              feedback="tint"
              style={[styles.primaryBtn, (!caption.trim() || saving || loading || regenerating) && styles.btnDisabled]}
              onPress={() => void handleSave()}
              disabled={!caption.trim() || saving || loading || regenerating}
            >
              {saving ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.primaryBtnText}>Save</Text>}
            </Touchable>
            <Touchable feedback="tint" style={styles.ghostBtn} onPress={onClose} disabled={saving}>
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
    flex: 1, backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center', justifyContent: 'center', padding: 24,
  },
  card: {
    backgroundColor: C.surface, borderRadius: 20, padding: 24,
    width: '100%', maxWidth: 420, borderWidth: 1, borderColor: C.border,
  },

  title: { fontSize: 18, fontFamily: FONT.semiBold, color: C.text, marginBottom: 6 },
  body:  { fontSize: 13, color: C.textSub, fontFamily: FONT.regular, lineHeight: 19, marginBottom: 14 },

  thumb: {
    width: '100%', height: 140, borderRadius: 12, marginBottom: 14,
    backgroundColor: C.surfaceHigh,
  },

  loadingRow: { paddingVertical: 24, alignItems: 'center' },

  input: {
    backgroundColor: C.surfaceHigh, borderWidth: 1, borderColor: C.border,
    borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12,
    color: C.text, fontFamily: FONT.regular, fontSize: 14,
    minHeight: 130, lineHeight: 21, marginBottom: 8,
  },

  regenBtn: {
    alignSelf: 'flex-start', paddingHorizontal: 12, paddingVertical: 8,
    borderRadius: 10, backgroundColor: C.surfaceHigh, marginBottom: 10,
  },
  regenBtnText: { fontSize: 13, color: C.primary, fontFamily: FONT.medium },

  error: { fontSize: 12, color: C.error, fontFamily: FONT.regular, marginBottom: 8 },

  btnRow:       { flexDirection: 'row', gap: 10, marginTop: 8 },
  primaryBtn:   { flex: 1, paddingVertical: 13, borderRadius: 12, backgroundColor: C.primary, alignItems: 'center' },
  primaryBtnText:{ color: '#fff', fontSize: 15, fontFamily: FONT.semiBold },
  ghostBtn:     { flex: 1, paddingVertical: 13, borderRadius: 12, borderWidth: 1, borderColor: C.border, alignItems: 'center' },
  ghostBtnText: { color: C.textSub, fontSize: 15, fontFamily: FONT.medium },
  btnDisabled:  { opacity: 0.45 },
});

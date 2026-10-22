import React from 'react';
import { Modal, View, Image, Text, StyleSheet } from 'react-native';
import { Touchable } from './Touchable';

interface ImageLightboxProps {
  visible: boolean;
  imageUrl: string | null;
  onClose: () => void;
}

/** Full-screen tap-to-dismiss viewer for a single image. */
export function ImageLightbox({ visible, imageUrl, onClose }: ImageLightboxProps) {
  if (!imageUrl) return null;
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Touchable feedback={false} style={styles.overlay} onPress={onClose}>
        <Image source={{ uri: imageUrl }} style={styles.image} resizeMode="contain" />
        <Touchable
          feedback="tint"
          style={styles.closeBtn}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close"
        >
          <Text style={styles.closeBtnText}>✕</Text>
        </Touchable>
      </Touchable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.92)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  image: { width: '100%', height: '85%' },
  closeBtn: {
    position: 'absolute',
    top: 48,
    right: 20,
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.15)',
  },
  closeBtnText: { color: '#fff', fontSize: 18 },
});

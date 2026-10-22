import React from 'react';
import { View, Text, Modal, StyleSheet } from 'react-native';
import { Touchable } from '../../../components/ui/Touchable';
import { BulkGenerateScreen } from './BulkGenerateScreen';
import { C, FONT } from '../../../constants/theme';

interface QuizBulkGenerateModalProps {
  visible: boolean;
  onClose: () => void;
}

export function QuizBulkGenerateModal({ visible, onClose }: QuizBulkGenerateModalProps) {
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={styles.root}>
        <View style={styles.header}>
          <Text style={styles.title}>Bulk Generate Quizzes</Text>
          <Touchable feedback="tint" onPress={onClose} style={styles.closeBtn}>
            <Text style={styles.closeBtnText}>✕</Text>
          </Touchable>
        </View>
        <BulkGenerateScreen />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    padding: 16, borderBottomWidth: 1, borderBottomColor: C.border,
  },
  title:        { fontSize: 18, fontFamily: FONT.semiBold, color: C.text },
  closeBtn:     { width: 32, height: 32, borderRadius: 16, backgroundColor: C.surfaceHigh, alignItems: 'center', justifyContent: 'center' },
  closeBtnText: { fontSize: 14, color: C.textSub, fontFamily: FONT.semiBold },
});

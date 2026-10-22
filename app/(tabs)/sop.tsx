import React from 'react';
import { View, StyleSheet } from 'react-native';
import { SopListScreen } from '../../src/features/sop/SopListScreen';
import { C } from '../../src/constants/theme';

export default function SopTab() {
  return (
    <View style={styles.root}>
      <SopListScreen />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
});

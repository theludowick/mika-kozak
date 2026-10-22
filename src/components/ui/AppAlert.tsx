import React, { useEffect, useState } from 'react';
import { Modal, View, Text, StyleSheet } from 'react-native';
import { Touchable } from './Touchable';
import { C, FONT } from '../../constants/theme';

export interface AppAlertButton {
  text: string;
  style?: 'default' | 'cancel' | 'destructive';
  onPress?: () => void;
}

interface AppAlertState {
  title: string;
  message?: string;
  buttons: AppAlertButton[];
}

let current: AppAlertState | null = null;
let listeners: ((s: AppAlertState | null) => void)[] = [];

function emit() {
  listeners.forEach((l) => l(current));
}

/**
 * Always-visible, cross-platform replacement for RN's Alert.alert and the
 * web window.confirm/window.alert pair. RN Web's Alert.alert is a no-op
 * (see node_modules/react-native-web/dist/exports/Alert) — every plain
 * Alert.alert call silently did nothing on web — and window.confirm/alert
 * block the whole page (including automation/CDP) until dismissed. This
 * renders as a normal in-app modal on every platform, and is callable from
 * anywhere (mutation callbacks, plain async functions), not just component
 * bodies, so it's a drop-in swap at existing Alert.alert call sites.
 */
export function showAppAlert(title: string, message?: string, buttons?: AppAlertButton[]): void {
  current = { title, message, buttons: buttons && buttons.length > 0 ? buttons : [{ text: 'OK' }] };
  emit();
}

function dismiss() {
  current = null;
  emit();
}

/** Mount once at the app root — see app/_layout.tsx. */
export function AppAlertHost() {
  const [state, setState] = useState<AppAlertState | null>(current);

  useEffect(() => {
    listeners.push(setState);
    return () => {
      listeners = listeners.filter((l) => l !== setState);
    };
  }, []);

  if (!state) return null;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={dismiss}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <Text style={styles.title}>{state.title}</Text>
          {state.message ? <Text style={styles.body}>{state.message}</Text> : null}
          {state.buttons.map((b, i) => (
            <Touchable
              key={i}
              feedback="tint"
              style={[
                styles.btn,
                b.style === 'destructive' && styles.btnDestructive,
                b.style === 'cancel' && styles.btnCancel,
              ]}
              onPress={() => { dismiss(); b.onPress?.(); }}
            >
              <Text style={[styles.btnText, b.style === 'cancel' && styles.btnTextCancel]}>
                {b.text}
              </Text>
            </Touchable>
          ))}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center', justifyContent: 'center', padding: 32,
  },
  card: {
    backgroundColor: C.surface, borderRadius: 20, padding: 24,
    width: '100%', maxWidth: 340, borderWidth: 1, borderColor: C.border, gap: 10,
  },
  title: { fontSize: 18, fontFamily: FONT.semiBold, color: C.text, marginBottom: 2 },
  body:  { fontSize: 14, color: C.textSub, fontFamily: FONT.regular, lineHeight: 20, marginBottom: 6 },
  btn:            { paddingVertical: 13, borderRadius: 12, backgroundColor: C.primary, alignItems: 'center' },
  btnDestructive: { backgroundColor: C.error },
  btnCancel:      { backgroundColor: 'transparent', borderWidth: 1, borderColor: C.border },
  btnText:        { color: '#fff', fontSize: 15, fontFamily: FONT.semiBold },
  btnTextCancel:  { color: C.textSub, fontFamily: FONT.medium },
});

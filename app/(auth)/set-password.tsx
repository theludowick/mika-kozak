import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, KeyboardAvoidingView, ScrollView, Platform } from 'react-native';
import { useRouter } from 'expo-router';
import * as Linking from 'expo-linking';
import { supabase } from '../../src/lib/supabase';
import { useAuth } from '../../src/features/auth/AuthContext';
import { parseAuthRedirect } from '../../src/utils/authRedirect';
import { Input } from '../../src/components/ui/Input';
import { Button } from '../../src/components/ui/Button';
import { LoadingState } from '../../src/components/ui/LoadingState';
import { C, FONT } from '../../src/constants/theme';

const MIN_PASSWORD_LENGTH = 8;

// Landing screen for invite emails (invite-member edge function): the link
// carries a session in the URL fragment; the person picks their password and
// goes straight into the app.
export default function SetPasswordScreen() {
  const router = useRouter();
  const { session } = useAuth();
  const url = Linking.useURL();
  const [linkError, setLinkError] = useState('');
  const [establishing, setEstablishing] = useState(true);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    // On web the fragment never reaches the server; read it straight from the address bar.
    const current =
      Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.href : url;
    const redirect = parseAuthRedirect(current);
    if (redirect.kind === 'error') {
      setLinkError(redirect.message);
      setEstablishing(false);
      return;
    }
    if (redirect.kind === 'none') {
      setEstablishing(false);
      return;
    }
    // Don't leave tokens in the address bar or browser history.
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.history.replaceState(null, '', window.location.pathname);
    }
    supabase.auth
      .setSession({ access_token: redirect.accessToken, refresh_token: redirect.refreshToken })
      .then(({ error: sessionError }) => {
        if (sessionError) setLinkError(sessionError.message);
      })
      .finally(() => setEstablishing(false));
  }, [url]);

  const handleSave = async () => {
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (password !== confirm) {
      setError('The passwords don’t match.');
      return;
    }
    setError('');
    setSaving(true);
    const { error: updateError } = await supabase.auth.updateUser({ password });
    setSaving(false);
    if (updateError) {
      setError(updateError.message);
      return;
    }
    router.replace('/(tabs)/home');
  };

  if (establishing) return <LoadingState message="Opening your invite…" />;

  const invalid = !!linkError || !session;

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={styles.logoRow}>
          <View style={styles.logo}>
            <Text style={styles.logoText}>M</Text>
          </View>
          <View>
            <Text style={styles.appName}>Mika</Text>
            <Text style={styles.appSub}>Staff Learning Hub</Text>
          </View>
        </View>

        {invalid ? (
          <>
            <Text style={styles.heading}>Link expired</Text>
            <Text style={styles.sub}>
              {linkError || 'This invite link is invalid or has already been used.'} Ask your
              manager to send a new invite, or sign in if you’ve already set a password.
            </Text>
            <Button label="Go to sign in" onPress={() => router.replace('/(auth)/login')} />
          </>
        ) : (
          <>
            <Text style={styles.heading}>Welcome!</Text>
            <Text style={styles.sub}>Choose a password for {session.user.email}.</Text>

            <Input
              label="New password"
              value={password}
              onChangeText={setPassword}
              placeholder="••••••••"
              secureTextEntry
              textContentType="newPassword"
              autoComplete="new-password"
            />
            <Input
              label="Confirm password"
              value={confirm}
              onChangeText={setConfirm}
              placeholder="••••••••"
              secureTextEntry
              textContentType="newPassword"
              autoComplete="new-password"
              returnKeyType="go"
              onSubmitEditing={() => void handleSave()}
            />

            {error ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}

            <Button
              label="Set password"
              onPress={() => void handleSave()}
              loading={saving}
              style={styles.btn}
            />
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  scroll: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 28,
    maxWidth: 420,
    width: '100%',
    alignSelf: 'center',
  },
  logoRow: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 40 },
  logo: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: C.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoText: { color: C.bg, fontSize: 24, fontFamily: FONT.bold },
  appName: { color: C.text, fontSize: 18, fontFamily: FONT.bold },
  appSub: { color: C.textSub, fontSize: 12, fontFamily: FONT.regular, marginTop: 1 },
  heading: { color: C.text, fontSize: 28, fontFamily: FONT.extraBold, marginBottom: 6 },
  sub: {
    color: C.textSub,
    fontSize: 15,
    fontFamily: FONT.regular,
    marginBottom: 32,
    lineHeight: 21,
  },
  errorBox: {
    backgroundColor: C.errorMuted,
    borderWidth: 1,
    borderColor: C.error,
    borderRadius: 10,
    padding: 12,
    marginBottom: 16,
  },
  errorText: { color: C.error, fontSize: 13, fontFamily: FONT.regular },
  btn: { marginTop: 8 },
});

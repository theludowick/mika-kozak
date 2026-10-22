import React from 'react';
import { View, ActivityIndicator } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { QueryClientProvider } from '@tanstack/react-query';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useFonts } from '@expo-google-fonts/inter';
import { Archivo_400Regular, Archivo_500Medium, Archivo_600SemiBold, Archivo_700Bold, Archivo_800ExtraBold } from '@expo-google-fonts/archivo';
import { queryClient } from '../src/lib/queryClient';
import { AuthProvider } from '../src/features/auth/AuthContext';
import { LocationProvider } from '../src/contexts/LocationContext';
import { StyleSheet } from 'react-native';
import { C, FONT } from '../src/constants/theme';
import { AppAlertHost } from '../src/components/ui/AppAlert';

export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    [FONT.regular]:   Archivo_400Regular,
    [FONT.medium]:    Archivo_500Medium,
    [FONT.semiBold]:  Archivo_600SemiBold,
    [FONT.bold]:      Archivo_700Bold,
    [FONT.extraBold]: Archivo_800ExtraBold,
  });

  if (!fontsLoaded) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={C.primary} />
      </View>
    );
  }

  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <LocationProvider>
            <StatusBar style="dark" />
            <Stack
              screenOptions={{
                headerStyle: { backgroundColor: C.bg },
                headerTintColor: C.text,
                headerTitleStyle: { fontFamily: FONT.bold, fontSize: 15 },
                headerShadowVisible: false,
                contentStyle: { backgroundColor: C.bg },
              }}
            >
              <Stack.Screen name="index" options={{ headerShown: false }} />
              <Stack.Screen name="(auth)" options={{ headerShown: false }} />
              <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
              <Stack.Screen
                name="menu/[itemId]"
                options={{ title: 'Menu Item', headerBackTitle: 'Menu' }}
              />
              <Stack.Screen
                name="quiz/results"
                options={{ title: 'Results', headerBackTitle: 'Quiz' }}
              />
              <Stack.Screen
                name="sop/edit/[versionId]"
                options={{ headerBackTitle: 'Versions' }}
              />
            </Stack>
            <AppAlertHost />
            </LocationProvider>
          </AuthProvider>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root:    { flex: 1 },
  loading: { flex: 1, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center' },
});

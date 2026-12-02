import { Redirect, Stack } from 'expo-router';
import { useAuth } from '../../src/features/auth/AuthContext';
import { LoadingState } from '../../src/components/ui/LoadingState';
import { C, FONT } from '../../src/constants/theme';

// Manager dashboard pages (opened from Home's Team view). Managers and admins
// only — the manager function enforces this too, per location.
export default function ManageLayout() {
  const { session, isLoading, can } = useAuth();
  if (isLoading) return <LoadingState message="Loading…" />;
  if (!session) return <Redirect href="/(auth)/login" />;
  if (!can('view_team')) return <Redirect href="/(tabs)/home" />;
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: C.bg },
        headerTintColor: C.text,
        headerTitleStyle: { fontFamily: FONT.extraBold, fontSize: 20 },
        headerShadowVisible: false,
        headerBackTitle: 'Back',
        contentStyle: { backgroundColor: C.bg },
      }}
    >
      <Stack.Screen name="team" options={{ title: 'Team' }} />
      <Stack.Screen name="person/[userId]" options={{ title: 'Person' }} />
      <Stack.Screen name="knowledge" options={{ title: 'Knowledge' }} />
      <Stack.Screen name="issues" options={{ title: 'Issues' }} />
      <Stack.Screen name="training" options={{ title: 'Assigned training' }} />
      <Stack.Screen name="assign" options={{ title: 'Assign training' }} />
      <Stack.Screen name="skills" options={{ title: 'Practical skills' }} />
    </Stack>
  );
}

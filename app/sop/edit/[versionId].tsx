import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useLocalSearchParams, Stack, Redirect } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../../src/features/auth/AuthContext';
import { useLocation } from '../../../src/contexts/LocationContext';
import { useSopVersion, fetchSopById } from '../../../src/services/sopService';
import { SopViewerScreen } from '../../../src/features/sop/SopViewerScreen';
import { LoadingState } from '../../../src/components/ui/LoadingState';
import { C, FONT } from '../../../src/constants/theme';

export default function SopEditPage() {
  const { versionId } = useLocalSearchParams<{ versionId: string }>();
  const { session, isAdmin } = useAuth();
  const { location } = useLocation();

  const { data: version, isLoading: vLoading } = useSopVersion(versionId ?? null);

  const { data: sop, isLoading: sLoading } = useQuery({
    queryKey: ['sop', 'meta', version?.sopId],
    queryFn: () => fetchSopById(version!.sopId),
    enabled: !!version?.sopId,
    staleTime: 1000 * 60 * 15,
  });

  if (!session) return <Redirect href="/(auth)/login" />;
  if (!isAdmin) return <Redirect href="/sop" />;

  if (vLoading || (version && sLoading)) return <LoadingState message="Loading…" />;

  if (!version || !sop) {
    return (
      <View style={styles.root}>
        <Stack.Screen options={{ title: 'Editor' }} />
        <Text style={styles.notFound}>Version not found.</Text>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <Stack.Screen options={{ title: '' }} />
      <SopViewerScreen
        sopId={sop.id}
        sopTitle={sop.title}
        location={location}
        versionId={versionId}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  notFound: {
    color: C.textSub, textAlign: 'center', marginTop: 60,
    fontSize: 16, fontFamily: FONT.regular, fontStyle: 'italic',
  },
});

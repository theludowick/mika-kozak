import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useLocalSearchParams, Stack, Redirect } from 'expo-router';
import { useAuth } from '../../src/features/auth/AuthContext';
import { useLocation } from '../../src/contexts/LocationContext';
import { fetchSopById } from '../../src/services/sopService';
import { SopViewerScreen } from '../../src/features/sop/SopViewerScreen';
import { SopVersionsScreen } from '../../src/features/sop/SopVersionsScreen';
import { LoadingState } from '../../src/components/ui/LoadingState';
import { C, FONT } from '../../src/constants/theme';
import { useQuery } from '@tanstack/react-query';

export default function SopDetailPage() {
  const { sopId } = useLocalSearchParams<{ sopId: string }>();
  const { session, isAdmin } = useAuth();
  const { location, position } = useLocation();

  const { data: sop, isLoading, isError } = useQuery({
    queryKey: ['sop', 'meta', sopId],
    queryFn: () => fetchSopById(sopId),
    enabled: !!sopId,
    staleTime: 1000 * 60 * 15,
  });

  if (!session) return <Redirect href="/(auth)/login" />;
  if (isLoading) return <LoadingState message="Loading…" />;
  if (isError || !sop) {
    return (
      <View style={styles.root}>
        <Stack.Screen options={{ title: 'SOP' }} />
        <Text style={styles.notFound}>SOP not found.</Text>
      </View>
    );
  }

  // Admin: show versions overview page
  if (isAdmin) {
    return (
      <View style={styles.root}>
        <Stack.Screen options={{ title: sop.title, headerBackTitle: 'SOPs' }} />
        <SopVersionsScreen sopId={sopId} sopTitle={sop.title} sopCategoryId={sop.categoryId} />
      </View>
    );
  }

  // Staff: show their version directly (SopViewerScreen resolves version by location+position)
  return (
    <View style={styles.root}>
      <Stack.Screen options={{ title: '', headerBackTitle: 'SOPs' }} />
      <SopViewerScreen
        sopId={sopId}
        sopTitle={sop.title}
        location={location}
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

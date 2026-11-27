import React, { useEffect, useRef, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import { C } from '../../src/constants/theme';
import { useAuth } from '../../src/features/auth/AuthContext';
import { useLocation } from '../../src/contexts/LocationContext';
import { showAppAlert } from '../../src/components/ui/AppAlert';
import {
  TrainHomeScreen,
  MissionCompleteScreen,
} from '../../src/features/training/TrainHomeScreen';
import { TrainSessionScreen } from '../../src/features/training/TrainSessionScreen';
import {
  completeSession,
  startSession,
  useTrainHome,
  type Area,
  type SessionSummary,
  type TrainSession,
} from '../../src/services/trainingService';

// The Train tab (route kept as /quiz so existing links still land here):
// home → a session (the training function plans and grades it) → Mission complete.

type Screen =
  | { name: 'home' }
  | { name: 'session'; session: TrainSession & { sessionId: string } }
  | { name: 'summary'; summary: SessionSummary };

export default function TrainTab() {
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  const { company, fullName } = useAuth();
  const { location, position } = useLocation();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const home = useTrainHome(location, position);
  const [screen, setScreen] = useState<Screen>({ name: 'home' });
  const [starting, setStarting] = useState<'today' | Area | null>(null);

  const refreshHome = () => void queryClient.invalidateQueries({ queryKey: ['training', 'home'] });

  const begin = async (kind: 'today' | Area) => {
    if (!company || !location) return;
    setStarting(kind);
    try {
      const session = await startSession({
        companyId: company.id,
        location,
        position,
        mode: kind === 'today' ? 'today' : 'practice',
        ...(kind === 'today' ? {} : { area: kind }),
      });
      if (!session.sessionId || session.items.length === 0) {
        showAppAlert(
          'All caught up',
          kind === 'today'
            ? 'Nothing is due right now. Try free practice, or come back later.'
            : 'There’s nothing to practise in this area yet.',
        );
        return;
      }
      setScreen({ name: 'session', session: { ...session, sessionId: session.sessionId } });
    } catch (e) {
      showAppAlert('Could not start training', (e as Error).message);
    } finally {
      setStarting(null);
    }
  };

  const finish = async (sessionId: string) => {
    if (!company) return;
    try {
      const { summary } = await completeSession(company.id, sessionId);
      setScreen({ name: 'summary', summary });
    } catch (e) {
      showAppAlert('Could not finish the session', (e as Error).message);
      setScreen({ name: 'home' });
    } finally {
      refreshHome();
    }
  };

  // Home's training card links here with ?mode=qotd: start once on arrival.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (mode !== 'qotd' || autoStarted.current || !company || !location) return;
    autoStarted.current = true;
    void begin('today');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, company, location]);

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      {screen.name === 'session' && company ? (
        <TrainSessionScreen
          companyId={company.id}
          session={screen.session}
          onExit={() => {
            // Pausing keeps the session open; Continue on home resumes it.
            setScreen({ name: 'home' });
            refreshHome();
          }}
          onFinished={() => void finish(screen.session.sessionId)}
        />
      ) : screen.name === 'summary' ? (
        <MissionCompleteScreen
          summary={screen.summary}
          onDone={() => setScreen({ name: 'home' })}
        />
      ) : (
        <TrainHomeScreen
          firstName={fullName?.trim().split(' ')[0] || null}
          home={home.data}
          loading={home.isLoading}
          error={home.error ? (home.error as Error).message : null}
          starting={starting}
          onStartToday={() => void begin('today')}
          onPractice={(area) => void begin(area)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
});

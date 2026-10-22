import React, { useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Tabs, Redirect } from 'expo-router';
import { useAuth } from '../../src/features/auth/AuthContext';
import { LoadingState } from '../../src/components/ui/LoadingState';
import { LocationHeaderButton } from '../../src/contexts/LocationContext';
import { ProfileScreen } from '../../src/features/profile/ProfileScreen';
import { useUnresolvedIssueCount } from '../../src/services/reportedIssuesService';
import { Touchable } from '../../src/components/ui/Touchable';
import { TabIcon } from '../../src/components/ui/TabIcon';
import { SideTabBar, useHasSidebar } from '../../src/components/ui/SideTabBar';
import { ProfileSheetProvider } from '../../src/contexts/ProfileSheetContext';
import { C, FONT } from '../../src/constants/theme';

function ProfileButton({ onPress, initials, hasUnresolved }: { onPress: () => void; initials: string; hasUnresolved: boolean }) {
  return (
    <Touchable style={styles.profileBtn} onPress={onPress} accessibilityRole="button" accessibilityLabel="Profile">
      <Text style={styles.profileBtnText}>{initials}</Text>
      {hasUnresolved && <View style={styles.redDot} />}
    </Touchable>
  );
}

export default function TabsLayout() {
  const { session, isLoading, fullName, user, isAdmin } = useAuth();
  const [showProfile, setShowProfile] = useState(false);
  const { data: unresolvedCount = 0 } = useUnresolvedIssueCount({ enabled: isAdmin });
  // Wide web gets a left sidebar; phones/narrow windows keep bottom tabs.
  const useSidebar = useHasSidebar();

  if (isLoading) return <LoadingState message="Loading…" />;
  if (!session) return <Redirect href="/(auth)/login" />;

  const initials = fullName
    ? fullName.trim().split(' ').map((w: string) => w[0]).slice(0, 2).join('').toUpperCase()
    : (user?.email?.[0] ?? '?').toUpperCase();
  const firstName = fullName?.trim().split(' ')[0] || null;

  return (
    <ProfileSheetProvider
      value={{ openProfile: () => setShowProfile(true), initials, hasUnresolved: isAdmin && unresolvedCount > 0 }}
    >
      <Tabs
        tabBar={useSidebar ? (props) => <SideTabBar {...props} /> : undefined}
        screenOptions={{
          tabBarPosition: useSidebar ? 'left' : 'bottom',
          tabBarStyle: {
            backgroundColor: C.surface,
            borderTopColor: C.borderBright,
            borderTopWidth: 1,
            height: 60,
            paddingBottom: 8,
          },
          tabBarActiveTintColor: C.primary,
          tabBarInactiveTintColor: C.textMuted,
          tabBarLabelStyle: { fontFamily: FONT.bold, fontSize: 10 },
          headerStyle: { backgroundColor: C.bg },
          headerTintColor: C.text,
          headerTitleAlign: 'left',
          headerTitleStyle: { fontFamily: FONT.extraBold, fontSize: 22, letterSpacing: -0.3 },
          headerShadowVisible: false,
          sceneStyle: { backgroundColor: C.bg },
          headerRight: () => (
            <View style={styles.headerRight}>
              <LocationHeaderButton />
              <ProfileButton initials={initials} onPress={() => setShowProfile(true)} hasUnresolved={isAdmin && unresolvedCount > 0} />
            </View>
          ),
        }}
      >
        <Tabs.Screen
          name="home"
          options={{
            title: firstName ? `Hi ${firstName}` : 'Home',
            tabBarLabel: 'Home',
            tabBarIcon: ({ color, size }) => <TabIcon name="home" color={color as string} size={size} />,
          }}
        />
        <Tabs.Screen
          name="learning-menu"
          options={{
            title: 'Menu',
            tabBarLabel: 'Menu',
            tabBarIcon: ({ color, size }) => <TabIcon name="menu" color={color as string} size={size} />,
          }}
        />
        <Tabs.Screen
          name="sop"
          options={{
            title: 'SOPs',
            tabBarLabel: 'SOP',
            tabBarIcon: ({ color, size }) => <TabIcon name="sop" color={color as string} size={size} />,
          }}
        />
        <Tabs.Screen
          name="quiz"
          options={{
            title: 'Quiz',
            tabBarLabel: 'Quiz',
            // The hub banner carries location + profile itself.
            headerShown: false,
            tabBarIcon: ({ color, size }) => <TabIcon name="quiz" color={color as string} size={size} />,
          }}
        />
      </Tabs>

      <ProfileScreen visible={showProfile} onClose={() => setShowProfile(false)} />
    </ProfileSheetProvider>
  );
}

const styles = StyleSheet.create({
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginRight: 12,
  },
  profileBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: C.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  profileBtnText: {
    fontSize: 12,
    fontFamily: FONT.extraBold,
    color: C.bg,
  },
  redDot: {
    position: 'absolute',
    top: -2,
    right: -2,
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: C.error,
    borderWidth: 1.5,
    borderColor: C.surface,
  },
});

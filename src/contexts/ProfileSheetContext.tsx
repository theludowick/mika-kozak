import React, { createContext, useContext } from 'react';

// Lets screens that hide the standard tab header (e.g. the Quiz hub, whose
// banner carries its own location + avatar) still open the Profile sheet that
// app/(tabs)/_layout.tsx owns.
interface ProfileSheetValue {
  openProfile: () => void;
  initials: string;
  hasUnresolved: boolean;
}

const ProfileSheetContext = createContext<ProfileSheetValue>({
  openProfile: () => {},
  initials: '?',
  hasUnresolved: false,
});

export function ProfileSheetProvider({
  value,
  children,
}: {
  value: ProfileSheetValue;
  children: React.ReactNode;
}) {
  return <ProfileSheetContext.Provider value={value}>{children}</ProfileSheetContext.Provider>;
}

export function useProfileSheet(): ProfileSheetValue {
  return useContext(ProfileSheetContext);
}

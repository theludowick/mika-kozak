import React, {
  createContext, useContext, useEffect, useState, useCallback, useMemo, useRef,
} from 'react';
import {
  Modal, View, Text, StyleSheet, Animated, ScrollView,
} from 'react-native';
import { Touchable } from '../components/ui/Touchable';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import type { LocationCode } from '../types/menu';
import type { UserLocationAssignment, DbPosition } from '../types/profile';
import { useAuth } from '../features/auth/AuthContext';
import { useCompanyLocations } from '../features/company/useCompanyLocations';
import { QUERY_KEYS } from '../constants/queryKeys';
import { C, FONT } from '../constants/theme';

const STORAGE_KEY = 'active_lp_v3';

// position === 'all' means "all positions at this location" (admins only)
interface SavedLP {
  location: LocationCode;
  position: string;
}

interface LocationContextValue {
  location: LocationCode;
  position: string;
  isAll: boolean; // derived: position === 'all'
  userAssignments: UserLocationAssignment[];
  allPositions: DbPosition[];
  setLocationPosition: (location: LocationCode, position: string) => void;
}

const LocationContext = createContext<LocationContextValue | null>(null);

// ── Internal queries (run inside LocationProvider) ────────────────────────────

function useAssignmentsQuery(userId: string | undefined) {
  return useQuery({
    queryKey: QUERY_KEYS.userAssignments(userId ?? ''),
    queryFn: async (): Promise<UserLocationAssignment[]> => {
      const { data, error } = await supabase
        .from('user_location_assignments')
        .select('user_id, location, position')
        .eq('user_id', userId!);
      if (error) throw new Error(error.message);
      return (data ?? []).map((r) => ({
        userId: r.user_id as string,
        location: r.location as LocationCode,
        position: r.position as string,
      }));
    },
    enabled: !!userId,
    staleTime: 1000 * 60 * 30,
  });
}

function usePositionsQuery(enabled: boolean) {
  return useQuery({
    queryKey: QUERY_KEYS.positions,
    queryFn: async (): Promise<DbPosition[]> => {
      const { data, error } = await supabase
        .from('location_positions')
        .select('location, code, name, sort_order')
        .order('sort_order');
      if (error) throw new Error(error.message);
      return (data ?? []).map((r) => ({
        location: r.location as LocationCode,
        code: r.code as string,
        name: r.name as string,
        sortOrder: r.sort_order as number,
      }));
    },
    enabled,
    staleTime: 1000 * 60 * 30,
  });
}

// ── Provider ──────────────────────────────────────────────────────────────────

export function LocationProvider({ children }: { children: React.ReactNode }) {
  const { session, isAdmin, user } = useAuth();
  const { codes: locationCodes, isLoading: locationsLoading } = useCompanyLocations();
  const { data: assignments = [], isLoading: assignmentsLoading } = useAssignmentsQuery(user?.id);
  const { data: allPositions = [] } = usePositionsQuery(!!session);

  const [savedLP, setSavedLP] = useState<SavedLP | null>(null);
  const [storageLoaded, setStorageLoaded] = useState(false);
  const fadeAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY)
      .then((stored) => {
        if (stored) {
          try {
            const parsed = JSON.parse(stored) as Partial<SavedLP>;
            if (parsed.location && parsed.position) {
              setSavedLP({ location: parsed.location, position: parsed.position });
            }
          } catch {}
        }
      })
      .finally(() => setStorageLoaded(true));
  }, []);

  // fadeAnim backs the "No positions assigned" screen below, which only ever
  // renders for signed-in, non-admin staff with zero assignments — the guard
  // must match that exact condition or the animation never starts and the
  // screen stays fully transparent.
  useEffect(() => {
    if (storageLoaded && session && !isAdmin && !assignmentsLoading && assignments.length === 0) {
      Animated.timing(fadeAnim, { toValue: 1, duration: 300, useNativeDriver: true }).start();
    }
  }, [storageLoaded, session, isAdmin, assignmentsLoading, assignments.length, fadeAnim]);

  const persistLP = useCallback((lp: SavedLP) => {
    setSavedLP(lp);
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(lp)).catch(() => {});
  }, []);

  const setLocationPosition = useCallback((location: LocationCode, position: string) => {
    persistLP({ location, position });
  }, [persistLP]);

  // Position name lookup; prefers the entry at the given location
  const getPositionName = useCallback((code: string, loc?: LocationCode): string => {
    const atLoc = loc ? allPositions.find((p) => p.location === loc && p.code === code) : undefined;
    return (atLoc ?? allPositions.find((p) => p.code === code))?.name ?? code;
  }, [allPositions]);

  // Not ready: wait for storage
  if (!storageLoaded) return null;

  // Still loading assignments after login
  if (session && (assignmentsLoading || locationsLoading)) return null;

  // Not signed in: render children (auth will redirect)
  if (!session) {
    return (
      <LocationContext.Provider value={{
        location: '', position: '', isAll: false,
        userAssignments: [], allPositions,
        setLocationPosition,
      }}>
        {children}
      </LocationContext.Provider>
    );
  }

  // ── Admin ────────────────────────────────────────────────────────────────────
  if (isAdmin) {
    // Default: the company's first location, all positions. A saved pick from
    // another company (super-admin switched) falls back the same way.
    const lp: SavedLP = savedLP && locationCodes.includes(savedLP.location)
      ? savedLP
      : { location: locationCodes[0] ?? '', position: 'all' };
    return (
      <LocationContext.Provider value={{
        location: lp.location,
        position: lp.position,
        isAll: lp.position === 'all',
        userAssignments: assignments,
        allPositions,
        setLocationPosition,
      }}>
        {children}
      </LocationContext.Provider>
    );
  }

  // ── Staff ────────────────────────────────────────────────────────────────────

  if (assignments.length === 0) {
    return (
      <Animated.View style={[styles.noAssignWrap, { opacity: fadeAnim }]}>
        <View style={styles.noAssignCard}>
          <Text style={styles.noAssignIcon}>⚠</Text>
          <Text style={styles.noAssignTitle}>No positions assigned</Text>
          <Text style={styles.noAssignSub}>Contact your administrator to get access to this app.</Text>
        </View>
      </Animated.View>
    );
  }

  // Determine the resolved selection
  let resolvedLP: { location: LocationCode; position: string } | null = null;

  if (savedLP && savedLP.position !== 'all') {
    const valid = assignments.some(
      (a) => a.location === savedLP.location && a.position === savedLP.position,
    );
    if (valid) resolvedLP = { location: savedLP.location, position: savedLP.position };
  }

  if (!resolvedLP && assignments.length === 1) {
    resolvedLP = { location: assignments[0]!.location, position: assignments[0]!.position };
  }

  // Persist resolved selection if not already saved
  if (resolvedLP && (!savedLP || savedLP.location !== resolvedLP.location || savedLP.position !== resolvedLP.position)) {
    // Safe to call during render because setSavedLP won't cause an infinite loop
    // (resolvedLP will stay the same on next render)
    setTimeout(() => persistLP({ location: resolvedLP!.location, position: resolvedLP!.position }), 0);
  }

  if (!resolvedLP) {
    // Multiple assignments, nothing valid saved: show two-level first-run picker
    return (
      <LocationPickerFirstRun
        assignments={assignments}
        getPositionName={getPositionName}
        onSelect={(loc, pos) => persistLP({ location: loc, position: pos })}
      />
    );
  }

  return (
    <LocationContext.Provider value={{
      location: resolvedLP.location,
      position: resolvedLP.position,
      isAll: false,
      userAssignments: assignments,
      allPositions,
      setLocationPosition,
    }}>
      {children}
    </LocationContext.Provider>
  );
}

export function useLocation(): LocationContextValue {
  const ctx = useContext(LocationContext);
  if (!ctx) throw new Error('useLocation must be used inside <LocationProvider>');
  return ctx;
}

// ── First-run two-level picker (staff with multiple assignments) ──────────────

function LocationPickerFirstRun({
  assignments,
  getPositionName,
  onSelect,
}: {
  assignments: UserLocationAssignment[];
  getPositionName: (code: string, loc?: LocationCode) => string;
  onSelect: (location: LocationCode, position: string) => void;
}) {
  const { company } = useAuth();
  const { nameOf } = useCompanyLocations();
  const [level, setLevel] = useState<'location' | 'position'>('location');
  const [selectedLoc, setSelectedLoc] = useState<LocationCode | null>(null);
  const fadeAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(fadeAnim, { toValue: 1, duration: 300, useNativeDriver: true }).start();
  }, [fadeAnim]);

  const locationMap = useMemo(() => {
    const map = new Map<LocationCode, string[]>();
    for (const a of assignments) {
      const arr = map.get(a.location) ?? [];
      arr.push(a.position);
      map.set(a.location, arr);
    }
    return map;
  }, [assignments]);

  const locations = useMemo(() => [...locationMap.keys()], [locationMap]);

  const handleLocationPress = (loc: LocationCode) => {
    const positions = locationMap.get(loc) ?? [];
    if (positions.length === 1) {
      onSelect(loc, positions[0]!);
    } else {
      setSelectedLoc(loc);
      setLevel('position');
    }
  };

  const positionsAtLoc = selectedLoc ? (locationMap.get(selectedLoc) ?? []) : [];

  return (
    <Animated.View style={[styles.firstRunWrap, { opacity: fadeAnim }]}>
      <View style={styles.firstRunCard}>
        {level === 'location' ? (
          <>
            <Text style={styles.firstRunTitle}>Welcome to {company?.name ?? 'Mika'}</Text>
            <Text style={styles.firstRunSub}>Choose your location</Text>
            <View style={styles.firstRunOptions}>
              {locations.map((loc) => {
                const positions = locationMap.get(loc) ?? [];
                return (
                  <Touchable
                    key={loc}
                    style={styles.firstRunOption}
                    onPress={() => handleLocationPress(loc)}
                    accessibilityRole="button"
                  >
                    <Text style={styles.firstRunName}>{nameOf(loc)}</Text>
                    {positions.length > 1 && <Text style={styles.firstRunChevron}>›</Text>}
                  </Touchable>
                );
              })}
            </View>
          </>
        ) : (
          <>
            <Touchable onPress={() => { setLevel('location'); setSelectedLoc(null); }} style={styles.backBtn}>
              <Text style={styles.backBtnText}>‹ Back</Text>
            </Touchable>
            <Text style={styles.firstRunTitle}>{nameOf(selectedLoc!)}</Text>
            <Text style={styles.firstRunSub}>Choose your position</Text>
            <View style={styles.firstRunOptions}>
              {positionsAtLoc.map((pos) => (
                <Touchable
                  key={pos}
                  style={styles.firstRunOption}
                  onPress={() => onSelect(selectedLoc!, pos)}
                  accessibilityRole="button"
                >
                  <Text style={styles.firstRunName}>{getPositionName(pos, selectedLoc!)}</Text>
                </Touchable>
              ))}
            </View>
          </>
        )}
      </View>
    </Animated.View>
  );
}

// ── Header button + two-level picker modal ────────────────────────────────────

export function LocationHeaderButton({ variant = 'default' }: { variant?: 'default' | 'onDark' } = {}) {
  const onDark = variant === 'onDark';
  const { location, position, userAssignments, allPositions, setLocationPosition } = useLocation();
  const { isAdmin } = useAuth();
  const { codes: companyLocationCodes, nameOf } = useCompanyLocations();
  const [open, setOpen] = useState(false);
  const [level, setLevel] = useState<'location' | 'position'>('location');
  const [pendingLoc, setPendingLoc] = useState<LocationCode | null>(null);

  const getPositionName = useCallback((code: string, loc?: LocationCode): string => {
    if (code === 'all') return 'All Positions';
    const atLoc = loc ? allPositions.find((p) => p.location === loc && p.code === code) : undefined;
    return (atLoc ?? allPositions.find((p) => p.code === code))?.name ?? code;
  }, [allPositions]);

  // Group user assignments by location
  const locationMap = useMemo(() => {
    const map = new Map<LocationCode, string[]>();
    for (const a of userAssignments) {
      const arr = map.get(a.location) ?? [];
      arr.push(a.position);
      map.set(a.location, arr);
    }
    return map;
  }, [userAssignments]);


  // For admin: 'All Positions' first, then this location's own positions
  // For staff: positions at a location come from their assignments
  const getPositionsAtLoc = useCallback((loc: LocationCode): string[] => {
    if (isAdmin) {
      return [
        'all',
        ...allPositions.filter((p) => p.location === loc).map((p) => p.code),
      ];
    }
    return locationMap.get(loc) ?? [];
  }, [isAdmin, locationMap, allPositions]);

  const locationsToShow: LocationCode[] = isAdmin ? companyLocationCodes : [...locationMap.keys()];

  const handleOpenModal = () => {
    setLevel('location');
    setPendingLoc(null);
    setOpen(true);
  };

  const handleLocationPress = (loc: LocationCode) => {
    const positions = getPositionsAtLoc(loc);
    if (positions.length === 1) {
      setLocationPosition(loc, positions[0]!);
      setOpen(false);
    } else {
      setPendingLoc(loc);
      setLevel('position');
    }
  };

  const handlePositionPress = (pos: string) => {
    if (!pendingLoc) return;
    setLocationPosition(pendingLoc, pos);
    setOpen(false);
  };

  const buttonLabel = position
    ? `${nameOf(location)} · ${getPositionName(position, location)}`
    : nameOf(location);

  const positionsAtPending = pendingLoc ? getPositionsAtLoc(pendingLoc) : [];

  return (
    <>
      <Touchable
        style={[styles.headerBtn, onDark && styles.headerBtnOnDark]}
        onPress={handleOpenModal}
        accessibilityRole="button"
        accessibilityLabel={`Current: ${buttonLabel}. Tap to change.`}
      >
        <Text style={[styles.headerBtnName, onDark && styles.headerBtnTextOnDark]} numberOfLines={1}>{buttonLabel}</Text>
        <Text style={[styles.headerBtnChevron, onDark && styles.headerBtnTextOnDark]}>▾</Text>
      </Touchable>

      <Modal
        visible={open}
        transparent
        animationType="fade"
        onRequestClose={() => setOpen(false)}
      >
        <Touchable feedback={false} style={styles.modalBackdrop} onPress={() => setOpen(false)}>
          <Touchable feedback={false} style={styles.modalCard}>

            {level === 'location' ? (
              <>
                <Text style={styles.modalTitle}>Location</Text>
                <ScrollView style={{ maxHeight: 400 }} bounces={false}>
                  {locationsToShow.map((loc) => {
                    const positions = getPositionsAtLoc(loc);
                    const isActive = loc === location;
                    const hasSingle = positions.length === 1;
                    return (
                      <Touchable
                        key={loc}
                        feedback="outline"
                        style={[styles.modalOption, isActive && hasSingle && styles.modalOptionActive]}
                        onPress={() => handleLocationPress(loc)}
                        accessibilityRole="button"
                      >
                        <Text style={[
                          styles.modalOptionName,
                          isActive && hasSingle && styles.modalOptionNameActive,
                        ]}>
                          {nameOf(loc)}
                        </Text>
                        {hasSingle && isActive && <Text style={styles.modalCheck}>✓</Text>}
                        {!hasSingle && <Text style={styles.modalChevron}>›</Text>}
                      </Touchable>
                    );
                  })}
                </ScrollView>
              </>
            ) : (
              <>
                <Touchable
                  feedback="tint"
                  onPress={() => { setLevel('location'); setPendingLoc(null); }}
                  style={styles.modalBackLink}
                >
                  <Text style={styles.modalBackLinkText}>‹ Back</Text>
                </Touchable>
                <Text style={styles.modalTitle}>{pendingLoc ? nameOf(pendingLoc) : ''}</Text>
                <ScrollView style={{ maxHeight: 360 }} bounces={false}>
                  {positionsAtPending.map((pos) => {
                    const isActive = pos === position && pendingLoc === location;
                    return (
                      <Touchable
                        key={pos}
                        feedback="outline"
                        style={[styles.modalOption, isActive && styles.modalOptionActive]}
                        onPress={() => handlePositionPress(pos)}
                        accessibilityRole="button"
                      >
                        <Text style={[styles.modalOptionName, isActive && styles.modalOptionNameActive]}>
                          {getPositionName(pos, pendingLoc ?? undefined)}
                        </Text>
                        {isActive && <Text style={styles.modalCheck}>✓</Text>}
                      </Touchable>
                    );
                  })}
                </ScrollView>
              </>
            )}

          </Touchable>
        </Touchable>
      </Modal>
    </>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  noAssignWrap: {
    flex: 1, backgroundColor: C.bg,
    alignItems: 'center', justifyContent: 'center', padding: 24,
  },
  noAssignCard: {
    backgroundColor: C.surface, borderRadius: 20,
    borderWidth: 1, borderColor: C.border,
    padding: 28, width: '100%', maxWidth: 400,
    alignItems: 'center',
  },
  noAssignIcon:  { fontSize: 40, marginBottom: 16 },
  noAssignTitle: { fontSize: 18, fontFamily: FONT.bold, color: C.text, marginBottom: 8, textAlign: 'center' },
  noAssignSub:   { fontSize: 14, fontFamily: FONT.regular, color: C.textSub, textAlign: 'center', lineHeight: 20 },

  firstRunWrap: {
    flex: 1, backgroundColor: C.bg,
    alignItems: 'center', justifyContent: 'center', padding: 24,
  },
  firstRunCard: {
    backgroundColor: C.surface, borderRadius: 20,
    borderWidth: 1, borderColor: C.border,
    padding: 28, width: '100%', maxWidth: 400,
  },
  firstRunTitle: {
    fontSize: 20, fontFamily: FONT.extraBold, color: C.text,
    marginBottom: 8, textAlign: 'center',
  },
  firstRunSub: {
    fontSize: 14, fontFamily: FONT.regular, color: C.textSub,
    textAlign: 'center', marginBottom: 28,
  },
  firstRunOptions: { gap: 10 },
  firstRunOption: {
    backgroundColor: C.bg, borderWidth: 1, borderColor: C.border,
    borderRadius: 14, padding: 16,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
  },
  firstRunName:    { fontSize: 15, fontFamily: FONT.semiBold, color: C.text },
  firstRunChevron: { fontSize: 18, color: C.textMuted },
  backBtn:     { marginBottom: 16 },
  backBtnText: { fontSize: 15, color: C.primary, fontFamily: FONT.medium },

  modalBackdrop: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center', alignItems: 'center', padding: 24,
  },
  modalCard: {
    backgroundColor: C.surface, borderRadius: 20,
    borderWidth: 1, borderColor: C.border,
    padding: 20, width: '100%', maxWidth: 360,
  },
  modalBackLink:     { marginBottom: 4 },
  modalBackLinkText: { fontSize: 14, color: C.primary, fontFamily: FONT.medium },
  modalTitle: {
    fontSize: 13, letterSpacing: 2, textTransform: 'uppercase',
    fontFamily: FONT.semiBold, color: C.textMuted,
    marginBottom: 14, textAlign: 'center',
  },
  modalOption: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingVertical: 13, paddingHorizontal: 14,
    borderRadius: 12, marginBottom: 4,
  },
  modalOptionActive: {
    backgroundColor: C.primaryMuted,
    borderWidth: 1, borderColor: C.borderBright,
  },
  modalOptionName:       { fontSize: 15, fontFamily: FONT.semiBold, color: C.text },
  modalOptionNameActive: { color: C.primary },
  modalCheck:   { fontSize: 14, color: C.primary, fontFamily: FONT.bold },
  modalChevron: { fontSize: 18, color: C.textMuted },

  headerBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    paddingHorizontal: 12, paddingVertical: 6,
    borderRadius: 20, borderWidth: 1,
    borderColor: C.borderBright, backgroundColor: C.primaryMuted,
    marginRight: 0, maxWidth: 260,
  },
  headerBtnName:    { fontSize: 13, fontFamily: FONT.semiBold, color: C.primary, flexShrink: 1 },
  headerBtnChevron: { fontSize: 13, color: C.primary, marginLeft: 1, lineHeight: 15 },
  // Translucent pill for dark banners (Quiz hub).
  headerBtnOnDark: { borderColor: 'transparent', backgroundColor: 'rgba(247,245,238,0.12)', paddingVertical: 7 },
  headerBtnTextOnDark: { color: C.bg, fontFamily: FONT.bold },
});

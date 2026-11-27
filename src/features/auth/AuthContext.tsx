import React, { createContext, useContext, useEffect, useState, useCallback, useMemo } from 'react';
import type { Session, User, AuthError } from '@supabase/supabase-js';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQueryClient } from '@tanstack/react-query';
import { supabase, setActiveCompanyHeader } from '../../lib/supabase';
import type {
  Company,
  CompanyMembership,
  CompanyRole,
  EffectiveRole,
  Permission,
} from '../../types/company';

const ACTIVE_COMPANY_KEY = 'active_company_v1';

interface AuthState {
  session: Session | null;
  user: User | null;
  isLoading: boolean;
}

interface Access {
  memberships: CompanyMembership[];
  isSuperAdmin: boolean;
  /** Every company a super-admin can switch into; equals memberships' companies otherwise. */
  companies: Company[];
}

interface AuthContextValue extends AuthState {
  /** Company admin (or super-admin) in the active company — gates all admin UI. */
  isAdmin: boolean;
  /** Manager, company admin or super-admin in the active company. */
  isManager: boolean;
  isSuperAdmin: boolean;
  role: EffectiveRole | null;
  company: Company | null;
  companies: Company[];
  can: (permission: Permission) => boolean;
  setActiveCompany: (companyId: string) => void;
  fullName: string | null;
  signIn: (email: string, password: string) => Promise<AuthError | null>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  refreshAccess: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const NO_ACCESS: Access = { memberships: [], isSuperAdmin: false, companies: [] };

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<AuthState>({
    session: null,
    user: null,
    isLoading: true,
  });
  const [profile, setProfile] = useState<{ full_name: string | null } | null>(null);
  // null = not loaded yet for the current user; screens wait on it so a
  // company admin is never briefly treated as staff.
  const [access, setAccess] = useState<Access | null>(null);
  const [activeCompanyId, setActiveCompanyId] = useState<string | null>(null);

  const fetchProfile = useCallback(async (userId: string) => {
    const { data } = await supabase.from('profiles').select('full_name').eq('id', userId).single();
    setProfile(data as { full_name: string | null } | null);
  }, []);

  const fetchAccess = useCallback(async (userId: string) => {
    const [membershipsRes, platformRes, storedCompany] = await Promise.all([
      supabase
        .from('company_members')
        .select('role, company:companies(id, name, slug, timezone)')
        .eq('user_id', userId),
      supabase.from('platform_admins').select('user_id').eq('user_id', userId).maybeSingle(),
      AsyncStorage.getItem(ACTIVE_COMPANY_KEY).catch(() => null),
    ]);

    const memberships: CompanyMembership[] = (membershipsRes.data ?? [])
      .filter((r) => r.company)
      .map((r) => ({
        role: r.role as CompanyRole,
        company: r.company as unknown as Company,
      }));
    const isSuperAdmin = !!platformRes.data;

    // RLS lets super-admins read every company; everyone else sees their own.
    let companies = memberships.map((m) => m.company);
    if (isSuperAdmin) {
      const { data } = await supabase
        .from('companies')
        .select('id, name, slug, timezone')
        .order('name');
      companies = (data ?? []) as Company[];
    }

    const active = companies.some((c) => c.id === storedCompany)
      ? storedCompany
      : (companies[0]?.id ?? null);
    // Header before state: screens start querying as soon as access lands.
    setActiveCompanyHeader(active);
    setActiveCompanyId(active);
    setAccess({ memberships, isSuperAdmin, companies });
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      const user = data.session?.user ?? null;
      setState({ session: data.session, user, isLoading: false });
      if (user) {
        void fetchProfile(user.id);
        void fetchAccess(user.id);
      } else {
        setAccess(NO_ACCESS);
      }
    });

    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      const user = session?.user ?? null;
      setState({ session, user, isLoading: false });
      if (user) {
        void fetchProfile(user.id);
        // Token refreshes fire this too; roles only need reloading on sign-in.
        if (event === 'SIGNED_IN') void fetchAccess(user.id);
      } else {
        setProfile(null);
        setActiveCompanyHeader(null);
        setAccess(NO_ACCESS);
      }
    });

    return () => listener.subscription.unsubscribe();
  }, [fetchProfile, fetchAccess]);

  const signIn = useCallback(async (email: string, password: string): Promise<AuthError | null> => {
    setAccess(null);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) setAccess(NO_ACCESS);
    return error;
  }, []);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
  }, []);

  const refreshProfile = useCallback(async () => {
    if (state.user) await fetchProfile(state.user.id);
  }, [state.user, fetchProfile]);

  const refreshAccess = useCallback(async () => {
    if (state.user) await fetchAccess(state.user.id);
  }, [state.user, fetchAccess]);

  const setActiveCompany = useCallback(
    (companyId: string) => {
      setActiveCompanyHeader(companyId);
      setActiveCompanyId(companyId);
      AsyncStorage.setItem(ACTIVE_COMPANY_KEY, companyId).catch(() => {});
      // Every cached menu/SOP/quiz query belongs to the previous company.
      queryClient.clear();
    },
    [queryClient],
  );

  const value = useMemo((): AuthContextValue => {
    const a = access ?? NO_ACCESS;
    const company = a.companies.find((c) => c.id === activeCompanyId) ?? null;
    const membershipRole =
      a.memberships.find((m) => m.company.id === activeCompanyId)?.role ?? null;
    const role: EffectiveRole | null = a.isSuperAdmin ? 'super_admin' : membershipRole;
    const isAdmin = role === 'super_admin' || role === 'company_admin';
    const isManager = isAdmin || role === 'manager';

    const can = (permission: Permission): boolean => {
      switch (permission) {
        case 'manage_companies':
          return a.isSuperAdmin;
        case 'manage_content':
        case 'manage_people':
          return isAdmin;
        case 'view_team':
          return isManager;
      }
    };

    return {
      ...state,
      // Signed in but roles not loaded yet still counts as loading.
      isLoading: state.isLoading || (!!state.session && access === null),
      isAdmin,
      isManager,
      isSuperAdmin: a.isSuperAdmin,
      role,
      company,
      companies: a.companies,
      can,
      setActiveCompany,
      fullName: profile?.full_name ?? null,
      signIn,
      signOut,
      refreshProfile,
      refreshAccess,
    };
  }, [
    state,
    access,
    activeCompanyId,
    profile,
    setActiveCompany,
    signIn,
    signOut,
    refreshProfile,
    refreshAccess,
  ]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

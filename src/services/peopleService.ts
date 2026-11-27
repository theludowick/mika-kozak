import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Platform } from 'react-native';
import * as Linking from 'expo-linking';
import { supabase } from '../lib/supabase';
import { QUERY_KEYS } from '../constants/queryKeys';
import { useAuth } from '../features/auth/AuthContext';
import type { CompanyRole } from '../types/company';
import type { LocationCode } from '../types/menu';

export interface MemberAssignment {
  location: LocationCode;
  /** 'all' = every position at the location. */
  position: string;
}

export interface CompanyMember {
  userId: string;
  fullName: string | null;
  email: string;
  role: CompanyRole;
  /** Invited but never signed in yet. */
  pending: boolean;
  assignments: MemberAssignment[];
  managedLocations: LocationCode[];
}

export interface MemberInput {
  email: string;
  fullName: string;
  role: CompanyRole;
  assignments: MemberAssignment[];
  managedLocations: LocationCode[];
}

/** Where the invite email's link lands: the app's set-password screen. */
function inviteRedirectUrl(): string {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    return `${window.location.origin}/set-password`;
  }
  return Linking.createURL('/set-password');
}

// Company admins only — company_member_directory (036) returns no rows to anyone else.
export function useCompanyMembers() {
  const { company } = useAuth();
  return useQuery({
    queryKey: QUERY_KEYS.companyMembers(company?.id ?? ''),
    queryFn: async (): Promise<CompanyMember[]> => {
      const { data, error } = await supabase.rpc('company_member_directory', {
        p_company: company!.id,
      });
      if (error) throw new Error(error.message);
      return (
        (data ?? []) as {
          user_id: string;
          full_name: string | null;
          email: string;
          role: CompanyRole;
          invited_at: string | null;
          last_sign_in_at: string | null;
          assignments: MemberAssignment[];
          managed_locations: LocationCode[];
        }[]
      ).map((r) => ({
        userId: r.user_id,
        fullName: r.full_name,
        email: r.email,
        role: r.role,
        pending: !!r.invited_at && !r.last_sign_in_at,
        assignments: r.assignments,
        managedLocations: r.managed_locations,
      }));
    },
    enabled: !!company,
  });
}

/**
 * Invites a new person or updates an existing member — the edge function
 * only emails people who don't have an account yet.
 */
export function useSaveMember() {
  const { company } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: MemberInput): Promise<{ invited: boolean }> => {
      const { data, error } = await supabase.functions.invoke<{ userId: string; invited: boolean }>(
        'invite-member',
        { body: { ...input, companyId: company!.id, redirectTo: inviteRedirectUrl() } },
      );
      if (error) {
        // FunctionsHttpError carries the function's JSON body; surface its message.
        const detail = await (error as { context?: Response }).context?.json?.().catch(() => null);
        throw new Error((detail as { error?: string } | null)?.error ?? error.message);
      }
      return { invited: !!data?.invited };
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.companyMembers(company?.id ?? '') }),
  });
}

/** Removes someone from the active company. Their account and other companies stay. */
export function useRemoveMember() {
  const { company } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (member: CompanyMember) => {
      const companyId = company!.id;
      const { error: assignError } = await supabase
        .from('user_location_assignments')
        .delete()
        .eq('user_id', member.userId)
        .eq('company_id', companyId);
      if (assignError) throw new Error(assignError.message);
      const { error } = await supabase
        .from('company_members')
        .delete()
        .eq('user_id', member.userId)
        .eq('company_id', companyId);
      if (error) throw new Error(error.message);
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.companyMembers(company?.id ?? '') }),
  });
}

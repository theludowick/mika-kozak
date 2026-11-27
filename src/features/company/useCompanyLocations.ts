import { useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../auth/AuthContext';
import { QUERY_KEYS } from '../../constants/queryKeys';
import type { CompanyLocation } from '../../types/company';

// The active company's locations, in display order. Replaces the hardcoded
// Kozak list (GT/NW/VD/LG/NT) — codes are what content rows store in their
// `locations` arrays, names are for display.
export function useCompanyLocations() {
  const { company } = useAuth();

  const { data: locations = [], isLoading } = useQuery({
    queryKey: QUERY_KEYS.companyLocations(company?.id ?? ''),
    queryFn: async (): Promise<CompanyLocation[]> => {
      const { data, error } = await supabase
        .from('locations')
        .select('id, code, name, timezone, sort_order')
        .eq('company_id', company!.id)
        .eq('is_active', true)
        .order('sort_order');
      if (error) throw new Error(error.message);
      return (data ?? []).map((r) => ({
        id: r.id as string,
        code: r.code as string,
        name: r.name as string,
        timezone: (r.timezone as string | null) ?? company!.timezone,
        sortOrder: r.sort_order as number,
      }));
    },
    enabled: !!company,
    staleTime: 1000 * 60 * 30,
  });

  const codes = useMemo(() => locations.map((l) => l.code), [locations]);

  /** Display name for a location code; falls back to the code itself. */
  const nameOf = useCallback(
    (code: string) => locations.find((l) => l.code === code)?.name ?? code,
    [locations],
  );

  return { locations, codes, nameOf, isLoading };
}

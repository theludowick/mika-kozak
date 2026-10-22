import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { QUERY_KEYS } from '../constants/queryKeys';

export interface ResponseProgress {
  count: number;
  threshold: number;
}

async function fetchResponseProgress(): Promise<ResponseProgress> {
  const [{ count, error: countError }, { data: config, error: configError }] = await Promise.all([
    supabase.from('quiz_responses').select('id', { count: 'exact', head: true }),
    supabase.from('irt_config').select('response_threshold').eq('id', true).single(),
  ]);
  if (countError) throw new Error(countError.message);
  if (configError) throw new Error(configError.message);
  return { count: count ?? 0, threshold: (config as { response_threshold: number }).response_threshold };
}

export function useResponseProgress() {
  return useQuery({
    queryKey: QUERY_KEYS.irtProgress,
    queryFn: fetchResponseProgress,
    staleTime: 1000 * 60,
  });
}

export async function updateIrtThreshold(threshold: number): Promise<void> {
  const { error } = await supabase.from('irt_config').update({ response_threshold: threshold }).eq('id', true);
  if (error) throw new Error(error.message);
}

export function useUpdateIrtThreshold() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: updateIrtThreshold,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.irtProgress });
    },
  });
}

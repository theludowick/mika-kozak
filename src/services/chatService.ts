import { useMutation } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import type { LocationCode } from '../types/menu';
import { useAuth } from '../features/auth/AuthContext';

export interface ChatHistoryTurn {
  role: 'user' | 'assistant';
  text: string;
}

interface ChatRequest {
  question: string;
  location: LocationCode;
  position: string;
  /** Prior turns in this conversation, oldest first — lets the model resolve follow-ups like "what flavor". */
  history: ChatHistoryTurn[];
}

export interface ChatReference {
  type: 'sop' | 'menu';
  id: string;
  title: string;
}

export interface ChatImage {
  url: string;
  caption?: string;
}

interface ChatResponse {
  answer: string;
  references?: ChatReference[];
  images?: ChatImage[];
}

export function useChatMutation() {
  const { company } = useAuth();
  return useMutation({
    mutationFn: async ({ question, location, position, history }: ChatRequest): Promise<ChatResponse> => {
      const { data, error } = await supabase.functions.invoke<ChatResponse>('chat', {
        body: { question, location, position, history, companyId: company?.id },
      });
      if (error) throw new Error(error.message);
      if (!data) throw new Error('No response from chat');
      return data;
    },
  });
}

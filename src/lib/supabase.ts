import { createClient } from '@supabase/supabase-js';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ENV } from './env';

// The company the app is acting in, sent on every request as x-company-id.
// The database reads it (active_company_header(), 036) so a super-admin who
// switches company sees and writes only that company's rows. Set by
// AuthContext; null until access has loaded.
let activeCompanyId: string | null = null;

export function setActiveCompanyHeader(companyId: string | null): void {
  activeCompanyId = companyId;
}

const fetchWithCompany: typeof fetch = (input, init) => {
  if (!activeCompanyId) return fetch(input, init);
  const headers = new Headers(init?.headers);
  headers.set('x-company-id', activeCompanyId);
  return fetch(input, { ...init, headers });
};

export const supabase = createClient(ENV.SUPABASE_URL, ENV.SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    storage: AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
  global: { fetch: fetchWithCompany },
});

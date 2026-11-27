// Caller identity + company role for edge functions (034_company_layer.sql).
//
// Functions read with the secret key, which bypasses RLS — so the company
// scoping RLS gives the app has to be re-applied here: every content query
// must filter on the companyId this returns.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';

export type EffectiveRole = 'super_admin' | 'company_admin' | 'manager' | 'user';

export interface CallerAccess {
  userId: string;
  companyId: string;
  role: EffectiveRole;
  /** Company admin in companyId, or a super-admin. */
  isAdmin: boolean;
}

export class AccessError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/**
 * Verifies the request's JWT and resolves which company it acts in.
 *
 * requestedCompanyId is the app's active company. When absent, a caller in
 * exactly one company acts in that one; anyone else must say which. Throws
 * AccessError (401/403/400) — callers turn it into a JSON response.
 */
export async function resolveCaller(
  req: Request,
  admin: SupabaseClient,
  supabaseUrl: string,
  publishableKey: string,
  requestedCompanyId?: string | null,
): Promise<CallerAccess> {
  const authHeader = req.headers.get('Authorization');
  if (!authHeader) throw new AccessError('Missing Authorization header', 401);

  const callerClient = createClient(supabaseUrl, publishableKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: userError } = await callerClient.auth.getUser();
  if (userError || !userData.user) throw new AccessError('Invalid session', 401);
  const userId = userData.user.id;

  const [{ data: platform }, { data: memberships }] = await Promise.all([
    admin.from('platform_admins').select('user_id').eq('user_id', userId).maybeSingle(),
    admin.from('company_members').select('company_id, role').eq('user_id', userId),
  ]);
  const isSuperAdmin = !!platform;
  const rows = (memberships ?? []) as { company_id: string; role: EffectiveRole }[];

  let companyId = requestedCompanyId ?? null;
  if (!companyId) {
    if (rows.length === 1) companyId = rows[0]!.company_id;
    else throw new AccessError('companyId is required', 400);
  }

  const membership = rows.find((r) => r.company_id === companyId);
  if (!membership && !isSuperAdmin) throw new AccessError('Not a member of this company', 403);

  const role: EffectiveRole = isSuperAdmin ? 'super_admin' : membership!.role;
  return { userId, companyId, role, isAdmin: role === 'super_admin' || role === 'company_admin' };
}

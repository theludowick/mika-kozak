// Company admins add a person to their company: creates the account (or
// finds an existing one), sends Supabase's invite email so they set their own
// password, and writes membership role, location/position assignments and —
// for managers — the locations they run. Re-running for an existing member
// updates their role and assignments without re-sending an email.
//
// Needs the auth admin API (account creation, invite email), so it can't be
// a plain client write; everything else it does, company admins could also
// do directly under RLS (035).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { AccessError, resolveCaller } from '../_shared/access.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_PUBLISHABLE_KEY = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS')!).default;
const SUPABASE_SECRET_KEY = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')!).default;

const admin = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY);

const ROLES = ['company_admin', 'manager', 'user'] as const;
type CompanyRole = (typeof ROLES)[number];

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, x-company-id',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

interface RequestBody {
  companyId?: string;
  email?: string;
  fullName?: string;
  role?: CompanyRole;
  /** Location × position pairs; position 'all' = every position at that location. */
  assignments?: { location: string; position: string }[];
  /** Location codes a manager runs. Ignored for other roles. */
  managedLocations?: string[];
  /** Where the invite link lands — the app's set-password screen. */
  redirectTo?: string;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS_HEADERS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  let body: RequestBody;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Invalid JSON body' }, 400);
  }

  let companyId: string;
  try {
    const caller = await resolveCaller(
      req,
      admin,
      SUPABASE_URL,
      SUPABASE_PUBLISHABLE_KEY,
      body.companyId,
    );
    if (!caller.isAdmin) return json({ error: 'Admin only' }, 403);
    companyId = caller.companyId;
  } catch (e) {
    if (e instanceof AccessError) return json({ error: e.message }, e.status);
    throw e;
  }

  const email = body.email?.trim().toLowerCase();
  const fullName = body.fullName?.trim() || null;
  const role = body.role ?? 'user';
  const assignments = body.assignments ?? [];
  const managedLocations = role === 'manager' ? (body.managedLocations ?? []) : [];

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return json({ error: 'A valid email is required' }, 400);
  if (!ROLES.includes(role)) return json({ error: 'Invalid role' }, 400);
  // Staff and managers only see content through assignments — without one
  // the app shows them "No positions assigned".
  if (role !== 'company_admin' && assignments.length === 0) {
    return json({ error: 'Pick at least one location and position' }, 400);
  }

  // Every location/position must belong to this company.
  const { data: locationRows } = await admin
    .from('locations')
    .select('id, code')
    .eq('company_id', companyId);
  const locationIdByCode = new Map(
    (locationRows ?? []).map((l) => [l.code as string, l.id as string]),
  );
  const { data: positionRows } = await admin
    .from('location_positions')
    .select('location, code')
    .eq('company_id', companyId);
  const knownPositions = new Set((positionRows ?? []).map((p) => `${p.location}:${p.code}`));
  for (const a of assignments) {
    if (!locationIdByCode.has(a.location))
      return json({ error: `Unknown location ${a.location}` }, 400);
    if (a.position !== 'all' && !knownPositions.has(`${a.location}:${a.position}`)) {
      return json({ error: `Unknown position ${a.position} at ${a.location}` }, 400);
    }
  }
  for (const code of managedLocations) {
    if (!locationIdByCode.has(code)) return json({ error: `Unknown location ${code}` }, 400);
  }

  // Existing account (e.g. already in another company) → add them, no email.
  const { data: existingId, error: lookupError } = await admin.rpc('find_user_id_by_email', {
    p_email: email,
  });
  if (lookupError) return json({ error: lookupError.message }, 500);

  let userId = existingId as string | null;
  let invited = false;
  if (!userId) {
    const { data, error } = await admin.auth.admin.inviteUserByEmail(email, {
      data: { full_name: fullName },
      redirectTo: body.redirectTo,
    });
    if (error || !data.user) return json({ error: error?.message ?? 'Invite failed' }, 502);
    userId = data.user.id;
    invited = true;
  }

  // Profile first — memberships and assignments reference it.
  const { error: profileError } = await admin
    .from('profiles')
    .upsert({ id: userId, ...(fullName ? { full_name: fullName } : {}) }, { onConflict: 'id' });
  if (profileError) return json({ error: profileError.message }, 500);

  const { error: memberError } = await admin
    .from('company_members')
    .upsert({ company_id: companyId, user_id: userId, role }, { onConflict: 'company_id,user_id' });
  if (memberError) return json({ error: memberError.message }, 500);

  // Replace this company's assignments for the person (other companies' untouched).
  await admin
    .from('user_location_assignments')
    .delete()
    .eq('user_id', userId)
    .eq('company_id', companyId);
  if (assignments.length > 0) {
    const { error } = await admin
      .from('user_location_assignments')
      .insert(
        assignments.map((a) => ({
          user_id: userId,
          company_id: companyId,
          location: a.location,
          position: a.position,
        })),
      );
    if (error) return json({ error: error.message }, 500);
  }

  const companyLocationIds = [...locationIdByCode.values()];
  await admin
    .from('manager_locations')
    .delete()
    .eq('user_id', userId)
    .in('location_id', companyLocationIds);
  if (managedLocations.length > 0) {
    const { error } = await admin
      .from('manager_locations')
      .insert(
        managedLocations.map((code) => ({
          user_id: userId,
          location_id: locationIdByCode.get(code)!,
        })),
      );
    if (error) return json({ error: error.message }, 500);
  }

  return json({ userId, invited });
});

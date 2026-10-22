// Manages one image's entry in the `image_captions` cache, keyed by its
// public storage URL. Four actions, all via POST { imageUrl, action }:
//   - "generate" (default) — cache hit short-circuits; miss triggers a fresh
//     vision call. Called fire-and-forget right after an upload (menu photo
//     or SOP editor image) so chat/index.ts's on-demand lookup almost always
//     hits the cache instead of paying for a fresh call.
//   - "fetch" — read-only cache lookup, never calls the vision API. Used by
//     the SOP editor's "Image Description" viewer.
//   - "update" — admin overrides the caption text directly, no vision call.
//   - "regenerate" — admin forces a fresh vision call regardless of cache,
//     overwriting whatever's cached (AI-written or manually edited).
// "update" and "regenerate" both require an admin JWT since they replace the
// text both the editor and chat rely on.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { captionImage } from '../_shared/captionImage.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_PUBLISHABLE_KEY = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS')!).default;
const SUPABASE_SECRET_KEY = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')!).default;

const admin = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY);

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

interface RequestBody {
  imageUrl?: string;
  action?: 'generate' | 'fetch' | 'update' | 'regenerate';
  caption?: string;
  sopTitle?: string;
  heading?: string;
}

async function requireUser(req: Request): Promise<Response | null> {
  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return json({ error: 'Missing Authorization header' }, 401);
  const callerClient = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: userError } = await callerClient.auth.getUser();
  if (userError || !userData.user) return json({ error: 'Invalid session' }, 401);
  return null;
}

async function requireAdmin(req: Request): Promise<Response | null> {
  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return json({ error: 'Missing Authorization header' }, 401);
  const callerClient = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: userError } = await callerClient.auth.getUser();
  if (userError || !userData.user) return json({ error: 'Invalid session' }, 401);
  if (userData.user.app_metadata?.role !== 'admin') return json({ error: 'Admin only' }, 403);
  return null;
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

  const imageUrl = body.imageUrl?.trim();
  if (!imageUrl) return json({ error: 'imageUrl is required' }, 400);
  // Only operate on images we host — keeps this from being usable as an open
  // vision-captioning proxy for arbitrary URLs.
  if (!imageUrl.startsWith(`${SUPABASE_URL}/storage/v1/object/public/`)) {
    return json({ error: 'imageUrl must be a public Supabase storage URL for this project' }, 400);
  }

  const action = body.action ?? 'generate';

  if (action === 'fetch') {
    const denied = await requireUser(req);
    if (denied) return denied;

    const { data } = await admin
      .from('image_captions')
      .select('caption')
      .eq('image_url', imageUrl)
      .maybeSingle();
    return json({ caption: data?.caption ?? null });
  }

  if (action === 'update') {
    const denied = await requireAdmin(req);
    if (denied) return denied;

    const caption = body.caption?.trim();
    if (!caption) return json({ error: 'caption is required' }, 400);
    const { error: upsertError } = await admin
      .from('image_captions')
      .upsert({ image_url: imageUrl, caption });
    if (upsertError) return json({ error: upsertError.message }, 500);
    return json({ caption });
  }

  if (action === 'regenerate') {
    const denied = await requireAdmin(req);
    if (denied) return denied;

    let caption: string;
    try {
      caption = await captionImage(imageUrl, { sopTitle: body.sopTitle, heading: body.heading });
    } catch (e) {
      return json({ error: `Captioning failed: ${(e as Error).message}` }, 502);
    }
    const { error: upsertError } = await admin
      .from('image_captions')
      .upsert({ image_url: imageUrl, caption });
    if (upsertError) return json({ error: upsertError.message }, 500);
    return json({ caption });
  }

  // action === "generate"
  const generateDenied = await requireUser(req);
  if (generateDenied) return generateDenied;

  const { data: existing } = await admin
    .from('image_captions')
    .select('caption')
    .eq('image_url', imageUrl)
    .maybeSingle();
  if (existing?.caption) return json({ caption: existing.caption, cached: true });

  let caption: string;
  try {
    caption = await captionImage(imageUrl, { sopTitle: body.sopTitle, heading: body.heading });
  } catch (e) {
    return json({ error: `Captioning failed: ${(e as Error).message}` }, 502);
  }

  const { error: upsertError } = await admin
    .from('image_captions')
    .upsert({ image_url: imageUrl, caption });
  if (upsertError) return json({ error: upsertError.message }, 500);

  return json({ caption, cached: false });
});

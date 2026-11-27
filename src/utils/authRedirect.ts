// Supabase invite / recovery links send the browser (or the app, via the
// mika:// scheme) back with the session in the URL fragment:
//   …/set-password#access_token=…&refresh_token=…&type=invite
// or, when the link is expired or already used:
//   …/set-password#error=access_denied&error_description=Email+link+is+invalid+or+has+expired

export type AuthRedirect =
  | { kind: 'session'; accessToken: string; refreshToken: string; type: string | null }
  | { kind: 'error'; message: string }
  | { kind: 'none' };

export function parseAuthRedirect(url: string | null | undefined): AuthRedirect {
  if (!url) return { kind: 'none' };
  const hashIndex = url.indexOf('#');
  // Some providers put the values in the query string instead of the fragment.
  const raw = hashIndex >= 0 ? url.slice(hashIndex + 1) : (url.split('?')[1] ?? '');
  const params = new URLSearchParams(raw);

  const error = params.get('error_description') ?? params.get('error');
  if (error) return { kind: 'error', message: error };

  const accessToken = params.get('access_token');
  const refreshToken = params.get('refresh_token');
  if (accessToken && refreshToken) {
    return { kind: 'session', accessToken, refreshToken, type: params.get('type') };
  }
  return { kind: 'none' };
}

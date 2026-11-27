import { parseAuthRedirect } from '../src/utils/authRedirect';

describe('parseAuthRedirect', () => {
  it('reads session tokens from the fragment', () => {
    expect(
      parseAuthRedirect(
        'https://app.example/set-password#access_token=a.b.c&refresh_token=r1&type=invite',
      ),
    ).toEqual({ kind: 'session', accessToken: 'a.b.c', refreshToken: 'r1', type: 'invite' });
  });

  it('reads tokens from a native deep link', () => {
    expect(
      parseAuthRedirect('mika://set-password#access_token=t&refresh_token=r&type=recovery'),
    ).toEqual({
      kind: 'session',
      accessToken: 't',
      refreshToken: 'r',
      type: 'recovery',
    });
  });

  it('falls back to the query string', () => {
    expect(
      parseAuthRedirect('https://app.example/set-password?access_token=t&refresh_token=r'),
    ).toEqual({
      kind: 'session',
      accessToken: 't',
      refreshToken: 'r',
      type: null,
    });
  });

  it('surfaces expired-link errors', () => {
    expect(
      parseAuthRedirect(
        'https://app.example/set-password#error=access_denied&error_description=Email+link+is+invalid+or+has+expired',
      ),
    ).toEqual({ kind: 'error', message: 'Email link is invalid or has expired' });
  });

  it('needs both tokens', () => {
    expect(parseAuthRedirect('https://app.example/set-password#access_token=t')).toEqual({
      kind: 'none',
    });
  });

  it('handles missing urls', () => {
    expect(parseAuthRedirect(null)).toEqual({ kind: 'none' });
    expect(parseAuthRedirect('https://app.example/set-password')).toEqual({ kind: 'none' });
  });
});

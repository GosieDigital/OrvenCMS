import { describe, expect, it } from 'vitest';
import {
  cookieAttributes,
  decodeSession,
  encodeSession,
  extractApiSession,
  sessionCookieName,
} from './session.server';

const TOKEN = 'a'.repeat(43);
const CSRF = 'B-_9'.repeat(11);

describe('session cookie value', () => {
  it('round-trips both OrvenCMS cookie names', () => {
    for (const apiCookie of ['__Host-orven_session', 'orven_session'] as const) {
      const session = { apiCookie, token: TOKEN, csrfToken: CSRF };
      expect(decodeSession(encodeSession(session))).toEqual(session);
    }
  });

  it('treats anything malformed as no session', () => {
    for (const value of [
      undefined,
      '',
      TOKEN,
      `v2.h.${TOKEN}.${CSRF}`,
      `v1.x.${TOKEN}.${CSRF}`,
      `v1.h.${TOKEN}`,
      `v1.h.short.${CSRF}`,
      `v1.h.${TOKEN}.${CSRF}.extra`,
      `v1.h.${TOKEN};admin=1.${CSRF}`,
      `v1.h.${TOKEN}.${CSRF}\n`,
    ]) {
      expect(decodeSession(value)).toBeUndefined();
    }
  });
});

describe('extractApiSession', () => {
  it('reads the session token from the API Set-Cookie header', () => {
    expect(
      extractApiSession([
        'other=1; Path=/',
        `__Host-orven_session=${TOKEN}; Path=/; HttpOnly; Secure; SameSite=Strict`,
      ]),
    ).toEqual({ apiCookie: '__Host-orven_session', token: TOKEN });
    expect(extractApiSession([`orven_session=${TOKEN}; Path=/; HttpOnly`])).toEqual({
      apiCookie: 'orven_session',
      token: TOKEN,
    });
  });

  it('ignores other cookies, deletions and malformed values', () => {
    expect(extractApiSession([])).toBeUndefined();
    expect(extractApiSession(['orven_session=; Max-Age=0'])).toBeUndefined();
    expect(extractApiSession([`orven_sessionx=${TOKEN}`])).toBeUndefined();
    expect(extractApiSession([`orven_session=${TOKEN}<script>`])).toBeUndefined();
  });
});

describe('cookie policy', () => {
  it('uses a __Host- cookie that is HttpOnly, Secure, SameSite=Lax and host-only', () => {
    expect(sessionCookieName({ cookieSecure: true })).toBe('__Host-orven_showcase_session');
    expect(cookieAttributes({ cookieSecure: true })).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
    });
  });

  it('drops only Secure (and the prefix it requires) for plain-HTTP development', () => {
    expect(sessionCookieName({ cookieSecure: false })).toBe('orven_showcase_session');
    expect(cookieAttributes({ cookieSecure: false })).toMatchObject({
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
    });
    // No Domain, no Max-Age: host-only and ending with the browser session.
    expect(cookieAttributes({ cookieSecure: false })).not.toHaveProperty('domain');
    expect(cookieAttributes({ cookieSecure: false })).not.toHaveProperty('maxAge');
  });
});

import { describe, expect, it } from 'vitest';
import {
  cookieAttributes,
  decodeSession,
  encodeSession,
  extractApiSession,
  organizationCookieName,
  sessionCookieName,
} from './session.server';

const TOKEN = 'a'.repeat(43);
const CSRF = 'B-_9'.repeat(11);
const USER = '01a00000-0000-7000-8000-000000000001';

describe('session cookie value', () => {
  it('round-trips both OrvenCMS cookie names', () => {
    for (const apiCookie of ['__Host-orven_session', 'orven_session'] as const) {
      const session = { apiCookie, userId: USER, token: TOKEN, csrfToken: CSRF };
      expect(decodeSession(encodeSession(session))).toEqual(session);
    }
  });

  it('treats anything malformed as no session', () => {
    for (const value of [
      undefined,
      '',
      TOKEN,
      // v1 (no user) from before Phase 3A.1: sign in again.
      `v1.h.${TOKEN}.${CSRF}`,
      `v2.h.${TOKEN}.${CSRF}`,
      `v2.x.${USER}.${TOKEN}.${CSRF}`,
      `v2.h.not-a-user.${TOKEN}.${CSRF}`,
      `v2.h.${USER.toUpperCase()}.${TOKEN}.${CSRF}`,
      `v2.h.${USER}.${TOKEN}`,
      `v2.h.${USER}.short.${CSRF}`,
      `v2.h.${USER}.${TOKEN}.${CSRF}.extra`,
      `v2.h.${USER}.${TOKEN};admin=1.${CSRF}`,
      `v2.h.${USER}.${TOKEN}.${CSRF}\n`,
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
    // Sibling subdomains cannot set a __Host- organization preference (Phase 3A.1, S6).
    expect(organizationCookieName({ cookieSecure: true })).toBe('__Host-orven_organization');
    expect(cookieAttributes({ cookieSecure: true })).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
    });
  });

  it('drops only Secure (and the prefix it requires) for plain-HTTP development', () => {
    expect(sessionCookieName({ cookieSecure: false })).toBe('orven_showcase_session');
    expect(organizationCookieName({ cookieSecure: false })).toBe('orven_organization');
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

import { describe, expect, it } from 'vitest';
import {
  MAX_DEVICE_LIFETIME_MS,
  cookieAttributes,
  decodeDevice,
  decodeSession,
  deviceCookieAttributes,
  deviceCookieName,
  encodeDevice,
  extractApiDevice,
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

describe('known-device cookie (ADR-0002)', () => {
  const NOW = new Date('2026-12-12T12:00:00Z');
  const IN_30_DAYS = new Date(NOW.getTime() + MAX_DEVICE_LIFETIME_MS);
  const header = (name: string, value: string, attributes: string) =>
    `${name}=${value}; Path=/; ${attributes}; HttpOnly; SameSite=Strict`;

  it('round-trips both OrvenCMS device cookie names and holds nothing but the token', () => {
    for (const apiCookie of ['__Host-orven_device', 'orven_device'] as const) {
      const device = { apiCookie, token: TOKEN };
      const encoded = encodeDevice(device);
      expect(encoded).toMatch(/^v1\.[hp]\.[A-Za-z0-9_-]+$/);
      expect(decodeDevice(encoded)).toEqual(device);
    }
  });

  it('treats anything malformed or tampered as no device', () => {
    for (const value of [
      undefined,
      '',
      TOKEN,
      `v1.x.${TOKEN}`,
      `v2.h.${TOKEN}`,
      `v1.h.short`,
      `v1.h.${'a'.repeat(201)}`,
      `v1.h.${TOKEN}.extra`,
      `v1.h.${TOKEN};admin=1`,
      `v1.h.${TOKEN}\n`,
      `v1.h.${TOKEN.slice(0, 40)}!!!`,
      // A session cookie value is never a device.
      `v2.h.${USER}.${TOKEN}.${CSRF}`,
    ]) {
      expect(decodeDevice(value)).toBeUndefined();
    }
  });

  it('extracts the device and its expiry next to the session cookie, for both names', () => {
    for (const name of ['__Host-orven_device', 'orven_device'] as const) {
      const expires = new Date(NOW.getTime() + 86_400_000);
      const found = extractApiDevice(
        [
          header('orven_session', TOKEN, 'Max-Age=7200'),
          header(name, CSRF, `Expires=${expires.toUTCString()}`),
        ],
        NOW,
      );
      expect(found).toEqual({ device: { apiCookie: name, token: CSRF }, expiresAt: expires });
    }
  });

  it('takes the earlier of Max-Age and Expires', () => {
    const found = extractApiDevice(
      [header('orven_device', TOKEN, `Expires=${IN_30_DAYS.toUTCString()}; Max-Age=60`)],
      NOW,
    );
    expect(found?.expiresAt).toEqual(new Date(NOW.getTime() + 60_000));
  });

  it("caps an expiry slightly beyond 30 days (the API's clock runs ahead)", () => {
    const skewed = new Date(IN_30_DAYS.getTime() + 5 * 60_000);
    const found = extractApiDevice(
      [header('orven_device', TOKEN, `Expires=${skewed.toUTCString()}`)],
      NOW,
    );
    expect(found?.expiresAt).toEqual(IN_30_DAYS);
  });

  it('ignores a device cookie it could outlive or that is already gone', () => {
    const tooLong = new Date(IN_30_DAYS.getTime() + 60 * 60_000);
    for (const attributes of [
      '', // no expiry: the showcase could not bound it
      'Expires=not a date',
      `Expires=${new Date(NOW.getTime() - 1000).toUTCString()}`,
      'Max-Age=0',
      'Max-Age=-1',
      `Expires=${tooLong.toUTCString()}`,
    ]) {
      expect(extractApiDevice([header('orven_device', TOKEN, attributes)], NOW)).toBeUndefined();
    }
  });

  it('ignores other cookie names and malformed tokens', () => {
    const expires = `Expires=${IN_30_DAYS.toUTCString()}`;
    for (const cookie of [
      header('orven_session', TOKEN, expires),
      header('orven_device_x', TOKEN, expires),
      header('__Secure-orven_device', TOKEN, expires),
      header('orven_device', 'short', expires),
      header('orven_device', `${TOKEN}!`, expires),
      header('orven_device', '', expires),
    ]) {
      expect(extractApiDevice([cookie], NOW)).toBeUndefined();
    }
  });

  it('is HttpOnly, SameSite=Strict, Path=/, Secure with __Host- and expires with the API', () => {
    const expiresAt = new Date(NOW.getTime() + 1000);
    expect(deviceCookieName({ cookieSecure: true })).toBe('__Host-orven_showcase_device');
    expect(deviceCookieName({ cookieSecure: false })).toBe('orven_showcase_device');
    expect(deviceCookieAttributes({ cookieSecure: true }, expiresAt)).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: 'strict',
      path: '/',
      expires: expiresAt,
    });
    expect(deviceCookieAttributes({ cookieSecure: true })).not.toHaveProperty('domain');
  });
});

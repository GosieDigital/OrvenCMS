/**
 * Opt-in live suite for the known-device cookie (ADR-0002) against a real, self-hosted
 * OrvenCMS. Uses the same ORVEN_LIVE_* variables as `orven.live.test.ts` (an owner account).
 *
 * It creates two throwaway viewer accounts in the owner's first organization and locks them on
 * purpose (10 failures each), so no other account or test is affected. Each attempt presents
 * its own client address, so the per-IP limit stays out of the way (OrvenCMS must trust the
 * caller as a proxy, as in CI). Memberships are removed at the end; the accounts stay, locked
 * for 15 minutes. Localhost only, like the other live suite.
 */
import { randomBytes, randomInt } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildOrvenClient } from './client.server';
import { signIn, signOut } from './auth.server';
import type { StoredDevice, StoredSession } from './session.server';

const apiUrl = process.env.ORVEN_LIVE_API_URL;
const ownerEmail = process.env.ORVEN_LIVE_EMAIL;
const ownerPassword = process.env.ORVEN_LIVE_PASSWORD;
const enabled = Boolean(apiUrl && ownerEmail && ownerPassword);

if (enabled && apiUrl) {
  const host = new URL(apiUrl).hostname;
  if (
    !['localhost', '127.0.0.1', '::1'].includes(host) &&
    process.env.ORVEN_LIVE_ALLOW_REMOTE !== '1'
  ) {
    throw new Error(`The live suite locks accounts and only runs against localhost, not ${host}.`);
  }
}

const config = { apiUrl: apiUrl ?? '' };
const LOCK_FAILURES = 10;
const DEVICE_FAILURES = 5;

/** A fresh documentation address (198.18.0.0/15) per attempt. */
const address = () => `198.18.${String(randomInt(256))}.${String(1 + randomInt(254))}`;

interface Account {
  email: string;
  password: string;
  memberId: string;
}

describe.skipIf(!enabled)('live known device (ADR-0002)', () => {
  let owner: StoredSession | undefined;
  let organizationId: string;
  const accounts: Account[] = [];

  async function createAccount(label: string): Promise<Account> {
    const suffix = randomBytes(6).toString('hex');
    const email = `device-${label}-${suffix}@showcase.test`;
    const password = randomBytes(18).toString('base64url');
    const client = buildOrvenClient(config, { session: owner });
    if (!owner) throw new Error('not signed in');
    const member = await client.members.add(organizationId, {
      email,
      password,
      role: 'viewer',
      displayName: `Device test ${label}`,
    });
    const account = { email, password, memberId: member.id };
    accounts.push(account);
    return account;
  }

  const attempt = (account: Account, password: string, device?: StoredDevice) =>
    signIn(config, { email: account.email, password }, { forwardedFor: address(), device });

  async function lock(account: Account) {
    for (let index = 0; index < LOCK_FAILURES; index += 1) {
      const result = await attempt(account, 'wrong password!!');
      expect(result).toMatchObject({ ok: false, code: 'unauthorized' });
    }
  }

  async function knownDevice(account: Account): Promise<StoredDevice> {
    const result = await attempt(account, account.password);
    if (!result.ok) throw new Error(`${result.code}: ${result.message}`);
    if (!result.device) throw new Error('OrvenCMS set no device cookie');
    await signOut(config, result.session);
    return result.device.device;
  }

  beforeAll(async () => {
    const result = await signIn(
      config,
      { email: ownerEmail ?? '', password: ownerPassword ?? '' },
      { forwardedFor: address() },
    );
    if (!result.ok) throw new Error(`${result.code}: ${result.message}`);
    owner = result.session;
    const organizations = await buildOrvenClient(config, {
      session: result.session,
    }).organizations.list();
    const first = organizations.data[0];
    if (!first) throw new Error('The live owner has no organization');
    organizationId = first.id;
  });

  afterAll(async () => {
    if (!owner) return;
    const client = buildOrvenClient(config, { session: owner });
    for (const account of accounts) {
      await client.members.revoke(organizationId, account.memberId).catch(() => undefined);
    }
    await signOut(config, owner);
  });

  it('lets a known showcase browser in while the account is locked, and nobody else', async () => {
    const account = await createAccount('known');
    const device = await knownDevice(account);
    await lock(account);
    // A fresh browser (no device) is refused, even with the right password.
    expect(await attempt(account, account.password)).toMatchObject({ ok: false });
    // The known browser signs in: the BFF forwarded the device, OrvenCMS exempted it.
    const known = await attempt(account, account.password, device);
    if (!known.ok) throw new Error(`${known.code}: ${known.message}`);
    // The same device comes back, with its original expiry (never extended by the showcase).
    expect(known.device?.device).toEqual(device);
    await signOut(config, known.session);
  });

  it('never skips the password, and is revoked by OrvenCMS after 5 wrong passwords', async () => {
    const account = await createAccount('revoked');
    const device = await knownDevice(account);
    for (let index = 0; index < DEVICE_FAILURES; index += 1) {
      expect(await attempt(account, 'wrong password!!', device)).toMatchObject({ ok: false });
    }
    await lock(account);
    // Revoked: now refused like any other client, even with the right password.
    expect(await attempt(account, account.password, device)).toMatchObject({ ok: false });
  });

  it('does not help another account (wrong account)', async () => {
    const holder = await createAccount('holder');
    const target = await createAccount('target');
    const device = await knownDevice(holder);
    await lock(target);
    expect(await attempt(target, target.password, device)).toMatchObject({ ok: false });
  });

  it('gives a tampered device nothing', async () => {
    const account = await createAccount('tampered');
    const device = await knownDevice(account);
    await lock(account);
    const tampered = { ...device, token: randomBytes(32).toString('base64url') };
    expect(await attempt(account, account.password, tampered)).toMatchObject({ ok: false });
  });
});

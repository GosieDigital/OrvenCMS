/**
 * SEC-01 regression suite: cross-tenant account takeover through email-based
 * account linking (docs/audits/SECURITY_AUDIT.md, ADR 0014).
 *
 * The original chain was: Mallory founds organization A, creates a local
 * account for the victim CEO's address with a password she knows, adds Bob
 * (owner of the victim organization V) to A without his consent, and Bob then
 * adds "ceo@victim.test" to V, which resolved to Mallory's account.
 *
 * Every entry point is exercised against the real server and PostgreSQL:
 * session (cookie) API, bearer-token API, the operator CLI and concurrent
 * requests. Mallory is deliberately given the platform grant to create
 * organizations, the worst case: a legitimate but malicious founder.
 */
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_AUTH, signTestToken } from '@orven/testing';
import {
  completeSetup,
  expectJson,
  login,
  request,
  startTestServer,
  type SetupSession,
  type TestServer,
} from './support/server.js';

const PASSWORD = 'an attacker chosen passphrase 1';
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));

interface Member {
  id: string;
  userId: string;
  email: string | null;
  role: string;
}
interface Ref {
  id: string;
}

let server: TestServer;
let root: SetupSession;
const V = { org: '', brand: '' };
const A = { org: '', brand: '' };
const ids = { bob: '', mallory: '', squatted: '', realCeo: '' };

async function bearer(
  subject: string,
  method: string,
  path: string,
  body?: unknown,
  claims: { email?: string; name?: string } = {},
): Promise<Response> {
  return request(server, method, path, {
    headers: { authorization: `Bearer ${await signTestToken(subject, claims)}` },
    ...(body !== undefined && { body }),
  });
}

/** The user id behind a bearer subject (created by its first request). */
async function userIdOf(subject: string, claims: { email?: string } = {}): Promise<string> {
  await bearer(subject, 'GET', '/v1/organizations', undefined, claims);
  const row = await server.database.db
    .selectFrom('users')
    .select('id')
    .where('issuer', '=', TEST_AUTH.issuer)
    .where('subject', '=', subject)
    .executeTakeFirstOrThrow();
  return row.id;
}

const members = (path: string) => `/v1/organizations/${path}/members`;

async function memberList(organizationId: string): Promise<Member[]> {
  return (
    await expectJson<{ data: Member[] }>(
      await request(server, 'GET', members(organizationId), { session: root }),
      200,
    )
  ).data;
}

function runAdminCli(
  args: string[],
  stdin = '',
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = execFile(
      `${REPO_ROOT}apps/server/node_modules/.bin/tsx`,
      ['--conditions=@orven/source', 'src/cli/admin.ts', ...args],
      {
        cwd: `${REPO_ROOT}apps/server`,
        env: {
          PATH: process.env.PATH ?? '',
          NODE_ENV: 'test',
          ORVEN_DEPLOYMENT_MODE: 'self-hosted',
          ORVEN_PREVIEW_SECRET: 'integration-preview-secret-32-characters',
          ORVEN_AUTH_MODE: 'none',
          DATABASE_URL: server.database.connectionString,
        },
        timeout: 60_000,
      },
      (error, stdout, stderr) => {
        resolve({ code: error ? Number(error.code ?? 1) : 0, stdout, stderr });
      },
    );
    child.stdin?.end(stdin);
  });
}

beforeAll(async () => {
  server = await startTestServer({
    ORVEN_AUTH_MODE: 'local',
    ORVEN_LOCAL_AUTH_SECRET: TEST_AUTH.secret,
    ORVEN_LOCAL_AUTH_ISSUER: TEST_AUTH.issuer,
    ORVEN_AUTH_AUDIENCE: TEST_AUTH.audience,
  });
  // Victim organization V: its owner is the setup administrator (platform operator).
  root = await completeSetup(server, 'owner@victim.test');
  V.org = root.organizationId;
  V.brand = (
    await expectJson<{ data: Ref[] }>(
      await request(server, 'GET', `/v1/organizations/${V.org}/brands`, { session: root }),
      200,
    )
  ).data[0]!.id;

  // Bob, an identity-provider user (email claim present), is provisioned into V
  // as owner by the operator: by user id, never by address.
  ids.bob = await userIdOf('bob', { email: 'bob@victim.test' });
  await expectJson(
    await request(server, 'POST', members(V.org), {
      session: root,
      body: { userId: ids.bob, role: 'owner' },
    }),
    201,
  );

  // Mallory founds organization A (worst case: she holds the platform grant).
  ids.mallory = await userIdOf('mallory', { email: 'mallory@evil.test' });
  await server.application.accounts.recovery.grantPlatform(
    ids.mallory,
    'platform:create-organization',
  );
  A.org = (
    await expectJson<Ref>(
      await bearer('mallory', 'POST', '/v1/organizations', { name: 'Mallory Ltd' }),
      201,
    )
  ).id;
  A.brand = (
    await expectJson<Ref>(
      await bearer('mallory', 'POST', `/v1/organizations/${A.org}/brands`, { name: 'Evil' }),
      201,
    )
  ).id;
});

afterAll(async () => {
  await server.close();
});

describe('SEC-01: the original attack chain fails at every step', () => {
  it('step 1: a squatted local account for the victim address stays in the attacker organization', async () => {
    const squatted = await expectJson<Member>(
      await bearer('mallory', 'POST', members(A.org), {
        email: 'ceo@victim.test',
        role: 'viewer',
        displayName: 'CEO',
        password: PASSWORD,
      }),
      201,
    );
    ids.squatted = squatted.userId;
  });

  it('step 2: Mallory cannot pull Bob into her organization (by email or user id)', async () => {
    for (const body of [
      { email: 'bob@victim.test', role: 'admin' },
      { email: 'BOB@victim.test', role: 'viewer' },
      { userId: ids.bob, role: 'admin' },
      { email: 'owner@victim.test', role: 'viewer' },
      { userId: root.userId, role: 'viewer' },
    ]) {
      const response = await bearer('mallory', 'POST', members(A.org), body);
      expect(response.status, JSON.stringify(body)).toBe(404);
    }
    const inA = await expectJson<{ data: Member[] }>(
      await bearer('mallory', 'GET', members(A.org)),
      200,
    );
    expect(inA.data.map((member) => member.userId).sort()).toEqual(
      [ids.mallory, ids.squatted].sort(),
    );
  });

  it('step 3: the victim organization never links the squatted account by email', async () => {
    // Bob (bearer) and the setup operator (session) both try the address.
    expect(
      (await bearer('bob', 'POST', members(V.org), { email: 'ceo@victim.test', role: 'admin' }))
        .status,
    ).toBe(404);
    expect(
      (
        await request(server, 'POST', members(V.org), {
          session: root,
          body: { email: 'ceo@victim.test', role: 'admin' },
        })
      ).status,
    ).toBe(404);
    // A password does not turn the request into a link either.
    expect(
      (
        await bearer('bob', 'POST', members(V.org), {
          email: 'ceo@victim.test',
          role: 'admin',
          displayName: 'CEO',
          password: 'the victims own passphrase 1',
        })
      ).status,
    ).toBe(409);
    expect((await memberList(V.org)).some((member) => member.userId === ids.squatted)).toBe(false);
  });

  it('step 4: logging in with the squatted account reaches nothing of the victim', async () => {
    const session = await login(server, 'ceo@victim.test', PASSWORD);
    expect(session.userId).toBe(ids.squatted);
    for (const path of [
      `/v1/organizations/${V.org}`,
      members(V.org),
      `/v1/organizations/${V.org}/dishes`,
    ]) {
      expect((await request(server, 'GET', path, { session })).status, path).toBe(404);
    }
    const organizations = await expectJson<{ data: Ref[] }>(
      await request(server, 'GET', '/v1/organizations', { session }),
      200,
    );
    expect(organizations.data.map((organization) => organization.id)).toEqual([A.org]);
  });

  it('an external identity with the same (verified) address gets no access by email', async () => {
    // The real CEO signs in through the identity provider with a verified
    // address: a separate account, with no memberships.
    ids.realCeo = await userIdOf('real-ceo', { email: 'ceo@victim.test' });
    expect(ids.realCeo).not.toBe(ids.squatted);
    expect((await bearer('real-ceo', 'GET', `/v1/organizations/${V.org}`)).status).toBe(404);
    // Two accounts now share the address; neither is a member of V: no link.
    expect(
      (await bearer('bob', 'POST', members(V.org), { email: 'ceo@victim.test', role: 'viewer' }))
        .status,
    ).toBe(404);
    // The operator provisions the real CEO by user id; afterwards the address
    // resolves only among V's members, i.e. to the real CEO, never to the
    // squatted local account (the old lookup preferred local accounts).
    await expectJson(
      await request(server, 'POST', members(V.org), {
        session: root,
        body: { userId: ids.realCeo, role: 'viewer' },
      }),
      201,
    );
    const promoted = await expectJson<Member>(
      await bearer('bob', 'POST', members(V.org), {
        email: 'ceo@victim.test',
        role: 'editor',
      }),
      201,
    );
    expect(promoted.userId).toBe(ids.realCeo);
  });
});

describe('SEC-01: authority is explicit and not derived from organization roles', () => {
  it('requires the platform grant to create organizations (bearer and session)', async () => {
    // Bob owns V but holds no platform grant.
    const denied = await bearer('bob', 'POST', '/v1/organizations', { name: 'Bob Inc' });
    expect(denied.status).toBe(403);
    const session = await login(server, 'ceo@victim.test', PASSWORD);
    expect(
      (await request(server, 'POST', '/v1/organizations', { session, body: { name: 'X' } })).status,
    ).toBe(403);
    expect(
      (
        await request(server, 'POST', '/v1/organizations', {
          session: root,
          body: { name: 'Root 2' },
        })
      ).status,
    ).toBe(201);
  });

  it('only a provisioning grant allows adding an existing non-member by user id', async () => {
    const carol = await userIdOf('carol', { email: 'carol@example.test' });
    // Bob is owner of V (member:manage, every role) but has no provisioning grant.
    expect(
      (await bearer('bob', 'POST', members(V.org), { userId: carol, role: 'viewer' })).status,
    ).toBe(404);
    // With the grant, Bob can provision, still without escalation beyond his roles.
    await server.application.accounts.recovery.grantPlatform(
      ids.bob,
      'platform:provision-membership',
    );
    expect(
      (await bearer('bob', 'POST', members(V.org), { userId: carol, role: 'viewer' })).status,
    ).toBe(201);
    await server.application.accounts.recovery.revokePlatform(
      ids.bob,
      'platform:provision-membership',
    );
    // The grant takes effect per request: revoked means refused again.
    expect(
      (await bearer('bob', 'POST', members(V.org), { userId: ids.squatted, role: 'viewer' }))
        .status,
    ).toBe(404);
  });

  it('rejects forged organization, brand, location and user ids', async () => {
    const forged = '0190f1c2-7a8b-7c3d-8e9f-0a1b2c3d4e5f';
    // Mallory targets V directly: she is not a member, so V does not exist for her.
    expect(
      (await bearer('mallory', 'POST', members(V.org), { userId: ids.mallory, role: 'owner' }))
        .status,
    ).toBe(404);
    expect(
      (await bearer('mallory', 'POST', members(forged), { userId: ids.mallory, role: 'owner' }))
        .status,
    ).toBe(404);
    // A brand of V used inside A.
    expect(
      (
        await bearer('mallory', 'POST', members(A.org), {
          email: 'someone-new@evil.test',
          role: 'viewer',
          brandId: V.brand,
          displayName: 'S',
          password: PASSWORD,
        })
      ).status,
    ).toBe(404);
    expect(
      (await bearer('mallory', 'POST', members(A.org), { userId: forged, role: 'viewer' })).status,
    ).toBe(404);
    expect(
      (await bearer('mallory', 'POST', members(A.org), { userId: 'not-a-uuid', role: 'viewer' }))
        .status,
    ).toBe(400);
    // Body fields that would name the organization or the acting user are rejected.
    expect(
      (
        await bearer('mallory', 'POST', members(A.org), {
          userId: ids.mallory,
          role: 'viewer',
          organizationId: V.org,
        })
      ).status,
    ).toBe(400);
  });

  it('answers unknown, foreign and squatted targets identically on the linking path (no existence oracle there)', async () => {
    const answers = new Set<string>();
    for (const body of [
      { email: 'never-seen@nowhere.test', role: 'viewer' },
      { email: 'mallory@evil.test', role: 'viewer' },
      { userId: ids.squatted, role: 'viewer' },
      { userId: '0190f1c2-7a8b-7c3d-8e9f-0a1b2c3d4e5f', role: 'viewer' },
    ]) {
      const response = await bearer('bob', 'POST', members(V.org), body);
      const problem = (await response.json()) as { status: number; detail: string };
      answers.add(JSON.stringify([response.status, problem.detail]));
    }
    expect(answers.size).toBe(1);
  });
});

describe('SEC-01: concurrency', () => {
  it('lets only one of two organizations create an account for one address', async () => {
    const [inV, inA] = await Promise.all([
      request(server, 'POST', members(V.org), {
        session: root,
        body: {
          email: 'contested@example.test',
          role: 'viewer',
          displayName: 'C',
          password: 'victim chosen passphrase 1',
        },
      }),
      bearer('mallory', 'POST', members(A.org), {
        email: 'contested@example.test',
        role: 'viewer',
        displayName: 'C',
        password: PASSWORD,
      }),
    ]);
    expect([inV.status, inA.status].sort()).toEqual([201, 409]);
    const rows = await server.database.db
      .selectFrom('users')
      .select('id')
      .where('email', '=', 'contested@example.test')
      .execute();
    expect(rows).toHaveLength(1);
    // Exactly one membership, in the organization whose request won.
    const assignments = await server.database.db
      .selectFrom('roleAssignments')
      .select('organizationId')
      .where('userId', '=', rows[0]!.id)
      .execute();
    expect(assignments).toEqual([{ organizationId: inV.status === 201 ? V.org : A.org }]);
  });

  it('grants a role to an existing member once under concurrent requests', async () => {
    const responses = await Promise.all(
      [1, 2, 3].map(() =>
        bearer('bob', 'POST', members(V.org), {
          userId: ids.realCeo,
          role: 'manager',
          brandId: V.brand,
        }),
      ),
    );
    expect(responses.map((response) => response.status).sort()).toEqual([201, 409, 409]);
  });
});

describe('SEC-01: operator CLI', () => {
  it('never resolves an address to an existing account in grant-owner', async () => {
    const result = await runAdminCli(
      ['grant-owner', '--organization', V.org, '--email', 'ceo@victim.test'],
      'operator typed passphrase 1\n',
    );
    expect(result.code).not.toBe(0);
    // Both accounts using the address are shown; nothing was granted.
    expect(result.stderr).toContain(ids.squatted);
    expect(result.stderr).toContain(ids.realCeo);
    expect(result.stderr).toContain('--user-id');
    const owners = (await memberList(V.org)).filter((member) => member.role === 'owner');
    expect(owners.map((member) => member.userId).sort()).toEqual([root.userId, ids.bob].sort());
  }, 60_000);

  it('grants owner by user id and creates new local owners only for unused addresses', async () => {
    const byId = await runAdminCli([
      'grant-owner',
      '--organization',
      V.org,
      '--user-id',
      ids.realCeo,
    ]);
    expect(byId.stderr).toBe('');
    expect(byId.code).toBe(0);
    const created = await runAdminCli(
      [
        'grant-owner',
        '--organization',
        A.org,
        '--email',
        'fresh-owner@example.test',
        '--name',
        'Fresh',
      ],
      'operator typed passphrase 1\n',
    );
    expect(created.stderr).toBe('');
    expect(created.code).toBe(0);
    const owners = await memberList(V.org);
    expect(owners.some((member) => member.userId === ids.realCeo && member.role === 'owner')).toBe(
      true,
    );
    // The removed --existing flag cannot be used to confirm an email match.
    const legacy = await runAdminCli([
      'grant-owner',
      '--organization',
      V.org,
      '--email',
      'ceo@victim.test',
      '--existing',
    ]);
    expect(legacy.code).not.toBe(0);
  }, 60_000);

  it('manages platform grants explicitly', async () => {
    const grant = await runAdminCli([
      'platform-grant',
      '--user-id',
      ids.bob,
      '--permission',
      'platform:create-organization',
    ]);
    expect(grant.code).toBe(0);
    expect((await bearer('bob', 'POST', '/v1/organizations', { name: 'Bob Inc' })).status).toBe(
      201,
    );
    const status = await runAdminCli(['status']);
    expect(status.stdout).toContain(`${ids.bob}  platform:create-organization  (operator-cli`);
    const unknown = await runAdminCli([
      'platform-grant',
      '--user-id',
      ids.bob,
      '--permission',
      'platform:everything',
    ]);
    expect(unknown.code).not.toBe(0);
    const revoke = await runAdminCli([
      'platform-revoke',
      '--user-id',
      ids.bob,
      '--permission',
      'platform:create-organization',
    ]);
    expect(revoke.code).toBe(0);
    expect((await bearer('bob', 'POST', '/v1/organizations', { name: 'Bob 2' })).status).toBe(403);
  }, 60_000);
});

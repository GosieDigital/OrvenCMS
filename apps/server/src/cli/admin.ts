/**
 * Operator CLI for self-hosted installations (needs database access, i.e. it
 * runs where the server runs). This is the account recovery procedure: it
 * never reopens the public setup endpoint.
 *
 *   pnpm --filter @orven/server admin status
 *   pnpm --filter @orven/server admin reset-password --email admin@example.com
 *   pnpm --filter @orven/server admin grant-owner --email new@example.com \
 *        --name "New Admin" --organization <organization-id>
 *   pnpm --filter @orven/server admin grant-owner --user-id <user-id> --organization <id>
 *   pnpm --filter @orven/server admin find-users --email someone@example.com
 *   pnpm --filter @orven/server admin platform-grant --user-id <id> \
 *        --permission platform:create-organization
 *   pnpm --filter @orven/server admin purge-sessions
 *
 * Existing accounts are always named by user id, never by email address:
 * email addresses of local accounts are not verified and can be claimed by
 * anyone who can create an account (SEC-01, ADR 0014).
 *
 * Passwords are never accepted as command-line arguments (they would end up
 * in shell history and process lists). They are read from an interactive
 * prompt without echo, or from the first line of stdin when piped.
 */
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { PLATFORM_PERMISSIONS, createAccountsService, isPlatformPermission } from '@orven/accounts';
import { createDatabase, createPostgresRepositories } from '@orven/database';
import { loadConfig } from '../config.js';

const USAGE = `Usage: admin <command> [options]

Commands:
  status                              Installation state, organizations and platform grants
  reset-password --email <email>      Set a new password and end all sessions of the account
  grant-owner --organization <id> --user-id <user id>
                                      Grant the owner role to an existing account
  grant-owner --organization <id> --email <email> [--name <display name>]
                                      Create a new local account and make it an owner.
                                      Refused when any account already uses the address
  find-users --email <email>          Accounts using an address, with their memberships
  platform-grant --user-id <id> --permission <permission>
  platform-revoke --user-id <id> --permission <permission>
                                      Platform permissions: ${PLATFORM_PERMISSIONS.join(', ')}
  purge-sessions                      Delete expired sessions
`;

const write = (text: string) => process.stdout.write(`${text}\n`);

async function readSecret(prompt: string): Promise<string> {
  if (!process.stdin.isTTY) {
    const lines = createInterface({ input: process.stdin });
    for await (const line of lines) {
      lines.close();
      return line;
    }
    throw new Error('Expected the password on stdin');
  }
  const output = process.stdout;
  output.write(prompt);
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  // Mute echo: the default writer would print typed characters.
  (rl as unknown as { _writeToOutput: (text: string) => void })._writeToOutput = () => undefined;
  const answer = await new Promise<string>((resolve) => rl.question('', resolve));
  rl.close();
  output.write('\n');
  return answer;
}

async function newPassword(): Promise<string> {
  const password = await readSecret('New password: ');
  if (process.stdin.isTTY) {
    const repeated = await readSecret('Repeat password: ');
    if (repeated !== password) throw new Error('Passwords do not match');
  }
  return password;
}

const args = process.argv.slice(2).filter((argument) => argument !== '--');
const [command, ...rest] = args;
const { values } = parseArgs({
  args: rest,
  options: {
    email: { type: 'string' },
    name: { type: 'string' },
    organization: { type: 'string' },
    'user-id': { type: 'string' },
    permission: { type: 'string' },
  },
});

if (command === undefined || command === 'help' || command === '--help') {
  write(USAGE);
  process.exit(command === undefined ? 1 : 0);
}

const config = loadConfig(process.env);
const database = createDatabase({ connectionString: config.database.url, poolMax: 1 });
const repositories = createPostgresRepositories(database.db);
const accounts = createAccountsService({
  deploymentMode: config.deploymentMode,
  accounts: repositories.accounts,
  sessions: repositories.sessions,
  roleAssignments: repositories.roleAssignments,
  platformGrants: repositories.platformGrants,
});

/** Every account using the address, with its memberships (operator display only). */
async function describeAccounts(email: string): Promise<string[]> {
  const lines: string[] = [];
  for (const user of await accounts.recovery.findUsersByEmail(email)) {
    lines.push(`Account ${user.id}  issuer ${user.issuer}  (${user.displayName ?? '-'})`);
    const memberships = await repositories.roleAssignments.listForUser(user.id);
    if (memberships.length === 0) lines.push('  (no memberships)');
    for (const assignment of memberships) {
      lines.push(`  ${assignment.role} in organization ${assignment.scope.organizationId}`);
    }
  }
  return lines;
}

const platformPermission = (value: string | undefined) => {
  const permission = required(value, 'permission');
  if (!isPlatformPermission(permission)) {
    throw new Error(`Unknown platform permission "${permission}"\n\n${USAGE}`);
  }
  return permission;
};

const required = (value: string | undefined, name: string): string => {
  if (!value) throw new Error(`--${name} is required\n\n${USAGE}`);
  return value;
};

try {
  switch (command) {
    case 'status': {
      const status = await accounts.setup.status();
      write(`Deployment mode: ${status.deploymentMode}`);
      write(`Installed:       ${String(status.installed)}`);
      const organizations = await database.db
        .selectFrom('organizations')
        .select(['id', 'name', 'slug'])
        .orderBy('createdAt')
        .execute();
      for (const organization of organizations) {
        write(`Organization:    ${organization.id}  ${organization.slug}  (${organization.name})`);
      }
      for (const grant of await accounts.recovery.listPlatformGrants()) {
        write(
          `Platform grant:  ${grant.userId}  ${grant.permission}  (${grant.source}, ${grant.grantedAt.toISOString()})`,
        );
      }
      break;
    }
    case 'reset-password': {
      const email = required(values.email, 'email');
      await accounts.recovery.resetPassword(email, await newPassword());
      write(`Password updated for ${email}; all sessions of this account were ended.`);
      break;
    }
    case 'grant-owner': {
      const organizationId = required(values.organization, 'organization');
      const userId = values['user-id'];
      if (userId !== undefined) {
        const user = await accounts.recovery.grantOwner({ organizationId, userId });
        write(
          `Account ${user.id} (${user.email ?? '-'}) is an owner of organization ${organizationId}.`,
        );
        break;
      }
      const email = required(values.email, 'email');
      const existing = await describeAccounts(email);
      if (existing.length > 0) {
        // Never resolve an address to an existing account: whoever created a
        // local account chose its (unverified) address and knows its password.
        throw new Error(
          `${email} is already used by:\n${existing.join('\n')}\n` +
            'Check which account belongs to the person, then re-run with --user-id <user id>.',
        );
      }
      const user = await accounts.recovery.grantOwner({
        organizationId,
        email,
        displayName: values.name ?? email,
        password: await newPassword(),
      });
      write(
        `New local account ${user.id} (${user.email ?? email}) is an owner of organization ${organizationId}.`,
      );
      break;
    }
    case 'find-users': {
      const email = required(values.email, 'email');
      const lines = await describeAccounts(email);
      write(lines.length === 0 ? `No account uses ${email}.` : lines.join('\n'));
      break;
    }
    case 'platform-grant': {
      const userId = required(values['user-id'], 'user-id');
      const permission = platformPermission(values.permission);
      const user = await accounts.recovery.grantPlatform(userId, permission);
      write(`Granted ${permission} to account ${user.id} (${user.email ?? '-'}).`);
      break;
    }
    case 'platform-revoke': {
      const userId = required(values['user-id'], 'user-id');
      const permission = platformPermission(values.permission);
      const removed = await accounts.recovery.revokePlatform(userId, permission);
      write(removed ? `Revoked ${permission} from account ${userId}.` : 'No such grant.');
      break;
    }
    case 'purge-sessions': {
      write(`Removed ${String(await accounts.sessions.purgeExpired())} expired sessions.`);
      break;
    }
    default:
      throw new Error(`Unknown command "${command}"\n\n${USAGE}`);
  }
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
} finally {
  await database.destroy();
}

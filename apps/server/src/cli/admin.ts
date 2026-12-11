/**
 * Operator CLI for self-hosted installations (needs database access, i.e. it
 * runs where the server runs). This is the account recovery procedure: it
 * never reopens the public setup endpoint.
 *
 *   pnpm --filter @orven/server admin status
 *   pnpm --filter @orven/server admin reset-password --email admin@example.com
 *   pnpm --filter @orven/server admin grant-owner --email new@example.com \
 *        --name "New Admin" --organization <organization-id>
 *   pnpm --filter @orven/server admin purge-sessions
 *
 * Passwords are never accepted as command-line arguments (they would end up
 * in shell history and process lists). They are read from an interactive
 * prompt without echo, or from the first line of stdin when piped.
 */
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { createAccountsService } from '@orven/accounts';
import { createDatabase, createPostgresRepositories } from '@orven/database';
import { loadConfig } from '../config.js';

const USAGE = `Usage: admin <command> [options]

Commands:
  status                              Installation state and organizations
  reset-password --email <email>      Set a new password and end all sessions of the account
  grant-owner --email <email> --organization <id> [--name <display name>] [--existing]
                                      Grant the owner role; creates a local account if needed.
                                      If the email already belongs to an account, its
                                      memberships are shown and --existing must confirm it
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
    existing: { type: 'boolean' },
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
});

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
      break;
    }
    case 'reset-password': {
      const email = required(values.email, 'email');
      await accounts.recovery.resetPassword(email, await newPassword());
      write(`Password updated for ${email}; all sessions of this account were ended.`);
      break;
    }
    case 'grant-owner': {
      const email = required(values.email, 'email');
      const organizationId = required(values.organization, 'organization');
      const existing = await repositories.accounts.findUserByEmail(email);
      if (existing && values.existing !== true) {
        // Emails of local accounts are not verified: someone else may have
        // created this account. Show what it is before granting owner rights.
        const memberships = await repositories.roleAssignments.listForUser(existing.id);
        const summary =
          memberships.length === 0
            ? '  (no memberships)'
            : memberships
                .map(
                  (assignment) =>
                    `  ${assignment.role} in organization ${assignment.scope.organizationId}`,
                )
                .join('\n');
        throw new Error(
          `${email} already belongs to account ${existing.id} (${existing.issuer}):\n${summary}\n` +
            'Re-run with --existing to grant the owner role to this account.',
        );
      }
      const user = await accounts.recovery.grantOwner({
        email,
        organizationId,
        displayName: values.name ?? email,
        ...(existing ? {} : { password: await newPassword() }),
      });
      write(`${user.email ?? email} is an owner of organization ${organizationId}.`);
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

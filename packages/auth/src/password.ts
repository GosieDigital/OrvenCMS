import {
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
  type ScryptOptions,
} from 'node:crypto';

/**
 * Password hashing with scrypt (memory-hard, built into Node.js, no native
 * add-ons). Hashes are self-describing PHC-style strings, so parameters can be
 * raised later and old hashes upgraded on the next successful login:
 *
 *   $scrypt$ln=15,r=8,p=1$<salt base64>$<hash base64>
 *
 * N=2^15, r=8 uses ~32 MiB per hash, which keeps login latency reasonable on
 * small self-hosted servers while remaining memory-hard.
 */
export interface PasswordHashParameters {
  /** log2 of the CPU/memory cost N. */
  logN: number;
  blockSize: number;
  parallelization: number;
  keyLength: number;
  saltLength: number;
}

export const DEFAULT_PASSWORD_PARAMETERS: PasswordHashParameters = {
  logN: 15,
  blockSize: 8,
  parallelization: 1,
  keyLength: 32,
  saltLength: 16,
};

export const PASSWORD_POLICY = {
  minLength: 12,
  /** Upper bound keeps hashing cost bounded (long-password DoS). */
  maxLength: 256,
} as const;

function scrypt(
  password: string,
  salt: Buffer,
  keyLength: number,
  options: ScryptOptions,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password.normalize('NFKC'), salt, keyLength, options, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

const scryptOptions = (
  parameters: Pick<PasswordHashParameters, 'logN' | 'blockSize' | 'parallelization'>,
): ScryptOptions => {
  const N = 2 ** parameters.logN;
  return {
    N,
    r: parameters.blockSize,
    p: parameters.parallelization,
    // Node requires maxmem > 128 * N * r.
    maxmem: 256 * N * parameters.blockSize,
  };
};

/** Returns a policy violation message, or null when the password is acceptable. */
export function checkPasswordPolicy(
  password: string,
  context: readonly string[] = [],
): string | null {
  if (password.length < PASSWORD_POLICY.minLength) {
    return `Use at least ${String(PASSWORD_POLICY.minLength)} characters`;
  }
  if (password.length > PASSWORD_POLICY.maxLength) {
    return `Use at most ${String(PASSWORD_POLICY.maxLength)} characters`;
  }
  if (new Set(password).size < 5) return 'Use more different characters';
  const lowered = password.toLowerCase();
  for (const value of context) {
    const part = value.toLowerCase().trim();
    if (part.length >= 4 && lowered.includes(part)) {
      return 'Do not use your name or email in the password';
    }
  }
  return null;
}

export async function hashPassword(
  password: string,
  parameters: PasswordHashParameters = DEFAULT_PASSWORD_PARAMETERS,
): Promise<string> {
  const salt = randomBytes(parameters.saltLength);
  const key = await scrypt(password, salt, parameters.keyLength, scryptOptions(parameters));
  const settings = `ln=${String(parameters.logN)},r=${String(parameters.blockSize)},p=${String(parameters.parallelization)}`;
  return `$scrypt$${settings}$${salt.toString('base64')}$${key.toString('base64')}`;
}

const HASH_PATTERN =
  /^\$scrypt\$ln=(\d{1,2}),r=(\d{1,2}),p=(\d{1,2})\$([A-Za-z0-9+/=]+)\$([A-Za-z0-9+/=]+)$/;

interface ParsedHash {
  logN: number;
  blockSize: number;
  parallelization: number;
  salt: Buffer;
  key: Buffer;
}

function parseHash(hash: string): ParsedHash | null {
  const match = HASH_PATTERN.exec(hash);
  if (!match) return null;
  const [, logN, r, p, salt, key] = match;
  const parsed: ParsedHash = {
    logN: Number(logN),
    blockSize: Number(r),
    parallelization: Number(p),
    salt: Buffer.from(salt ?? '', 'base64'),
    key: Buffer.from(key ?? '', 'base64'),
  };
  // Refuse absurd parameters from a tampered hash (resource exhaustion).
  if (
    parsed.logN < 10 ||
    parsed.logN > 20 ||
    parsed.blockSize < 1 ||
    parsed.blockSize > 32 ||
    parsed.parallelization < 1 ||
    parsed.parallelization > 16 ||
    parsed.key.length < 16
  ) {
    return null;
  }
  return parsed;
}

/** Constant-time verification. Returns false for malformed hashes. */
export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  if (password.length > PASSWORD_POLICY.maxLength) return false;
  const parsed = parseHash(hash);
  if (!parsed) return false;
  const candidate = await scrypt(password, parsed.salt, parsed.key.length, scryptOptions(parsed));
  return candidate.length === parsed.key.length && timingSafeEqual(candidate, parsed.key);
}

/** True when the hash was created with weaker parameters than `parameters`. */
export function needsRehash(
  hash: string,
  parameters: PasswordHashParameters = DEFAULT_PASSWORD_PARAMETERS,
): boolean {
  const parsed = parseHash(hash);
  return (
    !parsed ||
    parsed.logN < parameters.logN ||
    parsed.blockSize < parameters.blockSize ||
    parsed.key.length < parameters.keyLength
  );
}

let dummyHash: Promise<string> | undefined;

/**
 * Computes the dummy hash ahead of the first unknown-email login (SEC-10), so
 * that request is not slower than the others. Safe to call more than once.
 */
export function warmUpDummyPassword(): void {
  dummyHash ??= hashPassword('orven-dummy-password-for-timing');
  dummyHash.catch(() => {
    dummyHash = undefined;
  });
}

/**
 * Spends the same time as a real verification. Call it when the account does
 * not exist, so response times do not reveal which emails are registered.
 */
export async function verifyDummyPassword(password: string): Promise<false> {
  dummyHash ??= hashPassword('orven-dummy-password-for-timing');
  await verifyPassword(password.slice(0, PASSWORD_POLICY.maxLength), await dummyHash);
  return false;
}

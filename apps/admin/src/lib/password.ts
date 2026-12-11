/**
 * Client-side password hints for the setup wizard and password changes. They
 * only help the user; the server applies the authoritative policy.
 */
export const MIN_PASSWORD_LENGTH = 12;

export interface PasswordHint {
  label: string;
  met: boolean;
}

export function passwordHints(password: string, context: readonly string[] = []): PasswordHint[] {
  const lowered = password.toLowerCase();
  const personal = context
    .map((value) => value.toLowerCase().trim())
    .filter((value) => value.length >= 4)
    .some((value) => lowered.includes(value));
  return [
    {
      label: `At least ${String(MIN_PASSWORD_LENGTH)} characters`,
      met: password.length >= MIN_PASSWORD_LENGTH,
    },
    { label: 'At least 5 different characters', met: new Set(password).size >= 5 },
    { label: 'Does not contain your name or email', met: password.length > 0 && !personal },
  ];
}

/** A rough strength label; longer passphrases beat character-class rules. */
export function passwordStrength(password: string): 'weak' | 'fair' | 'strong' {
  if (password.length < MIN_PASSWORD_LENGTH || new Set(password).size < 5) return 'weak';
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((pattern) =>
    pattern.test(password),
  ).length;
  return password.length >= 16 || classes >= 3 ? 'strong' : 'fair';
}

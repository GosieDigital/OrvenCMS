import { OrvenApiError, type SetupInput, type SetupStatus } from '@orven/sdk';
import { useMemo, useRef, useState, type SubmitEvent } from 'react';
import { Alert, Button, Field, FieldGroup } from '../components/ui';
import { describeError, problemIssues, type FieldIssue } from '../lib/api';
import { slugify } from '../lib/format';
import { passwordHints, passwordStrength } from '../lib/password';
import { useAuth } from '../lib/session';
import { AuthLayout } from './LoginPage';

const STEPS = ['Administrator', 'Organization', 'Brand & location', 'Review'] as const;

const LOCALES = [
  ['en', 'English'],
  ['de', 'German'],
  ['de-AT', 'German (Austria)'],
  ['de-CH', 'German (Switzerland)'],
  ['fr', 'French'],
  ['it', 'Italian'],
  ['es', 'Spanish'],
  ['nl', 'Dutch'],
] as const;

function timeZones(): string[] {
  const intl = Intl as { supportedValuesOf?: (key: string) => string[] };
  return intl.supportedValuesOf?.('timeZone') ?? ['UTC', 'Europe/Berlin', 'Europe/Vienna'];
}

function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

interface WizardState {
  name: string;
  email: string;
  password: string;
  confirm: string;
  organization: string;
  slug: string;
  locale: string;
  timeZone: string;
  withBrand: boolean;
  brand: string;
  withLocation: boolean;
  location: string;
  line1: string;
  postalCode: string;
  city: string;
  countryCode: string;
  setupToken: string;
}

const INITIAL: WizardState = {
  name: '',
  email: '',
  password: '',
  confirm: '',
  organization: '',
  slug: '',
  locale: 'en',
  timeZone: browserTimeZone(),
  withBrand: false,
  brand: '',
  withLocation: false,
  location: '',
  line1: '',
  postalCode: '',
  city: '',
  countryCode: '',
  setupToken: '',
};

/** Which wizard step a server-side validation issue belongs to. */
export function stepOfIssue(issue: FieldIssue): number {
  const [head] = issue.path;
  if (head === 'admin') return 0;
  if (head === 'organization' || head === 'defaultLocale' || head === 'timeZone') return 1;
  if (head === 'brand' || head === 'location') return 2;
  return 3;
}

/** Maps a server issue path to a wizard field. */
const ISSUE_FIELDS: Record<string, keyof WizardState> = {
  'admin.name': 'name',
  'admin.email': 'email',
  'admin.password': 'password',
  'organization.name': 'organization',
  'organization.slug': 'slug',
  defaultLocale: 'locale',
  timeZone: 'timeZone',
  'brand.name': 'brand',
  'location.name': 'location',
  'location.address.line1': 'line1',
  'location.address.postalCode': 'postalCode',
  'location.address.city': 'city',
  'location.address.countryCode': 'countryCode',
  setupToken: 'setupToken',
};

export function toSetupInput(state: WizardState, requiresToken: boolean): SetupInput {
  return {
    admin: { name: state.name.trim(), email: state.email.trim(), password: state.password },
    organization: {
      name: state.organization.trim(),
      ...(state.slug.trim() !== '' && { slug: state.slug.trim() }),
    },
    brand: state.withBrand ? { name: state.brand.trim() } : null,
    location: state.withLocation
      ? {
          name: state.location.trim(),
          address: {
            line1: state.line1.trim(),
            postalCode: state.postalCode.trim(),
            city: state.city.trim(),
            countryCode: state.countryCode.trim().toUpperCase(),
          },
        }
      : null,
    defaultLocale: state.locale,
    timeZone: state.timeZone,
    ...(requiresToken && { setupToken: state.setupToken.trim() }),
  };
}

export function SetupPage(props: { setup: SetupStatus }) {
  const { completeSetup } = useAuth();
  const [step, setStep] = useState(0);
  const [state, setState] = useState<WizardState>(INITIAL);
  const [localError, setLocalError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const zones = useMemo(() => timeZones(), []);

  const set =
    <K extends keyof WizardState>(key: K) =>
    (value: WizardState[K]) => {
      setState((current) => ({ ...current, [key]: value }));
    };
  const text = (key: keyof WizardState) => (event: { target: { value: string } }) => {
    setState((current) => ({ ...current, [key]: event.target.value }));
  };

  const issues = problemIssues(serverError);
  const fieldError = (key: keyof WizardState) =>
    issues.find((issue) => ISSUE_FIELDS[issue.path.join('.')] === key)?.message;

  const hints = passwordHints(state.password, [
    state.name,
    state.email,
    state.email.split('@')[0] ?? '',
  ]);
  const strength = passwordStrength(state.password);

  const goTo = (next: number) => {
    setStep(next);
    setLocalError(null);
    queueMicrotask(() => headingRef.current?.focus());
  };

  const validateStep = (): string | null => {
    if (step === 0) {
      if (hints.some((hint) => !hint.met)) return 'Choose a stronger password (see the hints).';
      if (state.password !== state.confirm) return 'The passwords do not match.';
    }
    return null;
  };

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    const problem = validateStep();
    if (problem) {
      setLocalError(problem);
      return;
    }
    if (step < STEPS.length - 1) {
      goTo(step + 1);
      return;
    }
    setBusy(true);
    setServerError(null);
    try {
      await completeSetup(toSetupInput(state, props.setup.requiresSetupToken));
    } catch (caught) {
      setServerError(caught);
      setBusy(false);
      const first = problemIssues(caught)[0];
      if (first) goTo(stepOfIssue(first));
      else if (caught instanceof OrvenApiError && caught.status === 401) goTo(3);
    }
  };

  const serverAlert = serverError !== null && (
    <Alert tone="error" title="Setup could not be completed">
      {describeError(serverError).split(' · ')[0]}
      {issues.length > 0 && (
        <ul className="issue-list">
          {issues.map((issue) => (
            <li key={issue.path.join('.') + issue.message}>
              <button
                type="button"
                className="link-button"
                onClick={() => goTo(stepOfIssue(issue))}
              >
                {STEPS[stepOfIssue(issue)]}
              </button>
              : {issue.path.join('.')} – {issue.message}
            </li>
          ))}
        </ul>
      )}
    </Alert>
  );

  return (
    <AuthLayout
      title="Set up OrvenCMS"
      description="Create the first administrator and your organization. This runs only once."
    >
      <ol className="stepper" aria-label="Setup progress">
        {STEPS.map((label, index) => (
          <li
            key={label}
            className={`stepper__step${index === step ? ' stepper__step--current' : ''}${index < step ? ' stepper__step--done' : ''}`}
            aria-current={index === step ? 'step' : undefined}
          >
            <span className="stepper__index">{index + 1}</span>
            {label}
          </li>
        ))}
      </ol>
      <form className="form" onSubmit={(event) => void submit(event)}>
        <h2 className="auth__step" tabIndex={-1} ref={headingRef}>
          Step {step + 1} of {STEPS.length}: {STEPS[step]}
        </h2>
        {serverAlert}
        {localError && <Alert tone="error">{localError}</Alert>}

        {step === 0 && (
          <>
            <Field label="Your name" required error={fieldError('name')}>
              <input
                className="input"
                required
                autoComplete="name"
                value={state.name}
                onChange={text('name')}
              />
            </Field>
            <Field label="Email" required error={fieldError('email')}>
              <input
                className="input"
                type="email"
                required
                autoComplete="username"
                value={state.email}
                onChange={text('email')}
              />
            </Field>
            <Field
              label="Password"
              required
              error={fieldError('password')}
              hint={
                <span aria-live="polite">
                  Strength: <strong>{strength}</strong>. A long passphrase works best.
                </span>
              }
            >
              <input
                className="input"
                type="password"
                required
                autoComplete="new-password"
                aria-describedby="password-hints"
                value={state.password}
                onChange={text('password')}
              />
            </Field>
            <ul id="password-hints" className="hint-list">
              {hints.map((hint) => (
                <li key={hint.label} className={hint.met ? 'hint-list__met' : undefined}>
                  <span aria-hidden="true">{hint.met ? '✓' : '○'}</span> {hint.label}
                  <span className="visually-hidden">{hint.met ? ' (met)' : ' (not met)'}</span>
                </li>
              ))}
            </ul>
            <Field
              label="Confirm password"
              required
              error={
                state.confirm !== '' && state.confirm !== state.password
                  ? 'The passwords do not match'
                  : undefined
              }
            >
              <input
                className="input"
                type="password"
                required
                autoComplete="new-password"
                value={state.confirm}
                onChange={text('confirm')}
              />
            </Field>
          </>
        )}

        {step === 1 && (
          <>
            <Field label="Organization name" required error={fieldError('organization')}>
              <input
                className="input"
                required
                value={state.organization}
                onChange={text('organization')}
              />
            </Field>
            <Field
              label="Organization slug"
              hint="Optional. Used in URLs; generated from the name when empty."
              error={fieldError('slug')}
            >
              <input
                className="input mono-input"
                value={state.slug}
                placeholder={slugify(state.organization)}
                pattern="[a-z0-9]+(-[a-z0-9]+)*"
                onChange={text('slug')}
              />
            </Field>
            <div className="form__row">
              <Field label="Default language" error={fieldError('locale')}>
                <select className="select" value={state.locale} onChange={text('locale')}>
                  {LOCALES.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label} ({value})
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Time zone" error={fieldError('timeZone')}>
                <select className="select" value={state.timeZone} onChange={text('timeZone')}>
                  {(zones.includes(state.timeZone) ? zones : [state.timeZone, ...zones]).map(
                    (zone) => (
                      <option key={zone} value={zone}>
                        {zone}
                      </option>
                    ),
                  )}
                </select>
              </Field>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <p className="muted">
              Optional. You can add brands and locations later on the Locations page.
            </p>
            <FieldGroup label="Brand">
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={state.withBrand}
                  onChange={(event) => set('withBrand')(event.target.checked)}
                />
                Create a first brand
              </label>
              {state.withBrand && (
                <Field label="Brand name" required error={fieldError('brand')}>
                  <input className="input" required value={state.brand} onChange={text('brand')} />
                </Field>
              )}
            </FieldGroup>
            <FieldGroup
              label="Location"
              hint={
                state.withLocation && !state.withBrand
                  ? 'Locations belong to a brand; one named after the organization is created.'
                  : undefined
              }
            >
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={state.withLocation}
                  onChange={(event) => set('withLocation')(event.target.checked)}
                />
                Add a first location
              </label>
              {state.withLocation && (
                <>
                  <Field label="Location name" required error={fieldError('location')}>
                    <input
                      className="input"
                      required
                      value={state.location}
                      onChange={text('location')}
                    />
                  </Field>
                  <Field label="Street address" required error={fieldError('line1')}>
                    <input
                      className="input"
                      required
                      autoComplete="address-line1"
                      value={state.line1}
                      onChange={text('line1')}
                    />
                  </Field>
                  <div className="form__row">
                    <Field label="Postal code" required error={fieldError('postalCode')}>
                      <input
                        className="input"
                        required
                        autoComplete="postal-code"
                        value={state.postalCode}
                        onChange={text('postalCode')}
                      />
                    </Field>
                    <Field label="City" required error={fieldError('city')}>
                      <input
                        className="input"
                        required
                        autoComplete="address-level2"
                        value={state.city}
                        onChange={text('city')}
                      />
                    </Field>
                  </div>
                  <Field
                    label="Country code"
                    required
                    hint="Two letters, e.g. DE"
                    error={fieldError('countryCode')}
                  >
                    <input
                      className="input"
                      required
                      minLength={2}
                      maxLength={2}
                      autoComplete="country"
                      value={state.countryCode}
                      onChange={text('countryCode')}
                    />
                  </Field>
                </>
              )}
            </FieldGroup>
          </>
        )}

        {step === 3 && (
          <>
            <dl className="summary">
              <dt>Administrator</dt>
              <dd>
                {state.name} ({state.email})
              </dd>
              <dt>Organization</dt>
              <dd>
                {state.organization}{' '}
                <span className="mono muted">{state.slug || slugify(state.organization)}</span>
              </dd>
              <dt>Language and time zone</dt>
              <dd>
                {state.locale} · {state.timeZone}
              </dd>
              <dt>Brand</dt>
              <dd>{state.withBrand ? state.brand : '—'}</dd>
              <dt>Location</dt>
              <dd>
                {state.withLocation
                  ? `${state.location}, ${state.line1}, ${state.postalCode} ${state.city}`
                  : '—'}
              </dd>
            </dl>
            {props.setup.requiresSetupToken && (
              <Field
                label="Setup token"
                required
                hint="The ORVEN_SETUP_TOKEN configured on the server."
                error={
                  fieldError('setupToken') ??
                  (serverError instanceof OrvenApiError && serverError.status === 401
                    ? serverError.message
                    : undefined)
                }
              >
                <input
                  className="input"
                  type="password"
                  required
                  autoComplete="off"
                  value={state.setupToken}
                  onChange={text('setupToken')}
                />
              </Field>
            )}
          </>
        )}

        <div className="form__actions">
          {step > 0 && (
            <Button variant="secondary" onClick={() => goTo(step - 1)} disabled={busy}>
              Back
            </Button>
          )}
          <Button type="submit" disabled={busy}>
            {step < STEPS.length - 1 ? 'Continue' : busy ? 'Setting up…' : 'Complete setup'}
          </Button>
        </div>
      </form>
    </AuthLayout>
  );
}

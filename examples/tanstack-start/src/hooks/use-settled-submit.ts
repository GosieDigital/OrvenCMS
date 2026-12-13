import { useRef } from 'react';

/** The parts of a TanStack Form instance this hook reads. */
interface ValidatingForm {
  readonly state: { readonly isFieldsValidating: boolean; readonly isValidating: boolean };
  readonly store: { subscribe: (listener: () => void) => { unsubscribe: () => void } };
}

/**
 * While an async validator is pending (a debounced slug check, say), TanStack Form reports
 * `canSubmit: false`, and the first `handleSubmit()` in that window returns without submitting
 * or reporting an error. Saving right after typing is common (Mod+S), so this waits for
 * validation to settle (at most 5 s) before submitting, and ignores repeat presses meanwhile.
 *
 * Used by both editors; the e2e suite covers the demo editor's case.
 */
export function useSettledSubmit<TMeta>(
  form: ValidatingForm,
  isSubmitting: boolean,
  handleSubmit: (meta: TMeta) => Promise<unknown>,
): (meta: TMeta) => void {
  const waiting = useRef(false);

  const settled = (): Promise<void> =>
    new Promise((resolve) => {
      const pending = () => form.state.isFieldsValidating || form.state.isValidating;
      if (!pending()) {
        resolve();
        return;
      }
      // Store subscriptions fire on the next change, not synchronously on subscribe.
      const subscription = form.store.subscribe(() => {
        if (!pending()) finish();
      });
      const timeout = window.setTimeout(finish, 5000);
      function finish() {
        window.clearTimeout(timeout);
        subscription.unsubscribe();
        resolve();
      }
    });

  return (meta: TMeta) => {
    if (isSubmitting || waiting.current) return;
    waiting.current = true;
    void settled()
      .finally(() => {
        waiting.current = false;
      })
      .then(() => handleSubmit(meta));
  };
}

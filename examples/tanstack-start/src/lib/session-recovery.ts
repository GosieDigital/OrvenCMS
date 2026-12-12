import type { SignInReason } from './orven';

/**
 * Lets a page with unsaved work take over a session-ended redirect (connected mode, Phase 3A.1,
 * F5). Without a handler, the router's cache handler sends the visitor to the sign-in page and
 * the unsaved text is lost. With one (the connected editor while it has changes), the editor
 * stays on screen and asks for the password in place; nothing is written to browser storage.
 * See docs/PHASE-3A-REMEDIATION.md, S4.
 *
 * One handler at a time: only one editor is mounted. Browser only.
 */
type RecoveryHandler = (reason: SignInReason) => void;

let handler: RecoveryHandler | null = null;

/** Registers the handler; returns the function that removes it (if it is still the current one). */
export function setSessionRecovery(next: RecoveryHandler): () => void {
  handler = next;
  return () => {
    if (handler === next) handler = null;
  };
}

/** Hands a session-ended redirect to the page. False when no page takes it. */
export function recoverSession(reason: SignInReason): boolean {
  if (typeof window === 'undefined' || handler === null) return false;
  handler(reason);
  return true;
}

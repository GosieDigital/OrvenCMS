import { describe, expect, it } from 'vitest';
import { isRedirect } from '@tanstack/react-router';
import { TabContextChangedError } from './client.server';
import { endSessionIfSignedOut } from './guard.server';

describe('endSessionIfSignedOut and a changed tab context', () => {
  it.each(['account', 'workspace'] as const)(
    'redirects a %s change to /session-changed without touching the session',
    (reason) => {
      // No request and no config here: ending the session would throw something else.
      let thrown: unknown;
      try {
        endSessionIfSignedOut(new TabContextChangedError(reason));
      } catch (error) {
        thrown = error;
      }
      expect(isRedirect(thrown)).toBe(true);
      expect((thrown as { options: unknown }).options).toMatchObject({
        to: '/session-changed',
        search: { reason },
      });
    },
  );

  it('lets other errors through', () => {
    expect(() => endSessionIfSignedOut(new Error('boom'))).not.toThrow();
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';

const load = async (inBrowser: boolean) => {
  vi.resetModules();
  if (inBrowser) vi.stubGlobal('window', {});
  return import('./session-recovery');
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('session recovery', () => {
  it('is not taken without a handler: the router goes to sign-in', async () => {
    const { recoverSession } = await load(true);
    expect(recoverSession('expired')).toBe(false);
  });

  it('hands the reason to the registered page until it unregisters', async () => {
    const { recoverSession, setSessionRecovery } = await load(true);
    const handler = vi.fn();
    const remove = setSessionRecovery(handler);
    expect(recoverSession('expired')).toBe(true);
    expect(handler).toHaveBeenCalledWith('expired');
    remove();
    expect(recoverSession('signed-out')).toBe(false);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('a stale unregister does not remove a newer handler', async () => {
    const { recoverSession, setSessionRecovery } = await load(true);
    const removeOld = setSessionRecovery(vi.fn());
    const current = vi.fn();
    setSessionRecovery(current);
    removeOld();
    expect(recoverSession('expired')).toBe(true);
    expect(current).toHaveBeenCalledOnce();
  });

  it('never recovers on the server', async () => {
    const { recoverSession, setSessionRecovery } = await load(false);
    setSessionRecovery(vi.fn());
    expect(recoverSession('expired')).toBe(false);
  });
});

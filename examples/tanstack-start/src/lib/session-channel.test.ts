import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionMessage } from './session-channel';

/** Each import is one tab: its own sender id. Node provides BroadcastChannel. */
const openTab = async () => {
  vi.resetModules();
  return import('./session-channel');
};

afterEach(() => {
  vi.unstubAllGlobals();
});

const nextMessage = (subscribe: (l: (m: SessionMessage) => void) => () => void) =>
  new Promise<SessionMessage>((resolve) => {
    const stop = subscribe((message) => {
      stop();
      resolve(message);
    });
  });

describe('session channel', () => {
  it('delivers sign-ins and sign-outs to other tabs, not to the sender', async () => {
    vi.stubGlobal('window', {});
    const sender = await openTab();
    const receiver = await openTab();
    const own = vi.fn();
    const stopOwn = sender.subscribeSession(own);
    const received = nextMessage(receiver.subscribeSession);
    sender.announceSession({ type: 'signed-in', userId: 'user-2' });
    await expect(received).resolves.toEqual({ type: 'signed-in', userId: 'user-2' });
    const signedOut = nextMessage(receiver.subscribeSession);
    sender.announceSession({ type: 'signed-out' });
    await expect(signedOut).resolves.toEqual({ type: 'signed-out' });
    stopOwn();
    expect(own).not.toHaveBeenCalled();
  });

  it('accepts only well-formed messages from another tab', async () => {
    const { parseEnvelope } = await openTab();
    expect(parseEnvelope({ sender: 'a', message: { type: 'signed-out' } }, 'b')).toEqual({
      type: 'signed-out',
    });
    for (const data of [
      null,
      'signed-out',
      { sender: 'b', message: { type: 'signed-out' } }, // own
      { message: { type: 'signed-out' } },
      { sender: 'a', message: { type: 'signed-in' } },
      { sender: 'a', message: { type: 'signed-in', userId: '' } },
      { sender: 'a', message: { type: 'signed-in', userId: 42 } },
      { sender: 'a', message: { type: 'other' } },
      { sender: 'a', message: null },
    ]) {
      expect(parseEnvelope(data, 'b')).toBeNull();
    }
    // Extra fields (a token, content) are never passed on.
    expect(
      parseEnvelope({ sender: 'a', message: { type: 'signed-in', userId: 'u', token: 'x' } }, 'b'),
    ).toEqual({ type: 'signed-in', userId: 'u' });
  });

  it('does nothing outside a browser', async () => {
    const channel = await openTab();
    expect(() => channel.announceSession({ type: 'signed-out' })).not.toThrow();
    expect(channel.subscribeSession(() => {})).toBeTypeOf('function');
  });
});

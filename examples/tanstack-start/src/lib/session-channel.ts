/**
 * Tells the other tabs of this browser that the OrvenCMS session changed (connected mode,
 * Phase 3A.1, docs/ADR-0003-PER-TAB-CONTEXT.md). Cookies are shared by all tabs, so a sign-in or
 * sign-out in one tab changes the session of every tab; this lets the others react at once
 * instead of on their next request.
 *
 * This is a convenience, not the security boundary. The server refuses a request whose tab
 * shows another user than the session (`TabContextChangedError`), whether or not a message
 * arrived. Messages carry no token and no content: only the kind of change and the user's id,
 * which the shell already shows to the page.
 */

import { z } from 'zod';

const CHANNEL_NAME = 'orven-showcase-session';

export type SessionMessage = { type: 'signed-in'; userId: string } | { type: 'signed-out' };

interface Envelope {
  sender: string;
  message: SessionMessage;
}

/** Identifies this tab's messages, so a tab ignores its own (BroadcastChannel delivers them). */
const TAB_ID =
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2);

const supported = () => typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined';

export function announceSession(message: SessionMessage): void {
  if (!supported()) return;
  const channel = new BroadcastChannel(CHANNEL_NAME);
  channel.postMessage({ sender: TAB_ID, message } satisfies Envelope);
  channel.close();
}

/** Calls `listener` for messages from other tabs. Returns the unsubscribe function. */
export function subscribeSession(listener: (message: SessionMessage) => void): () => void {
  if (!supported()) return () => {};
  const channel = new BroadcastChannel(CHANNEL_NAME);
  channel.onmessage = (event: MessageEvent<unknown>) => {
    const message = parseEnvelope(event.data, TAB_ID);
    if (message) listener(message);
  };
  return () => channel.close();
}

const envelopeSchema = z.object({
  sender: z.string(),
  message: z.discriminatedUnion('type', [
    z.object({ type: z.literal('signed-in'), userId: z.string().min(1) }),
    z.object({ type: z.literal('signed-out') }),
  ]),
});

/** Accepts only well-formed messages from another tab; drops any extra field. For tests too. */
export function parseEnvelope(data: unknown, ownSender: string): SessionMessage | null {
  const parsed = envelopeSchema.safeParse(data);
  if (!parsed.success || parsed.data.sender === ownSender) return null;
  return parsed.data.message;
}

import type { Logger } from '@orven/logger';

export type EventMap = Record<string, unknown>;

export type EventHandler<TPayload> = (payload: TPayload) => void | Promise<void>;

export interface EventBus<TEvents extends EventMap> {
  /** Subscribes to an event. Returns a function that removes the subscription. */
  on<TType extends keyof TEvents & string>(
    type: TType,
    handler: EventHandler<TEvents[TType]>,
  ): () => void;
  /**
   * Delivers an event to all subscribers sequentially, in subscription order.
   * Subscriber failures never abort delivery to other subscribers; they are
   * logged and reported through the returned result.
   */
  emit<TType extends keyof TEvents & string>(
    type: TType,
    payload: TEvents[TType],
  ): Promise<EmitResult>;
  listenerCount(type: keyof TEvents & string): number;
}

export interface EmitResult {
  delivered: number;
  failures: { error: unknown }[];
}

export function createEventBus<TEvents extends EventMap>(options: {
  logger: Logger;
}): EventBus<TEvents> {
  const handlers = new Map<string, Set<EventHandler<never>>>();

  return {
    on(type, handler) {
      let set = handlers.get(type);
      if (!set) {
        set = new Set();
        handlers.set(type, set);
      }
      const entry = handler as EventHandler<never>;
      set.add(entry);
      return () => {
        set.delete(entry);
      };
    },
    async emit(type, payload) {
      const set = handlers.get(type);
      const result: EmitResult = { delivered: 0, failures: [] };
      if (!set) return result;
      for (const handler of [...set]) {
        try {
          await (handler as EventHandler<TEvents[typeof type]>)(payload);
          result.delivered += 1;
        } catch (error) {
          result.failures.push({ error });
          options.logger.error('Event subscriber failed', { event: type, err: error });
        }
      }
      return result;
    },
    listenerCount(type) {
      return handlers.get(type)?.size ?? 0;
    },
  };
}

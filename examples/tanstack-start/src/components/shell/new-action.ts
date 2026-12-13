import { useEffect, useRef } from 'react';

/**
 * Mod+N is one binding with a context-dependent meaning: on Categories it creates a category,
 * on Collections a collection, everywhere else a content entry. Pages register an override
 * while they are mounted; the shell's single Mod+N handler runs the newest one. Keeping one
 * registration avoids two handlers fighting over the same chord.
 */
type NewAction = { run: () => void; enabled: () => boolean };

const stack: NewAction[] = [];

export function useNewActionOverride(run: () => void, enabled = true) {
  const latest = useRef({ run, enabled });
  latest.current = { run, enabled };
  useEffect(() => {
    const action: NewAction = {
      run: () => latest.current.run(),
      enabled: () => latest.current.enabled,
    };
    stack.push(action);
    return () => {
      const index = stack.indexOf(action);
      if (index !== -1) stack.splice(index, 1);
    };
  }, []);
}

/** Runs the newest enabled page override. Returns false when no page claimed Mod+N. */
export function runNewActionOverride(): boolean {
  for (let i = stack.length - 1; i >= 0; i--) {
    const action = stack[i];
    if (action?.enabled()) {
      action.run();
      return true;
    }
  }
  return false;
}

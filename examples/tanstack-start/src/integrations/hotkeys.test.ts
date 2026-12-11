import { describe, expect, it } from 'vitest';
import { findAppHotkeyConflicts } from '@tanstack/react-hotkeys';
import { appHotkeys } from './hotkeys';

describe('app hotkey catalog', () => {
  it('declares no conflicting hotkeys on any platform', () => {
    expect(findAppHotkeyConflicts(appHotkeys)).toEqual([]);
  });

  it('gives every hotkey a name and a group for the cheat sheet', () => {
    for (const hotkey of Object.values(appHotkeys)) {
      expect(hotkey.meta?.name).toBeTruthy();
      expect(hotkey.meta?.group).toBeTruthy();
    }
  });
});

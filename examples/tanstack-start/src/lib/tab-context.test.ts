import { afterEach, describe, expect, it, vi } from 'vitest';

const ORG_A = '01a00000-0000-7000-8000-00000000000a';
const ORG_B = '01a00000-0000-7000-8000-00000000000b';
const USER = '01b00000-0000-7000-8000-0000000000a1';

/** A fresh module per test: its state is per browser tab. */
const load = async (inBrowser: boolean) => {
  vi.resetModules();
  if (inBrowser) vi.stubGlobal('window', {});
  return import('./tab-context');
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('tab context', () => {
  it('sends no headers before the first shell', async () => {
    const tab = await load(true);
    expect(tab.tabContextHeaders()).toEqual({});
    expect(tab.getTabContext()).toBeNull();
  });

  it('pins the first context and ignores later shells', async () => {
    const tab = await load(true);
    tab.pinTabContext({ organizationId: ORG_A, userId: USER });
    // Another tab switched the cookie to ORG_B; a refetched shell must not move this tab.
    tab.pinTabContext({ organizationId: ORG_B, userId: USER });
    expect(tab.tabContextHeaders()).toEqual({
      [tab.TAB_ORGANIZATION_HEADER]: ORG_A,
      [tab.TAB_USER_HEADER]: USER,
    });
  });

  it('moves only through this tab’s own switcher, and forgets on clear', async () => {
    const tab = await load(true);
    tab.setTabOrganization(ORG_B);
    expect(tab.getTabContext()).toBeNull();
    tab.pinTabContext({ organizationId: ORG_A, userId: USER });
    tab.setTabOrganization(ORG_B);
    expect(tab.getTabContext()).toEqual({ organizationId: ORG_B, userId: USER });
    tab.clearTabContext();
    expect(tab.tabContextHeaders()).toEqual({});
    tab.pinTabContext({ organizationId: ORG_A, userId: USER });
    expect(tab.getTabContext()?.organizationId).toBe(ORG_A);
  });

  it('never keeps state on the server, where the module is shared by all requests', async () => {
    const tab = await load(false);
    tab.pinTabContext({ organizationId: ORG_A, userId: USER });
    expect(tab.getTabContext()).toBeNull();
    expect(tab.tabContextHeaders()).toEqual({});
  });
});

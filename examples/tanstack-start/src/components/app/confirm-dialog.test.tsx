// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfirmDialog } from './confirm-dialog';

function Harness({ onConfirm }: { onConfirm: () => Promise<void> }) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <p>{open ? 'open' : 'closed'}</p>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Delete entry?"
        description="This can't be undone."
        confirmLabel="Delete"
        onConfirm={onConfirm}
      />
    </>
  );
}

// ui-sdk renders dialogs as native popovers. jsdom does not implement :popover-open, so it
// reports the open content as hidden; query with `hidden: true`. Playwright covers real
// visibility and focus in the e2e suite.
const byRole = { hidden: true } as const;

describe('ConfirmDialog', () => {
  it('runs the action and closes when it resolves', async () => {
    const user = userEvent.setup();
    let resolve: () => void = () => {};
    const onConfirm = vi.fn(() => new Promise<void>((r) => (resolve = r)));
    render(<Harness onConfirm={onConfirm} />);

    await user.click(screen.getByRole('button', { ...byRole, name: 'Delete' }));
    expect(onConfirm).toHaveBeenCalledOnce();
    // Busy while the action runs: both buttons are disabled and the dialog stays open.
    expect(screen.getByRole('button', { ...byRole, name: 'Cancel' }).hasAttribute('disabled')).toBe(
      true,
    );
    expect(screen.getByText('open')).toBeTruthy();

    resolve();
    await waitFor(() => expect(screen.getByText('closed')).toBeTruthy());
  });
});

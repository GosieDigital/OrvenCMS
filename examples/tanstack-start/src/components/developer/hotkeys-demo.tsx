import { useHeldKeys, useHotkeyRegistrations } from '@tanstack/react-hotkeys';
import { Link } from '@tanstack/react-router';
import { Kbd } from '@/components/ui/kbd';
import { HotkeyKeys } from '@/components/app/hotkey-kbd';
import { formatNumber } from '@/lib/format';

/**
 * Live view of the TanStack Hotkeys manager: the keys held right now, and every registration
 * on this page with its status, trigger count and sequence progress.
 */
export function HotkeysDemo() {
  const held = useHeldKeys();
  const registrations = useHotkeyRegistrations();
  return (
    <div className="flex flex-col gap-5">
      <div
        className="flex min-h-16 flex-wrap items-center gap-2 border border-dashed border-border p-4"
        aria-live="polite"
      >
        <span className="mr-2 text-sm text-muted-foreground">Held keys:</span>
        {held.length > 0 ? (
          held.map((key) => (
            <Kbd key={key} className="font-mono">
              {key}
            </Kbd>
          ))
        ) : (
          <span className="text-sm text-muted-foreground">
            Press and hold any keys. Try G, then D to see a sequence.
          </span>
        )}
      </div>
      <div className="max-h-[26rem] overflow-auto border-y border-border">
        <table className="w-full text-sm">
          <caption className="sr-only">Hotkey registrations</caption>
          <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 text-left font-medium">
                Hotkey
              </th>
              <th scope="col" className="px-3 py-2 text-left font-medium">
                Name
              </th>
              <th scope="col" className="px-3 py-2 text-left font-medium">
                Status
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                Fired
              </th>
              <th scope="col" className="px-3 py-2 text-left font-medium">
                Progress
              </th>
            </tr>
          </thead>
          <tbody>
            {registrations.map((reg) => (
              <tr key={reg.id} className="border-t border-border">
                <td className="px-3 py-1.5">
                  <HotkeyKeys hotkey={reg.hotkey} />
                </td>
                <td className="px-3 py-1.5">
                  {reg.options.meta?.name ?? <span className="text-muted-foreground">—</span>}
                  {reg.alternateOf ? (
                    <span className="ml-1 text-xs text-muted-foreground">(alternate)</span>
                  ) : null}
                </td>
                <td className="px-3 py-1.5 text-xs text-muted-foreground">{reg.status}</td>
                <td className="num px-3 py-1.5 text-right text-xs">
                  {formatNumber(reg.triggerCount)}
                </td>
                <td className="px-3 py-1.5 text-xs text-muted-foreground">
                  {reg.kind === 'sequence' && reg.matchedStepCount > 0
                    ? `${reg.matchedStepCount} of ${reg.parsedSequence.length} steps`
                    : ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-sm text-muted-foreground">
        Bindings come from one typed catalog. Rebind them in{' '}
        <Link to="/settings" hash="shortcuts" className="underline">
          Settings
        </Link>
        ; the table updates at once.
      </p>
    </div>
  );
}

import { useState } from 'react';
import { CheckIcon, PlusIcon, XIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

export function TagPicker({
  id,
  value,
  options,
  onChange,
  max = 12,
}: {
  id: string;
  value: string[];
  options: { id: string; name: string }[];
  onChange: (next: string[]) => void;
  max?: number;
}) {
  const [filter, setFilter] = useState('');
  const byId = new Map(options.map((o) => [o.id, o.name]));
  const selected = new Set(value);
  const visible = options.filter((o) => o.name.toLowerCase().includes(filter.trim().toLowerCase()));

  const toggle = (tagId: string) => {
    if (selected.has(tagId)) onChange(value.filter((v) => v !== tagId));
    else if (value.length < max) onChange([...value, tagId]);
  };

  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-wrap gap-1.5" aria-label="Selected tags">
        {value.map((tagId) => (
          <li key={tagId}>
            <span className="inline-flex items-center gap-1 border border-border bg-muted/50 py-0.5 pr-0.5 pl-2 text-xs">
              {byId.get(tagId) ?? 'Unknown tag'}
              <button
                type="button"
                className="p-0.5 text-muted-foreground hover:text-foreground"
                aria-label={`Remove tag ${byId.get(tagId) ?? ''}`}
                onClick={() => toggle(tagId)}
              >
                <XIcon className="size-3" />
              </button>
            </span>
          </li>
        ))}
        {value.length === 0 ? (
          <li className="text-xs text-muted-foreground">No tags yet.</li>
        ) : null}
      </ul>
      <Popover>
        <PopoverTrigger
          render={
            <Button id={id} type="button" variant="outline" size="sm" className="self-start">
              <PlusIcon data-icon="inline-start" />
              Add tags
            </Button>
          }
        />
        <PopoverContent align="start" className="w-64 p-0">
          <div className="border-b border-border p-2">
            <Input
              autoFocus
              value={filter}
              placeholder="Filter tags…"
              aria-label="Filter tags"
              onChange={(event) => setFilter(event.target.value)}
            />
          </div>
          <ul className="max-h-64 overflow-y-auto p-1" role="listbox" aria-multiselectable="true">
            {visible.map((tag) => {
              const isSelected = selected.has(tag.id);
              const disabled = !isSelected && value.length >= max;
              return (
                <li key={tag.id} role="option" aria-selected={isSelected}>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => toggle(tag.id)}
                    className={cn(
                      'flex w-full items-center justify-between px-2 py-1.5 text-left text-sm hover:bg-muted disabled:opacity-50',
                    )}
                  >
                    {tag.name}
                    {isSelected ? <CheckIcon className="size-3.5" aria-hidden /> : null}
                  </button>
                </li>
              );
            })}
            {visible.length === 0 ? (
              <li className="px-2 py-3 text-center text-sm text-muted-foreground">
                No tags match.
              </li>
            ) : null}
          </ul>
          <p className="border-t border-border px-3 py-1.5 text-xs text-muted-foreground">
            <span className="num">{value.length}</span> of <span className="num">{max}</span> tags
          </p>
        </PopoverContent>
      </Popover>
    </div>
  );
}

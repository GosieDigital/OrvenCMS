import { ChevronDownIcon, XIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { SimpleSelect } from '@/components/app/simple-select';
import {
  CONTENT_STATUSES,
  CONTENT_STATUS_LABELS,
  CONTENT_TYPES,
  CONTENT_TYPE_LABELS,
} from '@/lib/domain';
import type { ContentListSearch } from '@/lib/domain';
import type { LookupData } from '@/lib/types';

type FilterPatch = Partial<
  Pick<ContentListSearch, 'status' | 'type' | 'author' | 'category' | 'tag' | 'from' | 'to'>
>;

export function MultiFilter<T extends string>({
  label,
  values,
  options,
  labels,
  onChange,
}: {
  label: string;
  values: readonly T[] | undefined;
  options: readonly T[];
  labels: Record<T, string>;
  onChange: (next: T[] | undefined) => void;
}) {
  const selected = new Set(values ?? []);
  const summary =
    selected.size === 0
      ? label
      : selected.size === 1
        ? `${label}: ${labels[[...selected][0] as T]}`
        : `${label}: ${selected.size}`;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button variant={selected.size > 0 ? 'secondary' : 'outline'} size="sm">
            {summary}
            <ChevronDownIcon data-icon="inline-end" />
          </Button>
        }
      />
      <DropdownMenuContent className="w-48">
        <DropdownMenuGroup>
          <DropdownMenuLabel>{label}</DropdownMenuLabel>
          {options.map((option) => (
            <DropdownMenuCheckboxItem
              key={option}
              checked={selected.has(option)}
              onCheckedChange={(checked) => {
                const next = new Set(selected);
                if (checked) next.add(option);
                else next.delete(option);
                onChange(next.size > 0 ? options.filter((o) => next.has(o)) : undefined);
              }}
            >
              {labels[option]}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function hasActiveFilters(search: ContentListSearch): boolean {
  return Boolean(
    search.q ||
    search.status?.length ||
    search.type?.length ||
    search.author ||
    search.category ||
    search.tag ||
    search.from ||
    search.to,
  );
}

export function ContentFilters({
  search,
  lookups,
  onChange,
  onClear,
}: {
  search: ContentListSearch;
  lookups: LookupData | undefined;
  onChange: (patch: FilterPatch) => void;
  onClear: () => void;
}) {
  const authorOptions = (lookups?.authors ?? []).map((a) => ({ value: a.id, label: a.name }));
  const categoryOptions = (lookups?.categories ?? []).map((c) => ({ value: c.id, label: c.name }));
  const tagName = search.tag ? lookups?.tags.find((t) => t.id === search.tag)?.name : undefined;

  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filters">
      <MultiFilter
        label="Status"
        values={search.status}
        options={CONTENT_STATUSES}
        labels={CONTENT_STATUS_LABELS}
        onChange={(status) => onChange({ status })}
      />
      <MultiFilter
        label="Type"
        values={search.type}
        options={CONTENT_TYPES}
        labels={CONTENT_TYPE_LABELS}
        onChange={(type) => onChange({ type })}
      />
      <SimpleSelect
        size="sm"
        ariaLabel="Author"
        placeholder="Any author"
        className="w-40"
        value={search.author ?? null}
        options={[{ value: '', label: 'Any author' }, ...authorOptions]}
        onChange={(author) => onChange({ author: author || undefined })}
      />
      <SimpleSelect
        size="sm"
        ariaLabel="Category"
        placeholder="Any category"
        className="w-40"
        value={search.category ?? null}
        options={[{ value: '', label: 'Any category' }, ...categoryOptions]}
        onChange={(category) => onChange({ category: category || undefined })}
      />
      <div className="flex items-center gap-1.5 text-sm">
        <label htmlFor="filter-from" className="text-muted-foreground">
          Updated
        </label>
        <Input
          id="filter-from"
          type="date"
          aria-label="Updated on or after"
          className="h-7 w-36 text-xs"
          value={search.from ?? ''}
          max={search.to}
          onChange={(event) => onChange({ from: event.target.value || undefined })}
        />
        <span aria-hidden className="text-muted-foreground">
          –
        </span>
        <Input
          type="date"
          aria-label="Updated on or before"
          className="h-7 w-36 text-xs"
          value={search.to ?? ''}
          min={search.from}
          onChange={(event) => onChange({ to: event.target.value || undefined })}
        />
      </div>
      {tagName ? (
        <Button variant="secondary" size="sm" onClick={() => onChange({ tag: undefined })}>
          Tag: {tagName}
          <XIcon data-icon="inline-end" aria-label="Remove tag filter" />
        </Button>
      ) : null}
      {hasActiveFilters(search) ? (
        <Button variant="ghost" size="sm" onClick={onClear}>
          Clear all
        </Button>
      ) : null}
    </div>
  );
}

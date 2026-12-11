import { useId, useState } from 'react';
import { moveItem } from '../../lib/content';
import { useReferenceOptions } from '../../lib/content-data';
import { describeError } from '../../lib/api';
import { Button } from '../ui';

interface Reference {
  id: string;
}

function asReferences(value: unknown): Reference[] {
  if (Array.isArray(value)) {
    return value.filter(
      (item): item is Reference =>
        item !== null && typeof item === 'object' && typeof (item as Reference).id === 'string',
    );
  }
  if (value !== null && typeof value === 'object' && typeof (value as Reference).id === 'string') {
    return [value as Reference];
  }
  return [];
}

const TARGET_NOUNS: Record<string, string> = {
  dish: 'dish',
  location: 'location',
  brand: 'brand',
  entry: 'entry',
};

/**
 * Picker for relationship fields (dish, location, brand, entry). Options come
 * from the API, so editors only see records the server lets them read.
 */
export function ReferencePicker(props: {
  label: string;
  organizationId: string;
  target: string;
  contentTypes?: readonly string[] | undefined;
  multiple: boolean;
  maxItems?: number | undefined;
  value: unknown;
  onChange: (value: Reference | Reference[] | undefined) => void;
  disabled?: boolean;
  required?: boolean;
}) {
  const {
    data: options,
    error,
    loading,
  } = useReferenceOptions(props.organizationId, props.target, props.contentTypes);
  const [pending, setPending] = useState('');
  const selectId = useId();
  const disabled = props.disabled === true;
  const selected = asReferences(props.value);
  const noun = TARGET_NOUNS[props.target] ?? props.target;
  const labelOf = (id: string) => {
    const option = options?.find((candidate) => candidate.id === id);
    if (!option) return loading ? '…' : `Unavailable ${noun} (${id.slice(0, 8)})`;
    return option.detail ? `${option.label} (${option.detail})` : option.label;
  };

  if (error !== undefined) return <p className="field__error">{describeError(error)}</p>;

  if (!props.multiple) {
    const current = selected[0]?.id ?? '';
    const known = options?.some((option) => option.id === current) ?? false;
    return (
      <select
        className="select"
        aria-label={props.label}
        value={current}
        disabled={disabled || loading}
        onChange={(event) =>
          props.onChange(event.target.value === '' ? undefined : { id: event.target.value })
        }
      >
        <option value="">{loading ? 'Loading…' : `— No ${noun} —`}</option>
        {current !== '' && !known && <option value={current}>{labelOf(current)}</option>}
        {(options ?? []).map((option) => (
          <option key={option.id} value={option.id}>
            {option.detail ? `${option.label} (${option.detail})` : option.label}
          </option>
        ))}
      </select>
    );
  }

  const available = (options ?? []).filter(
    (option) => !selected.some((reference) => reference.id === option.id),
  );
  const full = props.maxItems !== undefined && selected.length >= props.maxItems;
  const update = (next: Reference[]) => props.onChange(next.length === 0 ? undefined : next);

  return (
    <div className="reference-list">
      {selected.length === 0 ? (
        <p className="muted reference-list__empty">No {noun} selected.</p>
      ) : (
        <ol className="reference-list__items">
          {selected.map((reference, index) => (
            <li key={reference.id} className="reference-list__item">
              <span>{labelOf(reference.id)}</span>
              <span className="reference-list__actions">
                <Button
                  variant="ghost"
                  size="small"
                  aria-label={`Move ${labelOf(reference.id)} up`}
                  disabled={disabled || index === 0}
                  onClick={() => update(moveItem(selected, index, index - 1))}
                >
                  ↑
                </Button>
                <Button
                  variant="ghost"
                  size="small"
                  aria-label={`Move ${labelOf(reference.id)} down`}
                  disabled={disabled || index === selected.length - 1}
                  onClick={() => update(moveItem(selected, index, index + 1))}
                >
                  ↓
                </Button>
                <Button
                  variant="ghost"
                  size="small"
                  aria-label={`Remove ${labelOf(reference.id)}`}
                  disabled={props.disabled}
                  onClick={() => update(selected.filter((item) => item.id !== reference.id))}
                >
                  ×
                </Button>
              </span>
            </li>
          ))}
        </ol>
      )}
      <div className="reference-list__add">
        <select
          id={selectId}
          className="select"
          aria-label={`Add ${noun} to ${props.label}`}
          value={pending}
          disabled={disabled || loading || full || available.length === 0}
          onChange={(event) => setPending(event.target.value)}
        >
          <option value="">
            {loading
              ? 'Loading…'
              : full
                ? `Maximum of ${String(props.maxItems)} reached`
                : available.length === 0
                  ? `No more ${noun} options`
                  : `Choose a ${noun}…`}
          </option>
          {available.map((option) => (
            <option key={option.id} value={option.id}>
              {option.detail ? `${option.label} (${option.detail})` : option.label}
            </option>
          ))}
        </select>
        <Button
          variant="secondary"
          disabled={disabled || pending === ''}
          onClick={() => {
            update([...selected, { id: pending }]);
            setPending('');
          }}
        >
          Add
        </Button>
      </div>
    </div>
  );
}

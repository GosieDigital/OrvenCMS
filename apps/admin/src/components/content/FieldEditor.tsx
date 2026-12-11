import type {
  ContentSchemaDto,
  FieldDefinitionDto,
  JsonObject,
  TemplateDefinitionDto,
} from '@orven/sdk';
import { useState } from 'react';
import type { FieldIssue } from '../../lib/api';
import {
  conditionHolds,
  defaultsFor,
  editableFields,
  fieldHint,
  fieldLabel,
  moveItem,
  selectOptions,
  type MediaScope,
} from '../../lib/content';
import { Button, Field, FieldGroup } from '../ui';
import { DynamicZoneEditor } from './DynamicZoneEditor';
import { MediaPicker } from './MediaPicker';
import { ReferencePicker } from './ReferencePicker';
import { RichTextEditor } from './RichTextEditor';

export type Path = (string | number)[];

/** Everything a field editor needs besides its own value. */
export interface EditorContext {
  schema: ContentSchemaDto;
  organizationId: string;
  /** Server-reported permissions (UI only). */
  can: (permission: string) => boolean;
  /** Template of the entry (governs its dynamic zone). */
  template: TemplateDefinitionDto | undefined;
  /** Validation issues from the last save or publish, with paths into the entry data. */
  issues: readonly FieldIssue[];
  /** Scope of the edited entry: media uploaded from the editor belongs to it. */
  scope?: MediaScope | undefined;
}

const samePath = (left: readonly (string | number)[], right: readonly (string | number)[]) =>
  left.length === right.length && left.every((segment, index) => segment === right[index]);

export function issuesAt(context: EditorContext, path: Path): string | undefined {
  const messages = context.issues
    .filter((issue) => samePath(issue.path, path))
    .map((issue) => issue.message);
  return messages.length > 0 ? messages.join('; ') : undefined;
}

function asObject(value: unknown): JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonObject)
    : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** Sets or removes (undefined) one key, keeping the object otherwise unchanged. */
export function withValue(object: JsonObject, key: string, value: unknown): JsonObject {
  // Keeps key order stable, so "unsaved changes" detection is not fooled by reordering.
  const entries = Object.entries(object);
  const index = entries.findIndex(([name]) => name === key);
  if (value === undefined) {
    if (index >= 0) entries.splice(index, 1);
  } else if (index >= 0) {
    entries[index] = [key, value as JsonObject[string]];
  } else {
    entries.push([key, value as JsonObject[string]]);
  }
  return Object.fromEntries<JsonObject[string]>(entries);
}

/** Renders the visible fields of an object (entry data, block data, component, group). */
export function FieldsEditor(props: {
  fields: readonly FieldDefinitionDto[];
  value: JsonObject;
  onChange: (value: JsonObject) => void;
  context: EditorContext;
  path: Path;
  disabled?: boolean;
}) {
  return (
    <div className="fields">
      {editableFields(props.fields).map((field) => {
        if (!conditionHolds(field.condition, props.value)) return null;
        return (
          <FieldEditor
            key={field.name}
            field={field}
            value={props.value[field.name]}
            onChange={(next) => props.onChange(withValue(props.value, field.name, next))}
            context={props.context}
            path={[...props.path, field.name]}
            disabled={props.disabled}
          />
        );
      })}
    </div>
  );
}

const num = (value: unknown) => (typeof value === 'number' ? value : undefined);
const str = (value: unknown) => (typeof value === 'string' ? value : '');

/** ISO timestamp → value for <input type="datetime-local"> (local time). */
export function toLocalDateTime(iso: unknown): string {
  if (typeof iso !== 'string' || iso === '') return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

export function fromLocalDateTime(local: string): string | undefined {
  if (local === '') return undefined;
  const date = new Date(local);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function JsonInput(props: {
  label: string;
  value: unknown;
  onChange: (value: unknown) => void;
  disabled?: boolean | undefined;
}) {
  const [text, setText] = useState(() =>
    props.value === undefined ? '' : JSON.stringify(props.value, null, 2),
  );
  const [invalid, setInvalid] = useState(false);
  return (
    <>
      <textarea
        className="textarea mono"
        aria-label={props.label}
        aria-invalid={invalid}
        spellCheck={false}
        value={text}
        disabled={props.disabled}
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          if (next.trim() === '') {
            setInvalid(false);
            props.onChange(undefined);
            return;
          }
          try {
            props.onChange(JSON.parse(next));
            setInvalid(false);
          } catch {
            setInvalid(true);
          }
        }}
      />
      {invalid && (
        <span className="field__error">Not valid JSON yet – the last valid value is kept.</span>
      )}
    </>
  );
}

/** A repeatable list of objects with the same fields (array fields, repeatable components). */
function ObjectList(props: {
  label: string;
  itemLabel: string;
  fields: readonly FieldDefinitionDto[];
  value: unknown;
  onChange: (value: unknown) => void;
  context: EditorContext;
  path: Path;
  maxItems: number | undefined;
  error: string | undefined;
  hint: string | undefined;
  disabled?: boolean | undefined;
}) {
  const items = asArray(props.value).map(asObject);
  const disabled = props.disabled === true;
  const update = (next: JsonObject[]) => props.onChange(next.length === 0 ? undefined : next);
  const full = props.maxItems !== undefined && items.length >= props.maxItems;
  return (
    <FieldGroup label={props.label} hint={props.hint} error={props.error}>
      {items.length === 0 && <p className="muted">No items yet.</p>}
      <ol className="object-list">
        {items.map((item, index) => {
          const name = `${props.itemLabel} ${String(index + 1)}`;
          return (
            <li key={index} className="object-list__item">
              <div className="object-list__header">
                <strong>{name}</strong>
                <span>
                  <Button
                    variant="ghost"
                    size="small"
                    aria-label={`Move ${name} up`}
                    disabled={disabled || index === 0}
                    onClick={() => update(moveItem(items, index, index - 1))}
                  >
                    ↑
                  </Button>
                  <Button
                    variant="ghost"
                    size="small"
                    aria-label={`Move ${name} down`}
                    disabled={disabled || index === items.length - 1}
                    onClick={() => update(moveItem(items, index, index + 1))}
                  >
                    ↓
                  </Button>
                  <Button
                    variant="ghost"
                    size="small"
                    aria-label={`Remove ${name}`}
                    disabled={props.disabled}
                    onClick={() => update(items.filter((_, position) => position !== index))}
                  >
                    ×
                  </Button>
                </span>
              </div>
              <FieldsEditor
                fields={props.fields}
                value={item}
                onChange={(next) =>
                  update(
                    items.map((candidate, position) => (position === index ? next : candidate)),
                  )
                }
                context={props.context}
                path={[...props.path, index]}
                disabled={props.disabled}
              />
            </li>
          );
        })}
      </ol>
      <Button
        variant="secondary"
        size="small"
        disabled={disabled || full}
        onClick={() => update([...items, defaultsFor(props.fields)])}
      >
        + Add {props.itemLabel.toLowerCase()}
      </Button>
    </FieldGroup>
  );
}

/** One field, rendered by its type from the server's field definition. */
export function FieldEditor(props: {
  field: FieldDefinitionDto;
  value: unknown;
  onChange: (value: unknown) => void;
  context: EditorContext;
  path: Path;
  disabled?: boolean | undefined;
  /** Render a single component's fields even when it has no value yet (e.g. SEO). */
  expanded?: boolean;
}) {
  const { field, value, onChange, context, path } = props;
  const label = fieldLabel(field);
  const required = field.required === true;
  const access = field.access as { update?: string } | undefined;
  const disabled =
    props.disabled === true ||
    field.readOnly === true ||
    (access?.update !== undefined && !context.can(access.update));
  const error = issuesAt(context, path);
  const hint = fieldHint(field);
  const maxLength = num(field.maxLength);
  const text = (event: { target: { value: string } }) =>
    onChange(event.target.value === '' ? undefined : event.target.value);

  switch (field.type) {
    case 'text':
    case 'email':
    case 'url':
    case 'slug':
      return (
        <Field label={label} required={required} hint={hint} error={error}>
          <input
            className={`input${field.type === 'slug' ? ' mono-input' : ''}`}
            type={field.type === 'email' ? 'email' : 'text'}
            inputMode={field.type === 'url' ? 'url' : undefined}
            maxLength={maxLength}
            value={str(value)}
            disabled={disabled}
            aria-invalid={error !== undefined}
            onChange={text}
          />
        </Field>
      );
    case 'textarea':
      return (
        <Field label={label} required={required} hint={hint} error={error}>
          <textarea
            className="textarea"
            maxLength={maxLength}
            value={str(value)}
            disabled={disabled}
            aria-invalid={error !== undefined}
            onChange={text}
          />
        </Field>
      );
    case 'number':
      return (
        <Field label={label} required={required} hint={hint} error={error}>
          <input
            className="input"
            type="number"
            step={field.integer === true ? 1 : 'any'}
            min={num(field.min)}
            max={num(field.max)}
            value={typeof value === 'number' ? String(value) : ''}
            disabled={disabled}
            aria-invalid={error !== undefined}
            onChange={(event) => {
              const parsed = event.target.valueAsNumber;
              onChange(Number.isNaN(parsed) ? undefined : parsed);
            }}
          />
        </Field>
      );
    case 'decimal':
      return (
        <Field label={label} required={required} hint={hint ?? 'e.g. 12.50'} error={error}>
          <input
            className="input"
            inputMode="decimal"
            value={str(value)}
            disabled={disabled}
            aria-invalid={error !== undefined}
            onChange={(event) => onChange(event.target.value.replace(',', '.') || undefined)}
          />
        </Field>
      );
    case 'boolean':
      return (
        <div className="field">
          <label className="checkbox">
            <input
              type="checkbox"
              checked={value === true}
              disabled={disabled}
              onChange={(event) => onChange(event.target.checked)}
            />
            {label}
          </label>
          {hint && <span className="field__hint">{hint}</span>}
          {error && <span className="field__error">{error}</span>}
        </div>
      );
    case 'date':
      return (
        <Field label={label} required={required} hint={hint} error={error}>
          <input
            className="input"
            type="date"
            value={str(value)}
            disabled={disabled}
            onChange={text}
          />
        </Field>
      );
    case 'dateTime':
      return (
        <Field label={label} required={required} hint={hint ?? 'Your local time'} error={error}>
          <input
            className="input"
            type="datetime-local"
            value={toLocalDateTime(value)}
            disabled={disabled}
            onChange={(event) => onChange(fromLocalDateTime(event.target.value))}
          />
        </Field>
      );
    case 'select': {
      const options = selectOptions(field);
      return (
        <Field label={label} required={required} hint={hint} error={error}>
          <select className="select" value={str(value)} disabled={disabled} onChange={text}>
            <option value="">—</option>
            {options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </Field>
      );
    }
    case 'multiSelect': {
      const options = selectOptions(field);
      const selected = asArray(value).filter((item): item is string => typeof item === 'string');
      return (
        <FieldGroup label={label} hint={hint} error={error}>
          <div className="checkbox-group">
            {options.map((option) => (
              <label key={option.value} className="chip-toggle">
                <input
                  type="checkbox"
                  disabled={disabled}
                  checked={selected.includes(option.value)}
                  onChange={() => {
                    const next = selected.includes(option.value)
                      ? selected.filter((item) => item !== option.value)
                      : [...selected, option.value];
                    onChange(next.length === 0 ? undefined : next);
                  }}
                />
                {option.label}
              </label>
            ))}
          </div>
        </FieldGroup>
      );
    }
    case 'richText':
      return (
        <FieldGroup label={label} hint={hint} error={error}>
          <RichTextEditor
            label={label}
            value={value}
            onChange={onChange}
            disabled={disabled}
            invalid={error !== undefined}
          />
        </FieldGroup>
      );
    case 'media':
      return (
        <FieldGroup label={label} hint={hint} error={error}>
          <MediaPicker
            label={label}
            organizationId={context.organizationId}
            scope={context.scope}
            multiple={field.multiple === true}
            maxItems={num(field.maxItems)}
            value={value}
            onChange={onChange}
            disabled={disabled}
          />
        </FieldGroup>
      );
    case 'relationship':
      return (
        <FieldGroup label={label} hint={hint} error={error}>
          <ReferencePicker
            label={label}
            organizationId={context.organizationId}
            target={str(field.target)}
            contentTypes={
              Array.isArray(field.contentTypes) ? (field.contentTypes as string[]) : undefined
            }
            multiple={field.multiple === true}
            maxItems={num(field.maxItems)}
            value={value}
            onChange={onChange}
            disabled={disabled}
            required={required}
          />
        </FieldGroup>
      );
    case 'group': {
      const fields = (Array.isArray(field.fields) ? field.fields : []) as FieldDefinitionDto[];
      return (
        <FieldGroup label={label} hint={hint} error={error} className="fieldset--boxed">
          <FieldsEditor
            fields={fields}
            value={asObject(value)}
            onChange={(next) => onChange(Object.keys(next).length === 0 ? undefined : next)}
            context={context}
            path={path}
            disabled={disabled}
          />
        </FieldGroup>
      );
    }
    case 'array': {
      const fields = (Array.isArray(field.fields) ? field.fields : []) as FieldDefinitionDto[];
      return (
        <ObjectList
          label={label}
          itemLabel="Item"
          fields={fields}
          value={value}
          onChange={onChange}
          context={context}
          path={path}
          maxItems={num(field.maxItems)}
          error={error}
          hint={hint}
          disabled={disabled}
        />
      );
    }
    case 'component': {
      const component = context.schema.components.find(
        (candidate) => candidate.name === field.component,
      );
      if (!component) {
        return <p className="field__error">Unknown component “{str(field.component)}”.</p>;
      }
      if (field.repeatable === true) {
        return (
          <ObjectList
            label={label}
            itemLabel={component.label}
            fields={component.fields}
            value={value}
            onChange={onChange}
            context={context}
            path={path}
            maxItems={num(field.maxItems)}
            error={error}
            hint={hint}
            disabled={disabled}
          />
        );
      }
      const present = value !== undefined && value !== null;
      return (
        <FieldGroup label={label} hint={hint} error={error} className="fieldset--boxed">
          {present || props.expanded === true ? (
            <>
              <FieldsEditor
                fields={component.fields}
                value={asObject(value)}
                onChange={(next) =>
                  onChange(Object.keys(next).length === 0 && !required ? undefined : next)
                }
                context={context}
                path={path}
                disabled={disabled}
              />
              {present && !required && props.expanded !== true && (
                <Button
                  variant="ghost"
                  size="small"
                  disabled={disabled}
                  onClick={() => onChange(undefined)}
                >
                  Remove {label.toLowerCase()}
                </Button>
              )}
            </>
          ) : (
            <Button
              variant="secondary"
              size="small"
              disabled={disabled}
              onClick={() => onChange(defaultsFor(component.fields))}
            >
              + Add {label.toLowerCase()}
            </Button>
          )}
        </FieldGroup>
      );
    }
    case 'dynamicZone':
      return (
        <DynamicZoneEditor
          field={field}
          label={label}
          value={value}
          onChange={onChange}
          context={context}
          path={path}
          error={error}
          disabled={disabled}
        />
      );
    default:
      // Field types registered by plugins: edit the raw JSON value.
      return (
        <Field
          label={label}
          required={required}
          hint={hint ?? `${field.type} (JSON)`}
          error={error}
        >
          <JsonInput label={label} value={value} onChange={onChange} disabled={disabled} />
        </Field>
      );
  }
}

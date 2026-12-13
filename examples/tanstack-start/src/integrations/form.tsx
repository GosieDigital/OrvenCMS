import { createFormHook, createFormHookContexts } from '@tanstack/react-form';
import type { ReactNode } from 'react';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { SimpleSelect } from '@/components/app/simple-select';
import type { SelectOption } from '@/components/app/simple-select';
import { cn } from '@/lib/utils';

/**
 * App-wide TanStack Form setup. Field components read their field from context, so a form
 * writes `<form.AppField name="title">{(f) => <f.TextField label="Title" />}</form.AppField>`
 * and stays fully typed by field name.
 */
export const { fieldContext, formContext, useFieldContext, useFormContext } =
  createFormHookContexts();

/** Zod issues, plain strings and server messages all become `{ message }` for <FieldError>. */
export function toFieldErrors(errors: readonly unknown[]): { message: string }[] {
  const seen = new Set<string>();
  const out: { message: string }[] = [];
  for (const error of errors) {
    const message =
      typeof error === 'string'
        ? error
        : error &&
            typeof error === 'object' &&
            'message' in error &&
            typeof error.message === 'string'
          ? error.message
          : null;
    if (message && !seen.has(message)) {
      seen.add(message);
      out.push({ message });
    }
  }
  return out;
}

function useFieldA11y() {
  const field = useFieldContext<unknown>();
  const errors = toFieldErrors(field.state.meta.errors);
  // Show errors once the reader has touched the field or tried to submit.
  const show =
    errors.length > 0 && (field.state.meta.isTouched || field.form.state.submissionAttempts > 0);
  return { field, errors: show ? errors : [], invalid: show, id: `field-${field.name}` };
}

function Counter({ value, max }: { value: number; max: number }) {
  return (
    <span className={cn('num text-xs text-muted-foreground', value > max && 'text-destructive')}>
      {value}/{max}
    </span>
  );
}

function TextField({
  label,
  description,
  placeholder,
  max,
  prefix,
  inputClassName,
  type = 'text',
  autoComplete,
}: {
  label: string;
  description?: ReactNode;
  placeholder?: string;
  max?: number;
  prefix?: string;
  inputClassName?: string;
  type?: 'text' | 'email' | 'password';
  autoComplete?: string;
}) {
  const { field, errors, invalid, id } = useFieldA11y();
  const value = String(field.state.value ?? '');
  return (
    <Field data-invalid={invalid || undefined}>
      <div className="flex items-baseline justify-between gap-2">
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {max ? <Counter value={value.length} max={max} /> : null}
      </div>
      <div className="flex items-center">
        {prefix ? (
          <span className="flex h-8 items-center border border-r-0 border-input bg-muted px-2 font-mono text-xs text-muted-foreground">
            {prefix}
          </span>
        ) : null}
        <Input
          id={id}
          name={field.name}
          type={type}
          autoComplete={autoComplete}
          value={value}
          placeholder={placeholder}
          aria-invalid={invalid || undefined}
          aria-describedby={description ? `${id}-desc` : undefined}
          className={inputClassName}
          onBlur={field.handleBlur}
          onChange={(event) => field.handleChange(event.target.value)}
        />
      </div>
      {description ? <FieldDescription id={`${id}-desc`}>{description}</FieldDescription> : null}
      <FieldError errors={errors} />
    </Field>
  );
}

function TextareaField({
  label,
  description,
  placeholder,
  max,
  rows = 3,
}: {
  label: string;
  description?: ReactNode;
  placeholder?: string;
  max?: number;
  rows?: number;
}) {
  const { field, errors, invalid, id } = useFieldA11y();
  const value = String(field.state.value ?? '');
  return (
    <Field data-invalid={invalid || undefined}>
      <div className="flex items-baseline justify-between gap-2">
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {max ? <Counter value={value.length} max={max} /> : null}
      </div>
      <Textarea
        id={id}
        name={field.name}
        rows={rows}
        value={value}
        placeholder={placeholder}
        aria-invalid={invalid || undefined}
        onBlur={field.handleBlur}
        onChange={(event) => field.handleChange(event.target.value)}
      />
      {description ? <FieldDescription>{description}</FieldDescription> : null}
      <FieldError errors={errors} />
    </Field>
  );
}

function SelectField({
  label,
  options,
  placeholder,
  nullable = false,
  nullLabel = 'None',
}: {
  label: string;
  options: readonly SelectOption<string>[];
  placeholder?: string;
  nullable?: boolean;
  nullLabel?: string;
}) {
  const { field, errors, invalid, id } = useFieldA11y();
  const all = nullable ? [{ value: '', label: nullLabel }, ...options] : options;
  const current = field.state.value as string | null;
  return (
    <Field data-invalid={invalid || undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <SimpleSelect
        id={id}
        className="w-full"
        value={current ?? (nullable ? '' : null)}
        options={all}
        placeholder={placeholder}
        invalid={invalid}
        onChange={(next) => {
          field.handleChange(nullable && !next ? null : (next ?? ''));
          field.handleBlur();
        }}
      />
      <FieldError errors={errors} />
    </Field>
  );
}

export const { useAppForm, withForm } = createFormHook({
  fieldContext,
  formContext,
  fieldComponents: { TextField, TextareaField, SelectField },
  formComponents: {},
});

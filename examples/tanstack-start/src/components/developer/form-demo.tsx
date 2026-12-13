import { useStore } from '@tanstack/react-form';
import { PlusIcon, XIcon } from 'lucide-react';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { FieldGroup } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toast';
import { CodeBlock } from '@/components/markdown/code-block';
import { toFieldErrors, useAppForm } from '@/integrations/form';

const dishSchema = z.object({
  name: z.string().trim().min(2, 'Name the dish.'),
  price: z.string().regex(/^\d{1,3}(\.\d{2})?$/, 'Use a price such as 14 or 14.50.'),
  allergens: z
    .array(z.string().trim().min(1, 'Name the allergen or remove the row.'))
    .max(14, 'The UK lists 14 allergens; that is the most a dish can declare.'),
});

/**
 * A small TanStack Form with an array field, schema validation and an async field check.
 * The live state on the right is what the Form devtools panel shows in development.
 */
export function FormDemo() {
  const form = useAppForm({
    formId: 'developer-form-demo',
    defaultValues: {
      name: 'Mussels, cider and lovage',
      price: '14.50',
      allergens: ['Molluscs', 'Milk'],
    },
    validators: { onChange: dishSchema },
    onSubmit: ({ value }) => {
      toast.success('Valid dish', {
        description: `${value.name} · £${value.price} · ${value.allergens.length} allergens`,
      });
    },
  });
  const state = useStore(form.store, (s) => ({
    values: s.values,
    isValid: s.isValid,
    isDirty: s.isDirty,
    isDefaultValue: s.isDefaultValue,
    submissionAttempts: s.submissionAttempts,
    // Form-level schema errors are keyed by field path; show the paths.
    errors: s.errors.map((e) => Object.keys(e)),
  }));

  // A row added after the last change is not given the form-level schema error for its path
  // (it did not exist when the error was computed), so read row errors from the form too.
  const formFieldErrors = useStore(form.store, (s) => {
    const out: Record<string, string> = {};
    for (const error of s.errors) {
      for (const [path, issues] of Object.entries(error)) {
        const first = toFieldErrors(Array.isArray(issues) ? issues : [issues])[0];
        if (first && !out[path]) out[path] = first.message;
      }
    }
    return out;
  });

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <form
        noValidate
        className="flex flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <FieldGroup>
          <form.AppField name="name">{(field) => <field.TextField label="Dish" />}</form.AppField>
          <form.AppField
            name="price"
            validators={{
              // Async validation runs after the schema passes, debounced by the form.
              onChangeAsyncDebounceMs: 300,
              onChangeAsync: async ({ value }) => {
                await new Promise((resolve) => setTimeout(resolve, 200));
                return Number(value) > 95 ? 'The kitchen caps mains at £95.' : undefined;
              },
            }}
          >
            {(field) => <field.TextField label="Price" prefix="£" />}
          </form.AppField>
        </FieldGroup>
        <form.Field name="allergens" mode="array">
          {(field) => (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-sm font-medium">Allergens</legend>
              {field.state.value.map((_, index) => (
                <form.Field key={index} name={`allergens[${index}]`}>
                  {(sub) => {
                    const message =
                      toFieldErrors(sub.state.meta.errors)[0]?.message ??
                      formFieldErrors[`allergens[${index}]`];
                    const show =
                      Boolean(message) &&
                      (sub.state.meta.isTouched || state.submissionAttempts > 0);
                    return (
                      <div className="flex flex-col gap-1">
                        <div className="flex items-center gap-2">
                          <Input
                            aria-label={`Allergen ${index + 1}`}
                            aria-invalid={show || undefined}
                            aria-describedby={show ? `allergen-${index}-error` : undefined}
                            value={sub.state.value}
                            onChange={(event) => sub.handleChange(event.target.value)}
                            onBlur={sub.handleBlur}
                          />
                          <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            aria-label={`Remove allergen ${index + 1}`}
                            onClick={() => field.removeValue(index)}
                          >
                            <XIcon />
                          </Button>
                        </div>
                        {show ? (
                          <p id={`allergen-${index}-error`} className="text-xs text-destructive">
                            {message}
                          </p>
                        ) : null}
                      </div>
                    );
                  }}
                </form.Field>
              ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="self-start"
                onClick={() => field.pushValue('')}
              >
                <PlusIcon data-icon="inline-start" />
                Add allergen
              </Button>
            </fieldset>
          )}
        </form.Field>
        <div className="flex gap-2">
          <Button type="submit">Validate dish</Button>
          <Button type="button" variant="ghost" onClick={() => form.reset()}>
            Reset
          </Button>
        </div>
      </form>
      <CodeBlock title="form.store (selected)" lang="json" code={JSON.stringify(state, null, 2)} />
    </div>
  );
}

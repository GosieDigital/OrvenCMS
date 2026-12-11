import { useStore } from '@tanstack/react-form';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FieldGroup } from '@/components/ui/field';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui/toast';
import { useAppForm } from '@/integrations/form';
import { slugSchema, slugify } from '@/lib/domain';

export interface NameSlugValues {
  name: string;
  slug: string;
  description: string;
}

type SaveResult =
  { ok: true; id: string } | { ok: false; message: string; fieldErrors?: Record<string, string> };

const schema = z.object({
  name: z.string().trim().min(2, 'Use at least 2 characters.').max(80),
  slug: slugSchema,
  description: z.string().trim().max(500, 'Keep the description under 500 characters.'),
});

/**
 * Create or edit dialog for anything named with a slug (categories, tags, collections).
 * TanStack Form validates with the shared Zod schema; server-side failures (a taken slug)
 * land on the field that caused them.
 */
export function NameSlugDialog({
  open,
  onOpenChange,
  noun,
  initial,
  descriptionMax = 240,
  onSave,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  noun: string;
  /** Present when editing. */
  initial: (NameSlugValues & { id: string }) | null;
  descriptionMax?: number;
  onSave: (values: NameSlugValues & { id?: string }) => Promise<SaveResult>;
  onSaved: (id: string, created: boolean) => void | Promise<void>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {open ? (
          <NameSlugForm
            key={initial?.id ?? 'new'}
            noun={noun}
            initial={initial}
            descriptionMax={descriptionMax}
            onSave={onSave}
            onDone={async (id, created) => {
              await onSaved(id, created);
              onOpenChange(false);
            }}
            onCancel={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function NameSlugForm({
  noun,
  initial,
  descriptionMax,
  onSave,
  onDone,
  onCancel,
}: {
  noun: string;
  initial: (NameSlugValues & { id: string }) | null;
  descriptionMax: number;
  onSave: (values: NameSlugValues & { id?: string }) => Promise<SaveResult>;
  onDone: (id: string, created: boolean) => Promise<void>;
  onCancel: () => void;
}) {
  const isNew = initial === null;
  const form = useAppForm({
    defaultValues: {
      name: initial?.name ?? '',
      slug: initial?.slug ?? '',
      description: initial?.description ?? '',
    } satisfies NameSlugValues,
    validators: {
      onChange: schema.extend({ description: z.string().trim().max(descriptionMax) }),
    },
    onSubmit: async ({ value, formApi }) => {
      try {
        const result = await onSave({ ...value, id: initial?.id });
        if (!result.ok) {
          for (const [name, message] of Object.entries(result.fieldErrors ?? {})) {
            if (name === 'name' || name === 'slug' || name === 'description') {
              formApi.setFieldMeta(name, (prev) => ({
                ...prev,
                isTouched: true,
                errorMap: { ...prev.errorMap, onSubmit: message },
              }));
            }
          }
          toast.error(`${capitalize(noun)} not saved`, { description: result.message });
          return;
        }
        toast.success(isNew ? `Created ${value.name}` : `Saved ${value.name}`);
        await onDone(result.id, isNew);
      } catch (error) {
        toast.error(`${capitalize(noun)} not saved`, {
          description: error instanceof Error ? error.message : 'Try again.',
        });
      }
    },
  });
  const isSubmitting = useStore(form.store, (s) => s.isSubmitting);
  const isDefault = useStore(form.store, (s) => s.isDefaultValue);

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
      className="flex flex-col gap-5"
    >
      <DialogHeader>
        <DialogTitle>{isNew ? `New ${noun}` : `Edit ${noun}`}</DialogTitle>
        <DialogDescription>
          {isNew
            ? `The slug is used in delivery URLs and must be unique in this workspace.`
            : `Changing the slug changes public URLs that use it.`}
        </DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <form.AppField
          name="name"
          listeners={{
            onChange: ({ value }) => {
              // New records derive the slug from the name until the slug is edited by hand.
              if (isNew && !form.getFieldMeta('slug')?.isTouched) {
                form.setFieldValue('slug', slugify(value), { dontUpdateMeta: true });
              }
            },
          }}
        >
          {(field) => <field.TextField label="Name" max={80} />}
        </form.AppField>
        <form.AppField name="slug">
          {(field) => (
            <field.TextField label="Slug" prefix="/" inputClassName="font-mono text-xs" />
          )}
        </form.AppField>
        <form.AppField name="description">
          {(field) => <field.TextareaField label="Description" max={descriptionMax} rows={3} />}
        </form.AppField>
      </FieldGroup>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={isSubmitting}>
          Cancel
        </Button>
        <Button type="submit" disabled={isSubmitting || (!isNew && isDefault)}>
          {isSubmitting ? <Spinner data-icon="inline-start" /> : null}
          {isNew ? `Create ${noun}` : 'Save changes'}
        </Button>
      </DialogFooter>
    </form>
  );
}

function capitalize(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

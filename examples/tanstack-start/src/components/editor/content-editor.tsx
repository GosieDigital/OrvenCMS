import { useEffect, useRef, useState } from 'react';
import { Link, useBlocker, useNavigate } from '@tanstack/react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useServerFn } from '@tanstack/react-start';
import { useStore } from '@tanstack/react-form';
import { useHotkey } from '@tanstack/react-hotkeys';
import { useThrottledCallback } from '@tanstack/react-pacer';
import {
  ArrowLeftIcon,
  CalendarClockIcon,
  ChevronDownIcon,
  CopyIcon,
  EyeIcon,
  EyeOffIcon,
  HistoryIcon,
  SendIcon,
  Trash2Icon,
  UserCheckIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui/toast';
import { AppHotkeyKbd } from '@/components/app/hotkey-kbd';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { RelativeTime } from '@/components/app/relative-time';
import { StatusBadge } from '@/components/app/status-badge';
import { useBulkContent, useDuplicateContent } from '@/components/content/use-content-mutations';
import { appHotkeys } from '@/integrations/hotkeys';
import { toFieldErrors, useAppForm } from '@/integrations/form';
import { checkSlugFn, saveContentFn } from '@/server/functions/content.functions';
import { useWorkspaceId } from '@/hooks/use-workspace';
import {
  CONTENT_TYPES,
  CONTENT_TYPE_LABELS,
  contentDraftSchema,
  slugSchema,
  slugify,
} from '@/lib/domain';
import type { ContentDraft, ContentIntent } from '@/lib/domain';
import { formatDateTime } from '@/lib/format';
import { qk } from '@/lib/query-keys';
import type { ContentDetail, LookupData, MediaItem } from '@/lib/types';
import { MarkdownInput } from './markdown-input';
import { MediaPicker } from './media-picker';
import { TagPicker } from './tag-picker';

export interface EditorDefaults {
  type: ContentDraft['type'];
  authorId: string | null;
}

function toDraft(entry: ContentDetail): ContentDraft {
  return {
    title: entry.title,
    slug: entry.slug,
    excerpt: entry.excerpt,
    body: entry.body,
    type: entry.type,
    authorId: entry.authorId,
    categoryId: entry.categoryId,
    tagIds: entry.tagIds,
    featuredMediaId: entry.featuredMediaId,
    seoTitle: entry.seoTitle,
    seoDescription: entry.seoDescription,
  };
}

function emptyDraft(defaults: EditorDefaults): ContentDraft {
  return {
    title: '',
    slug: '',
    excerpt: '',
    body: '',
    type: defaults.type,
    authorId: defaults.authorId ?? '',
    categoryId: null,
    tagIds: [],
    featuredMediaId: null,
    seoTitle: '',
    seoDescription: '',
  };
}

const INTENT_TOAST: Record<ContentIntent, string> = {
  save: 'Saved',
  publish: 'Published',
  unpublish: 'Unpublished. The entry is a draft again.',
  schedule: 'Scheduled',
  submit: 'Submitted for review',
};

interface RecoveryDraft {
  values: ContentDraft;
  savedAt: string;
}

const recoveryKey = (ws: string, id: string | undefined) => `orven.recovery.${ws}.${id ?? 'new'}`;

/** Converts a datetime-local value (reader's time zone) to an ISO instant. */
function localInputToIso(value: string): string | null {
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

function isoToLocalInput(iso: string): string {
  const date = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * The entry editor. TanStack Form owns the draft (validation from the shared Zod schema, an
 * async slug check, dirty tracking); a TanStack Query mutation saves it through a server
 * function; the router blocks navigation while there are unsaved changes; Pacer throttles a
 * local recovery copy so a crashed tab loses at most a second of typing.
 */
export function ContentEditor({
  entry,
  lookups,
  defaults,
}: {
  entry: ContentDetail | null;
  lookups: LookupData;
  defaults: EditorDefaults;
}) {
  const ws = useWorkspaceId();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const saveFn = useServerFn(saveContentFn);
  const checkSlug = useServerFn(checkSlugFn);
  const isNew = entry === null;

  const [saved, setSaved] = useState<ContentDetail | null>(entry);
  const [featured, setFeatured] = useState<MediaItem | null>(entry?.featuredMedia ?? null);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [recovery, setRecovery] = useState<RecoveryDraft | null>(null);
  const leavingRef = useRef(false);

  const writeRecovery = useThrottledCallback(
    (values: ContentDraft) => {
      const draft: RecoveryDraft = { values, savedAt: new Date().toISOString() };
      window.localStorage.setItem(recoveryKey(ws, saved?.id), JSON.stringify(draft));
    },
    { wait: 1000, key: 'editor-recovery' },
  );
  const clearRecovery = (id: string | undefined) =>
    window.localStorage.removeItem(recoveryKey(ws, id));

  const mutation = useMutation({
    mutationFn: async (input: {
      intent: ContentIntent;
      draft: ContentDraft;
      scheduledFor?: string | null;
    }) => {
      return saveFn({
        data: {
          id: saved?.id,
          draft: input.draft,
          intent: input.intent,
          scheduledFor: input.scheduledFor ?? undefined,
          expectedUpdatedAt: saved?.updatedAt,
        },
      });
    },
  });

  const form = useAppForm({
    formId: 'content-editor',
    defaultValues: entry ? toDraft(entry) : emptyDraft(defaults),
    validators: { onChange: contentDraftSchema },
    onSubmitMeta: { intent: 'save' as ContentIntent, scheduledFor: null as string | null },
    listeners: {
      onChange: ({ formApi }) => {
        if (!formApi.state.isDefaultValue) writeRecovery(formApi.state.values);
      },
    },
    onSubmit: async ({ value, meta, formApi }) => {
      const result = await mutation.mutateAsync({
        intent: meta.intent,
        draft: value,
        scheduledFor: meta.scheduledFor,
      });
      if (!result.ok) {
        if (result.fieldErrors) {
          for (const [name, message] of Object.entries(result.fieldErrors)) {
            if (name in value) {
              formApi.setFieldMeta(name as keyof ContentDraft, (prev) => ({
                ...prev,
                isTouched: true,
                errorMap: { ...prev.errorMap, onSubmit: message },
              }));
            }
          }
        }
        toast.error(result.code === 'conflict' ? 'Not saved: newer changes exist' : 'Not saved', {
          description: result.message,
        });
        return;
      }
      const next = result.entry;
      setSaved(next);
      setFeatured(next.featuredMedia);
      // The saved values become the new baseline: the form is clean again.
      formApi.reset(toDraft(next));
      clearRecovery(saved?.id);
      clearRecovery(next.id);
      queryClient.setQueryData(qk.content.detail(ws, next.id), next);
      void queryClient.invalidateQueries({ queryKey: qk.content.all(ws), refetchType: 'none' });
      void queryClient.invalidateQueries({ queryKey: qk.dashboard(ws) });
      void queryClient.invalidateQueries({ queryKey: qk.notifications(ws) });
      toast.success(INTENT_TOAST[meta.intent], {
        description:
          meta.intent === 'schedule' && next.scheduledFor
            ? `Goes live ${formatDateTime(next.scheduledFor)}`
            : undefined,
      });
      if (result.created) {
        leavingRef.current = true;
        await navigate({ to: '/content/$id', params: { id: next.id }, replace: true });
      }
    },
  });

  const isDefault = useStore(form.store, (s) => s.isDefaultValue);
  const isSubmitting = useStore(form.store, (s) => s.isSubmitting);
  const dirty = !isDefault;

  /**
   * While an async validator is pending (the debounced slug check), TanStack Form reports
   * `canSubmit: false` and a first submit attempt is dropped without an error. Saving right
   * after typing a title is common (Mod+S), so wait for validation to settle first.
   */
  const isPending = () => form.state.isFieldsValidating || form.state.isValidating;
  const validationSettled = (): Promise<void> =>
    new Promise((resolve) => {
      if (!isPending()) {
        resolve();
        return;
      }
      const subscription = form.store.subscribe(() => {
        if (!isPending()) finish();
      });
      const timeout = window.setTimeout(finish, 5000);
      function finish() {
        window.clearTimeout(timeout);
        subscription.unsubscribe();
        resolve();
      }
    });

  const awaitingValidation = useRef(false);
  const submit = (intent: ContentIntent, scheduledFor: string | null = null) => {
    if (isSubmitting || awaitingValidation.current) return;
    awaitingValidation.current = true;
    void validationSettled()
      .finally(() => {
        awaitingValidation.current = false;
      })
      .then(() => form.handleSubmit({ intent, scheduledFor }));
  };

  /* Offer to restore a newer local copy (crash, closed tab). Read after mount: localStorage. */
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(recoveryKey(ws, entry?.id));
      if (!raw) return;
      const draft = JSON.parse(raw) as RecoveryDraft;
      const parsed = contentDraftSchema.safeParse(draft.values);
      const newer = !entry || Date.parse(draft.savedAt) > Date.parse(entry.updatedAt);
      if (parsed.success && newer) setRecovery({ values: parsed.data, savedAt: draft.savedAt });
      else window.localStorage.removeItem(recoveryKey(ws, entry?.id));
    } catch {
      window.localStorage.removeItem(recoveryKey(ws, entry?.id));
    }
    // Only on first mount of this entry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry?.id, ws]);

  useHotkey(appHotkeys['editor.save'], () => submit('save'));

  const blocker = useBlocker({
    shouldBlockFn: () => !leavingRef.current && !form.state.isDefaultValue,
    enableBeforeUnload: () => !form.state.isDefaultValue,
    withResolver: true,
  });

  const bulk = useBulkContent();
  const duplicate = useDuplicateContent();
  const status = saved?.status ?? 'draft';
  const live = status === 'published';

  const authorOptions = lookups.authors.map((a) => ({ value: a.id, label: a.name }));
  const categoryOptions = lookups.categories.map((c) => ({ value: c.id, label: c.name }));

  return (
    <form
      className="flex min-w-0 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        submit('save');
      }}
      aria-label={isNew ? 'New entry' : `Edit “${saved?.title ?? ''}”`}
    >
      {/* Action bar */}
      <div className="sticky top-12 z-10 flex flex-wrap items-center gap-2 border-b border-border bg-background px-4 py-2 md:px-8">
        <Button variant="ghost" size="sm" render={<Link to="/content" />}>
          <ArrowLeftIcon data-icon="inline-start" />
          Content
        </Button>
        <span aria-hidden className="h-4 w-px bg-border" />
        <StatusBadge status={status} />
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {isSubmitting ? (
            <span className="inline-flex items-center gap-1.5">
              <Spinner className="size-3" /> Saving…
            </span>
          ) : dirty ? (
            'Unsaved changes'
          ) : saved ? (
            <>
              Saved <RelativeTime iso={saved.updatedAt} />
            </>
          ) : (
            'Not saved yet'
          )}
        </p>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {saved ? (
            <Button
              variant="ghost"
              size="sm"
              render={<Link to="/preview/$id" params={{ id: saved.id }} target="_blank" />}
            >
              <EyeIcon data-icon="inline-start" />
              Preview
            </Button>
          ) : null}
          <Button
            type="submit"
            variant="outline"
            size="sm"
            disabled={isSubmitting || (!dirty && !isNew)}
          >
            Save
            <AppHotkeyKbd id="editor.save" className="ml-1" />
          </Button>
          <Button type="button" size="sm" disabled={isSubmitting} onClick={() => submit('publish')}>
            <SendIcon data-icon="inline-start" />
            {live ? 'Update' : 'Publish'}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button type="button" variant="outline" size="icon-sm" aria-label="More actions">
                  <ChevronDownIcon />
                </Button>
              }
            />
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuItem onClick={() => setScheduleOpen(true)}>
                <CalendarClockIcon />
                {status === 'scheduled' ? 'Reschedule…' : 'Schedule…'}
              </DropdownMenuItem>
              {status !== 'in_review' && !live ? (
                <DropdownMenuItem onClick={() => submit('submit')}>
                  <UserCheckIcon />
                  Submit for review
                </DropdownMenuItem>
              ) : null}
              {live || status === 'scheduled' ? (
                <DropdownMenuItem onClick={() => submit('unpublish')}>
                  <EyeOffIcon />
                  {live ? 'Unpublish' : 'Cancel schedule'}
                </DropdownMenuItem>
              ) : null}
              {saved ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() =>
                      duplicate.mutate(saved.id, {
                        onSuccess: (result) =>
                          void navigate({ to: '/content/$id', params: { id: result.id } }),
                      })
                    }
                  >
                    <CopyIcon />
                    Duplicate
                  </DropdownMenuItem>
                  <DropdownMenuItem variant="destructive" onClick={() => setConfirmDelete(true)}>
                    <Trash2Icon />
                    Delete
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <div className="grid gap-8 px-4 py-6 md:px-8 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-5">
          {recovery ? (
            <Alert>
              <HistoryIcon />
              <AlertTitle>Unsaved work from {formatDateTime(recovery.savedAt)}</AlertTitle>
              <AlertDescription>
                This browser kept a copy of changes that were never saved. Restore it to keep
                editing from there.
              </AlertDescription>
              <AlertAction className="flex gap-2">
                <Button
                  type="button"
                  size="xs"
                  onClick={() => {
                    for (const [key, value] of Object.entries(recovery.values)) {
                      form.setFieldValue(key as keyof ContentDraft, value);
                    }
                    setRecovery(null);
                  }}
                >
                  Restore
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    clearRecovery(saved?.id);
                    setRecovery(null);
                  }}
                >
                  Discard
                </Button>
              </AlertAction>
            </Alert>
          ) : null}

          <form.AppField
            name="title"
            listeners={{
              onChange: ({ value }) => {
                // New entries derive the slug from the title until the slug is edited by hand.
                if (isNew && !form.getFieldMeta('slug')?.isTouched) {
                  form.setFieldValue('slug', slugify(value));
                }
              },
            }}
          >
            {(field) => {
              const errors = toFieldErrors(field.state.meta.errors);
              const show = field.state.meta.isTouched || field.form.state.submissionAttempts > 0;
              return (
                <Field data-invalid={(show && errors.length > 0) || undefined}>
                  <FieldLabel htmlFor="field-title" className="sr-only">
                    Title
                  </FieldLabel>
                  <input
                    id="field-title"
                    value={field.state.value}
                    placeholder="Untitled entry"
                    autoFocus={isNew}
                    onBlur={field.handleBlur}
                    onChange={(event) => field.handleChange(event.target.value)}
                    aria-invalid={(show && errors.length > 0) || undefined}
                    className="w-full bg-transparent font-serif text-3xl leading-tight font-medium text-balance outline-none placeholder:text-muted-foreground/60 md:text-4xl"
                  />
                  <FieldError errors={show ? errors : []} />
                </Field>
              );
            }}
          </form.AppField>

          <form.AppField
            name="slug"
            validators={{
              onChangeAsyncDebounceMs: 400,
              onChangeAsync: async ({ value }) => {
                if (!slugSchema.safeParse(value).success) return undefined;
                const { available } = await checkSlug({
                  data: { slug: value, excludeId: saved?.id },
                });
                return available
                  ? undefined
                  : 'Another entry in this workspace already uses this slug.';
              },
            }}
          >
            {(field) => (
              <div className="flex flex-col gap-1">
                <field.TextField
                  label="Slug"
                  prefix="/"
                  inputClassName="font-mono text-xs"
                  description={
                    field.state.meta.isValidating ? (
                      <span className="inline-flex items-center gap-1">
                        <Spinner className="size-3" /> Checking availability…
                      </span>
                    ) : (
                      'Lowercase letters, numbers and hyphens. Changing it breaks existing links.'
                    )
                  }
                />
              </div>
            )}
          </form.AppField>

          <form.AppField name="body">
            {(field) => {
              const errors = toFieldErrors(field.state.meta.errors);
              const show =
                (field.state.meta.isTouched || field.form.state.submissionAttempts > 0) &&
                errors.length > 0;
              return (
                <Field data-invalid={show || undefined}>
                  <FieldLabel htmlFor="field-body">Body</FieldLabel>
                  <MarkdownInput
                    id="field-body"
                    value={field.state.value}
                    onChange={field.handleChange}
                    onBlur={field.handleBlur}
                    invalid={show}
                  />
                  <FieldError errors={show ? errors : []} />
                </Field>
              );
            }}
          </form.AppField>
        </div>

        <aside
          className="flex flex-col gap-6 xl:border-l xl:border-border xl:pl-8"
          aria-label="Entry settings"
        >
          {saved ? (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
              <dt className="text-muted-foreground">Created</dt>
              <dd className="num">{formatDateTime(saved.createdAt)}</dd>
              {saved.publishedAt ? (
                <>
                  <dt className="text-muted-foreground">First published</dt>
                  <dd className="num">{formatDateTime(saved.publishedAt)}</dd>
                </>
              ) : null}
              {saved.scheduledFor ? (
                <>
                  <dt className="text-muted-foreground">Scheduled for</dt>
                  <dd className="num">{formatDateTime(saved.scheduledFor)}</dd>
                </>
              ) : null}
              {saved.collections.length > 0 ? (
                <>
                  <dt className="text-muted-foreground">Collections</dt>
                  <dd>
                    {saved.collections.map((c, i) => (
                      <span key={c.id}>
                        {i > 0 ? ', ' : null}
                        <Link
                          to="/collections/$id"
                          params={{ id: c.id }}
                          className="underline-offset-4 hover:underline"
                        >
                          {c.name}
                        </Link>
                      </span>
                    ))}
                  </dd>
                </>
              ) : null}
            </dl>
          ) : null}

          <section className="flex flex-col gap-4">
            <h2 className="text-sm font-semibold">Details</h2>
            <form.AppField name="type">
              {(field) => (
                <field.SelectField
                  label="Content type"
                  options={CONTENT_TYPES.map((t) => ({ value: t, label: CONTENT_TYPE_LABELS[t] }))}
                />
              )}
            </form.AppField>
            <form.AppField name="authorId">
              {(field) => (
                <field.SelectField
                  label="Author"
                  placeholder="Choose an author"
                  options={authorOptions}
                />
              )}
            </form.AppField>
            <form.AppField name="categoryId">
              {(field) => (
                <field.SelectField
                  label="Category"
                  options={categoryOptions}
                  nullable
                  nullLabel="No category"
                />
              )}
            </form.AppField>
            <form.AppField name="tagIds">
              {(field) => (
                <Field>
                  <FieldLabel htmlFor="field-tags">Tags</FieldLabel>
                  <TagPicker
                    id="field-tags"
                    value={field.state.value}
                    options={lookups.tags}
                    onChange={(next) => {
                      field.handleChange(next);
                      field.handleBlur();
                    }}
                  />
                  <FieldError errors={toFieldErrors(field.state.meta.errors)} />
                </Field>
              )}
            </form.AppField>
            <form.AppField name="featuredMediaId">
              {(field) => (
                <Field>
                  <FieldLabel>Featured image</FieldLabel>
                  <MediaPicker
                    value={field.state.value}
                    current={featured}
                    onChange={(id, item) => {
                      setFeatured(item);
                      field.handleChange(id);
                    }}
                  />
                  <FieldError errors={toFieldErrors(field.state.meta.errors)} />
                </Field>
              )}
            </form.AppField>
            <form.AppField name="excerpt">
              {(field) => (
                <field.TextareaField
                  label="Excerpt"
                  max={320}
                  description="Shown in lists and link previews."
                />
              )}
            </form.AppField>
          </section>

          <section className="flex flex-col gap-4 border-t border-border pt-5">
            <h2 className="text-sm font-semibold">Search appearance</h2>
            <form.AppField name="seoTitle">
              {(field) => (
                <field.TextField label="SEO title" max={70} placeholder="Defaults to the title" />
              )}
            </form.AppField>
            <form.AppField name="seoDescription">
              {(field) => (
                <field.TextareaField
                  label="Meta description"
                  max={160}
                  placeholder="Defaults to the excerpt"
                />
              )}
            </form.AppField>
            <form.Subscribe selector={(s) => s.values}>
              {(values) => (
                <div
                  className="border border-border p-3 text-sm"
                  aria-label="Search result preview"
                >
                  <p className="truncate text-xs text-muted-foreground">
                    example.com › {values.slug || 'slug'}
                  </p>
                  <p className="truncate text-base text-primary">
                    {values.seoTitle || values.title || 'Untitled entry'}
                  </p>
                  <p className="line-clamp-2 text-xs text-muted-foreground">
                    {values.seoDescription || values.excerpt || 'No description yet.'}
                  </p>
                </div>
              )}
            </form.Subscribe>
          </section>
        </aside>
      </div>

      <ScheduleDialog
        open={scheduleOpen}
        onOpenChange={setScheduleOpen}
        initial={saved?.scheduledFor ?? null}
        onSchedule={(iso) => {
          setScheduleOpen(false);
          submit('schedule', iso);
        }}
      />

      {saved ? (
        <ConfirmDialog
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          title="Delete this entry?"
          description={<>“{saved.title}” is removed permanently. This cannot be undone.</>}
          confirmLabel="Delete entry"
          onConfirm={async () => {
            await bulk.mutateAsync({ ids: [saved.id], action: 'delete' });
            leavingRef.current = true;
            clearRecovery(saved.id);
            await navigate({ to: '/content' });
          }}
        />
      ) : null}

      <AlertDialog
        open={blocker.status === 'blocked'}
        onOpenChange={(open) => !open && blocker.reset?.()}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Leave without saving?</AlertDialogTitle>
            <AlertDialogDescription>
              Your changes to this entry have not been saved. A local copy is kept in this browser
              and offered when you return.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => blocker.reset?.()}>Keep editing</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => blocker.proceed?.()}>
              Leave page
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}

function ScheduleDialog({
  open,
  onOpenChange,
  initial,
  onSchedule,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial: string | null;
  onSchedule: (iso: string) => void;
}) {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      const start = initial ?? new Date(Date.now() + 24 * 3600_000).toISOString();
      setValue(isoToLocalInput(start));
      setError(null);
    }
  }, [open, initial]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Schedule publication</DialogTitle>
          <DialogDescription>
            The entry goes live at this time (your local time zone). Saving keeps the schedule;
            “Cancel schedule” returns it to draft.
          </DialogDescription>
        </DialogHeader>
        <Field data-invalid={error ? true : undefined}>
          <FieldLabel htmlFor="schedule-at">Publish at</FieldLabel>
          <Input
            id="schedule-at"
            type="datetime-local"
            value={value}
            aria-invalid={error ? true : undefined}
            onChange={(event) => setValue(event.target.value)}
          />
          <FieldError errors={error ? [{ message: error }] : []} />
        </Field>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            onClick={() => {
              const iso = localInputToIso(value);
              if (!iso) return setError('Pick a date and time.');
              if (Date.parse(iso) <= Date.now()) return setError('Pick a time in the future.');
              onSchedule(iso);
            }}
          >
            <CalendarClockIcon data-icon="inline-start" />
            Schedule
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

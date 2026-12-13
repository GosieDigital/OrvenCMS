import { useEffect, useRef, useState } from 'react';
import { Link, isRedirect, useBlocker, useNavigate } from '@tanstack/react-router';
import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useStore } from '@tanstack/react-form';
import { useHotkey } from '@tanstack/react-hotkeys';
import {
  ArrowLeftIcon,
  ChevronDownIcon,
  EyeOffIcon,
  InfoIcon,
  SendIcon,
  Trash2Icon,
} from 'lucide-react';
import { z } from 'zod';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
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
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui/toast';
import { AppHotkeyKbd } from '@/components/app/hotkey-kbd';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { RelativeTime } from '@/components/app/relative-time';
import { StatusBadge } from '@/components/app/status-badge';
import { MarkdownInput } from '@/components/editor/markdown-input';
import { MarkdownView } from '@/components/markdown/markdown-view';
import { useSettledSubmit } from '@/hooks/use-settled-submit';
import { useWorkspaceId } from '@/hooks/use-workspace';
import { appHotkeys } from '@/integrations/hotkeys';
import { toFieldErrors, useAppForm } from '@/integrations/form';
import { slugify } from '@/lib/domain';
import { formatDateTime } from '@/lib/format';
import { connectedDraftSchema } from '@/lib/orven';
import type {
  ConnectedContentType,
  ConnectedDraft,
  ConnectedEntry,
  EntryIntent,
  SignInReason,
} from '@/lib/orven';
import { qk } from '@/lib/query-keys';
import { shellQuery } from '@/lib/queries';
import { announceSession } from '@/lib/session-channel';
import { signInReason } from '@/lib/session-redirect';
import { setSessionRecovery } from '@/lib/session-recovery';
import { clearTabContext, getTabContext } from '@/lib/tab-context';
import { changeOrvenEntryFn, saveOrvenEntryFn } from '@/server/functions/orven.functions';
import { CoverImagePicker } from './cover-image-picker';
import { ReauthDialog } from './reauth-dialog';
import { useOrvenPermissions } from './use-orven-permissions';

/** Title and slug only; the other fields are not shown for types this example cannot edit. */
const basicsFormSchema = connectedDraftSchema.extend({ body: z.string() });

const EMPTY_DRAFT: ConnectedDraft = {
  title: '',
  slug: '',
  excerpt: '',
  body: '',
  coverImageId: null,
  seoTitle: '',
  seoDescription: '',
};

type SubmitMeta = { intent: EntryIntent };
const DEFAULT_SUBMIT_META: SubmitMeta = { intent: 'save' };

/**
 * The connected-mode editor. Same building blocks as the demo editor (TanStack Form with the
 * shared Zod schema, a Query mutation, the router's unsaved-changes blocker, Mod+S that waits for
 * pending validation), but it saves through `@orven/sdk` on the server:
 *
 * - updates send the entry's `revision`; a concurrent change answers 409 and nothing is lost;
 * - field errors from OrvenCMS (422 `issues`) land on the matching form fields;
 * - data fields this editor does not show are sent back unchanged (listed in the sidebar);
 * - a stored body Markdown cannot express is shown read-only and never rewritten.
 */
export function ConnectedEditor({
  contentType,
  entry,
}: {
  contentType: ConnectedContentType;
  entry: ConnectedEntry | null;
}) {
  const org = useWorkspaceId();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const permissions = useOrvenPermissions();
  const isNew = entry === null;
  const editable = contentType.editable;

  const [saved, setSaved] = useState<ConnectedEntry | null>(entry);
  const [conflict, setConflict] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const leavingRef = useRef(false);
  const { data: shell } = useSuspenseQuery(shellQuery);
  // F5: the session ended while this page has unsaved changes. The dialog signs the same user in
  // again; the save that failed is retried afterwards. The draft stays in React state only.
  const [reauth, setReauth] = useState<SignInReason | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const pendingIntent = useRef<EntryIntent | null>(null);
  // A publish that the ended session interrupted. It is never replayed by itself: after the
  // re-sign-in the user confirms it, and it then runs as a fresh request that the server checks
  // again (session user, tab organization, revision, publish permission).
  // `allowed` comes from the shell fetched after the re-sign-in, not from the route context loaded
  // before the session ended: the role may have changed in between.
  const [confirmPublish, setConfirmPublish] = useState<{ allowed: boolean } | null>(null);
  const [interruptedPublish, setInterruptedPublish] = useState(false);
  const initialBody = useRef(entry?.draft?.body ?? '');
  const bodyReadOnly = (saved?.bodyLossy.length ?? 0) > 0;

  const defaults: ConnectedDraft = entry?.draft ?? {
    ...EMPTY_DRAFT,
    title: entry?.entry.title ?? '',
    slug: entry?.entry.slug ?? '',
  };

  const mutation = useMutation({
    mutationFn: (input: { intent: EntryIntent; draft: ConnectedDraft }) => {
      const base = {
        id: saved?.entry.id,
        contentType: contentType.name,
        revision: saved?.entry.revision,
        intent: input.intent,
      };
      return saveOrvenEntryFn({
        data: editable
          ? {
              ...base,
              kind: 'draft' as const,
              draft: input.draft,
              bodyChanged: input.draft.body !== initialBody.current,
            }
          : {
              ...base,
              kind: 'basics' as const,
              draft: { title: input.draft.title, slug: input.draft.slug },
            },
      });
    },
  });

  const form = useAppForm({
    formId: 'orven-editor',
    defaultValues: defaults,
    validators: { onChange: editable ? connectedDraftSchema : basicsFormSchema },
    onSubmitMeta: DEFAULT_SUBMIT_META,
    onSubmit: async ({ value, meta, formApi }) => {
      let result: Awaited<ReturnType<typeof saveOrvenEntryFn>>;
      try {
        result = await mutation.mutateAsync({ intent: meta.intent, draft: value });
      } catch (error) {
        // A session-ended redirect: with unsaved changes, the re-sign-in dialog is already open
        // (session recovery below) and this save is retried after it. Otherwise the router's
        // mutation cache sends the visitor to sign-in with a return path.
        if (!isRedirect(error)) toast.error('Not saved', { description: 'Try again.' });
        else if (signInReason(error)) {
          pendingIntent.current = meta.intent;
          setInterruptedPublish(meta.intent === 'publish');
        }
        return;
      }
      if (!result.ok) {
        for (const [name, message] of Object.entries(result.fieldErrors ?? {})) {
          if (name in value) {
            formApi.setFieldMeta(name as keyof ConnectedDraft, (prev) => ({
              ...prev,
              isTouched: true,
              errorMap: { ...prev.errorMap, onSubmit: message },
            }));
          }
        }
        if (result.code === 'conflict') setConflict(true);
        toast.error(result.code === 'conflict' ? 'Not saved: the entry changed' : 'Not saved', {
          description: result.message,
        });
        return;
      }
      const next = result.entry;
      setSaved(next);
      setConflict(false);
      initialBody.current = next.draft?.body ?? '';
      // The saved values become the new baseline: the form is clean again.
      formApi.reset(
        next.draft ?? { ...value, title: next.entry.title, slug: next.entry.slug ?? '' },
      );
      queryClient.setQueryData(qk.orven.entry(org, next.entry.id), next);
      void queryClient.invalidateQueries({ queryKey: qk.orven.entries(org) });
      void queryClient.invalidateQueries({ queryKey: qk.orven.overview(org) });
      toast.success(meta.intent === 'publish' ? 'Published' : 'Saved');
      if (isNew) {
        leavingRef.current = true;
        await navigate({
          to: '/orven/content/$id',
          params: { id: next.entry.id },
          replace: true,
        });
      }
    },
  });

  const isDefault = useStore(form.store, (s) => s.isDefaultValue);
  const isSubmitting = useStore(form.store, (s) => s.isSubmitting);
  const dirty = !isDefault;

  const submitSettled = useSettledSubmit(form, isSubmitting, (meta: SubmitMeta) =>
    form.handleSubmit(meta),
  );
  const submit = (intent: EntryIntent) => submitSettled({ intent });

  const canSave = isNew ? permissions.has('content:create') : permissions.has('content:update');
  const canPublish = permissions.has('content:publish');
  useHotkey(appHotkeys['editor.save'], () => {
    if (canSave) submit('save');
  });

  // While there are unsaved changes, a session-ended redirect from any request of this page opens
  // the dialog instead of leaving for the sign-in page (src/router.tsx).
  useEffect(() => {
    if (!dirty) return;
    return setSessionRecovery((reason) => {
      setReauth(reason);
    });
  }, [dirty]);

  const onSignedInAgain = (userId: string) => {
    setReauth(null);
    // Should not happen (the email is fixed), but an account is identified by its id: a draft
    // written for one user is never saved as another. The tab leaves, the draft is dropped.
    if (getTabContext()?.userId !== userId) {
      leavingRef.current = true;
      clearTabContext();
      announceSession({ type: 'signed-in', userId });
      void navigate({
        to: '/session-changed',
        search: { reason: 'account' },
        replace: true,
        ignoreBlocker: true,
      }).finally(() => queryClient.clear());
      return;
    }
    announceSession({ type: 'signed-in', userId });
    setSignedOut(false);
    const intent = pendingIntent.current;
    pendingIntent.current = null;
    setInterruptedPublish(false);
    if (intent === 'save') submit('save');
    else if (intent === 'publish') {
      // Permissions may have changed while signed out: the confirmation opens only once fresh ones
      // are loaded. The server checks the publish again either way.
      queryClient.fetchQuery({ ...shellQuery, staleTime: 0 }).then(
        (fresh) =>
          setConfirmPublish({
            allowed: fresh.connection?.permissions.includes('content:publish') ?? false,
          }),
        () =>
          toast.error('Could not check your permissions', {
            description: 'Nothing was published. Your changes are still in the page.',
          }),
      );
    } else {
      void queryClient.invalidateQueries({ queryKey: shellQuery.queryKey });
      toast.success('Signed in again', { description: 'Your changes are not saved yet.' });
    }
  };

  const blocker = useBlocker({
    shouldBlockFn: () => !leavingRef.current && !form.state.isDefaultValue,
    enableBeforeUnload: () => !form.state.isDefaultValue,
    withResolver: true,
  });

  const change = useMutation({
    mutationFn: (action: 'unpublish' | 'delete') =>
      changeOrvenEntryFn({ data: { id: saved?.entry.id ?? '', action } }),
    onSuccess: async (result, action) => {
      if (!result.ok) {
        toast.error('Not changed', { description: result.message });
        return;
      }
      void queryClient.invalidateQueries({ queryKey: qk.orven.entries(org) });
      void queryClient.invalidateQueries({ queryKey: qk.orven.overview(org) });
      if (action === 'delete' || !result.entry || !saved) {
        toast.success('Deleted');
        leavingRef.current = true;
        queryClient.removeQueries({ queryKey: qk.orven.entry(org, saved?.entry.id ?? '') });
        await navigate({ to: '/orven/content', search: { type: contentType.name } });
        return;
      }
      const next = { ...saved, entry: result.entry };
      setSaved(next);
      queryClient.setQueryData(qk.orven.entry(org, next.entry.id), next);
      toast.success('Unpublished');
    },
  });

  const status = saved?.entry.status ?? 'draft';
  const live = status === 'published';

  return (
    <>
      <form
        className="flex min-w-0 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          if (canSave) submit('save');
        }}
        aria-label={isNew ? `New ${contentType.label}` : `Edit “${saved?.entry.title ?? ''}”`}
      >
        <div className="sticky top-12 z-10 flex flex-wrap items-center gap-2 border-b border-border bg-background px-4 py-2 md:px-8">
          <Button
            variant="ghost"
            size="sm"
            render={<Link to="/orven/content" search={{ type: contentType.name }} />}
          >
            <ArrowLeftIcon data-icon="inline-start" />
            {contentType.pluralLabel}
          </Button>
          <span aria-hidden className="h-4 w-px bg-border" />
          <StatusBadge status={status} />
          {saved?.entry.hasUnpublishedChanges && live ? (
            <span className="text-xs text-muted-foreground">· unpublished changes</span>
          ) : null}
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {isSubmitting ? (
              <span className="inline-flex items-center gap-1.5">
                <Spinner className="size-3" /> Saving…
              </span>
            ) : dirty ? (
              'Unsaved changes'
            ) : saved ? (
              <>
                Saved <RelativeTime iso={saved.entry.updatedAt} /> · revision {saved.entry.revision}
              </>
            ) : (
              'Not saved yet'
            )}
          </p>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Button
              type="submit"
              variant="outline"
              size="sm"
              disabled={!canSave || isSubmitting || (!dirty && !isNew)}
            >
              Save
              <AppHotkeyKbd id="editor.save" className="ml-1" />
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!canSave || !canPublish || isSubmitting}
              onClick={() => submit('publish')}
              title={canPublish ? undefined : 'Your role cannot publish (content:publish).'}
            >
              <SendIcon data-icon="inline-start" />
              {live ? 'Publish changes' : 'Publish'}
            </Button>
            {saved ? (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      type="button"
                      variant="outline"
                      size="icon-sm"
                      aria-label="More actions"
                    >
                      <ChevronDownIcon />
                    </Button>
                  }
                />
                <DropdownMenuContent align="end" className="w-48">
                  {live ? (
                    <DropdownMenuItem
                      disabled={!canPublish || change.isPending}
                      onClick={() => change.mutate('unpublish')}
                    >
                      <EyeOffIcon />
                      Unpublish
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={!permissions.has('content:delete')}
                    onClick={() => setConfirmDelete(true)}
                  >
                    <Trash2Icon />
                    Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>
        </div>

        <div className="grid gap-8 px-4 py-6 md:px-8 xl:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="flex min-w-0 flex-col gap-5">
            {signedOut ? (
              <Alert variant="destructive" data-testid="signed-out-notice">
                <InfoIcon />
                <AlertTitle>Not saved: you are signed out</AlertTitle>
                <AlertDescription className="flex flex-wrap items-center gap-2">
                  Your changes exist only in this page. Sign in again to save them.
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setReauth('expired')}
                  >
                    Sign in again
                  </Button>
                </AlertDescription>
              </Alert>
            ) : null}
            {conflict ? (
              <Alert variant="destructive">
                <InfoIcon />
                <AlertTitle>Someone else saved this entry</AlertTitle>
                <AlertDescription>
                  OrvenCMS rejected the save because the entry has a newer revision. Copy your
                  changes, then reload the page to continue from the latest version.
                </AlertDescription>
              </Alert>
            ) : null}
            {!editable ? (
              <Alert>
                <InfoIcon />
                <AlertTitle>Title and slug only</AlertTitle>
                <AlertDescription>
                  This example edits the fields of blog posts. For {contentType.pluralLabel}, it
                  changes the title and slug and sends every other field back unchanged.
                </AlertDescription>
              </Alert>
            ) : null}

            <form.AppField
              name="title"
              listeners={{
                onChange: ({ value }) => {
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
                      placeholder={`Untitled ${contentType.label.toLowerCase()}`}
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

            <form.AppField name="slug">
              {(field) => (
                <field.TextField
                  label="Slug"
                  prefix="/"
                  inputClassName="font-mono text-xs"
                  description="Lowercase letters, numbers and hyphens. OrvenCMS checks that it is unique."
                />
              )}
            </form.AppField>

            {editable ? (
              <>
                <form.AppField name="excerpt">
                  {(field) => <field.TextareaField label="Excerpt" max={300} rows={2} />}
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
                        {bodyReadOnly ? (
                          <>
                            <Alert>
                              <InfoIcon />
                              <AlertTitle>Read-only body</AlertTitle>
                              <AlertDescription>
                                The stored text uses formatting Markdown cannot express (
                                {saved?.bodyLossy.join(', ')}). Saving here keeps it exactly as it
                                is.
                              </AlertDescription>
                            </Alert>
                            <MarkdownView
                              source={field.state.value}
                              className="border border-border p-4"
                            />
                          </>
                        ) : (
                          <MarkdownInput
                            id="field-body"
                            value={field.state.value}
                            onChange={field.handleChange}
                            onBlur={field.handleBlur}
                            invalid={show}
                          />
                        )}
                        <p className="text-xs text-muted-foreground">
                          Stored as OrvenCMS rich text: paragraphs, headings (##–####), quotes, flat
                          lists, bold, italic, code and links.
                        </p>
                        <FieldError errors={show ? errors : []} />
                      </Field>
                    );
                  }}
                </form.AppField>
              </>
            ) : null}
          </div>

          <aside
            className="flex flex-col gap-6 xl:border-l xl:border-border xl:pl-8"
            aria-label="Entry settings"
          >
            {saved ? (
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
                <dt className="text-muted-foreground">Created</dt>
                <dd className="num">{formatDateTime(saved.entry.createdAt)}</dd>
                {saved.entry.publishedAt ? (
                  <>
                    <dt className="text-muted-foreground">Published</dt>
                    <dd className="num">{formatDateTime(saved.entry.publishedAt)}</dd>
                  </>
                ) : null}
                <dt className="text-muted-foreground">Locale</dt>
                <dd className="font-mono">{saved.entry.locale}</dd>
                <dt className="text-muted-foreground">Template</dt>
                <dd className="font-mono">{saved.entry.template ?? '—'}</dd>
              </dl>
            ) : null}

            {editable ? (
              <>
                <form.AppField name="coverImageId">
                  {(field) => (
                    <Field>
                      <FieldLabel>Cover image</FieldLabel>
                      <CoverImagePicker value={field.state.value} onChange={field.handleChange} />
                      <FieldError errors={toFieldErrors(field.state.meta.errors)} />
                    </Field>
                  )}
                </form.AppField>
                <div className="flex flex-col gap-4">
                  <h2 className="text-sm font-medium">Search engines</h2>
                  <form.AppField name="seoTitle">
                    {(field) => <field.TextField label="Meta title" max={70} />}
                  </form.AppField>
                  <form.AppField name="seoDescription">
                    {(field) => <field.TextareaField label="Meta description" max={160} rows={3} />}
                  </form.AppField>
                </div>
              </>
            ) : null}

            {saved && saved.preservedFields.length > 0 ? (
              <div className="flex flex-col gap-2 text-xs">
                <h2 className="text-sm font-medium">Kept as stored</h2>
                <p className="text-muted-foreground">
                  Not edited here. Saving sends these fields back to OrvenCMS unchanged.
                </p>
                <ul className="flex flex-wrap gap-1">
                  {saved.preservedFields.map((name) => (
                    <li key={name} className="border border-border px-1.5 py-0.5 font-mono">
                      {name}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </aside>
        </div>

        <ConfirmDialog
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          title={`Delete “${saved?.entry.title ?? ''}”?`}
          description="OrvenCMS deletes the entry and its version history. This cannot be undone."
          confirmLabel="Delete"
          onConfirm={() => change.mutateAsync('delete')}
        />

        <AlertDialog
          open={blocker.status === 'blocked'}
          onOpenChange={(open) => !open && blocker.reset?.()}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Leave without saving?</AlertDialogTitle>
              <AlertDialogDescription>
                Your changes to this entry are not saved.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel onClick={() => blocker.reset?.()}>Keep editing</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={() => blocker.proceed?.()}>
                Discard changes
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </form>
      <ReauthDialog
        open={reauth !== null}
        email={shell.user.email}
        reason={reauth ?? 'expired'}
        onSignedIn={onSignedInAgain}
        onCancel={() => {
          setReauth(null);
          setSignedOut(true);
          // "Not now" ends the interrupted publish. A later sign-in may retry a save, never a
          // publish the user walked away from.
          if (pendingIntent.current === 'publish') pendingIntent.current = null;
          setInterruptedPublish(false);
        }}
        pendingPublish={interruptedPublish}
      />
      <ConfirmDialog
        open={confirmPublish !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmPublish(null);
        }}
        title="Publish now?"
        description={
          confirmPublish?.allowed
            ? 'Your session ended while you were publishing, so nothing was published. Publish the current version of this page now, including any changes made since?'
            : 'Your session ended while you were publishing, so nothing was published. Your account can no longer publish this entry. Save it as a draft instead.'
        }
        confirmLabel={confirmPublish?.allowed ? 'Publish' : 'Close'}
        destructive={false}
        onConfirm={confirmPublish?.allowed ? () => submit('publish') : () => undefined}
      />
    </>
  );
}

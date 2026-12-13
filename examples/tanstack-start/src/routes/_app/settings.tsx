import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { createFileRoute, useBlocker, useLocation, useRouter } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useServerFn } from '@tanstack/react-start';
import { useStore } from '@tanstack/react-form';
import { useAppHotkeyList, useCustomHotkeys, useHotkeyRecorder } from '@tanstack/react-hotkeys';
import type { RegisteredAppHotkeyListItem } from '@tanstack/react-hotkeys';
import { MonitorIcon, MoonIcon, RotateCcwIcon, SunIcon } from 'lucide-react';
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
import { FieldGroup } from '@/components/ui/field';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui/toast';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { HotkeyKeys, resolveBinding } from '@/components/app/hotkey-kbd';
import { Page, PageHeader } from '@/components/app/page-header';
import { ErrorState, PageSkeleton } from '@/components/app/route-states';
import { useAppForm } from '@/integrations/form';
import { CONTENT_TYPES, CONTENT_TYPE_LABELS, workspaceSettingsSchema } from '@/lib/domain';
import type { WorkspaceSettings } from '@/lib/domain';
import { formatNumber } from '@/lib/format';
import { lookupsQuery, settingsQuery, shellQuery } from '@/lib/queries';
import { qk } from '@/lib/query-keys';
import { THEMES, useTheme } from '@/lib/theme';
import type { Theme } from '@/lib/theme';
import type { ShellData } from '@/lib/types';
import { cn } from '@/lib/utils';
import { resetDemoDataFn, updateSettingsFn } from '@/server/functions/workspace.functions';

export const Route = createFileRoute('/_app/settings')({
  loader: ({ context }) =>
    // Workspace settings and demo data exist only in the local demo.
    context.mode === 'demo'
      ? Promise.all([
          context.queryClient.ensureQueryData(settingsQuery(context.workspaceId)),
          context.queryClient.ensureQueryData(lookupsQuery(context.workspaceId)),
        ])
      : undefined,
  staticData: { crumb: 'Settings' },
  head: () => ({ meta: [{ title: 'Settings · OrvenCMS' }] }),
  pendingComponent: PageSkeleton,
  component: SettingsPage,
});

const DEMO_SECTIONS = [
  { id: 'workspace', label: 'Workspace' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'shortcuts', label: 'Keyboard shortcuts' },
  { id: 'data', label: 'Demo data' },
] as const;

const CONNECTED_SECTIONS = [
  { id: 'connection', label: 'Connection' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'shortcuts', label: 'Keyboard shortcuts' },
] as const;

function SettingsPage() {
  const { workspaceId, mode, shell } = Route.useRouteContext();
  const demo = mode === 'demo';
  const settings = useQuery({ ...settingsQuery(workspaceId), enabled: demo });
  const sections = demo ? DEMO_SECTIONS : CONNECTED_SECTIONS;
  const hash = useLocation({ select: (location) => location.hash });

  // Deep links such as /settings#shortcuts scroll to the section once it has rendered.
  useEffect(() => {
    if (hash) document.getElementById(hash)?.scrollIntoView({ block: 'start' });
  }, [hash]);

  return (
    <Page>
      <PageHeader
        title="Settings"
        description={
          demo
            ? 'Workspace details for everyone, and preferences for this browser.'
            : 'The OrvenCMS connection, and preferences for this browser.'
        }
      />
      <div className="grid gap-10 lg:grid-cols-[12rem_minmax(0,1fr)]">
        <nav aria-label="Settings sections" className="hidden lg:block">
          <ul className="sticky top-20 flex flex-col gap-1 text-sm">
            {sections.map((section) => (
              <li key={section.id}>
                <a
                  href={`#${section.id}`}
                  className={cn(
                    'block border-l-2 px-3 py-1 text-muted-foreground hover:text-foreground',
                    hash === section.id ? 'border-primary text-foreground' : 'border-transparent',
                  )}
                >
                  {section.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="flex min-w-0 flex-col gap-12">
          {demo ? (
            <Section
              id="workspace"
              title="Workspace"
              description="Shared by everyone in this workspace."
            >
              {settings.isError ? (
                <ErrorState error={settings.error} onRetry={() => void settings.refetch()} />
              ) : settings.data ? (
                <WorkspaceForm
                  key={workspaceId}
                  initial={settings.data}
                  workspaceId={workspaceId}
                />
              ) : null}
            </Section>
          ) : (
            <Section
              id="connection"
              title="Connection"
              description="Set on the server (ORVEN_SHOWCASE_MODE, ORVEN_API_URL). Every visitor signs in with their own OrvenCMS account; the session stays on the server."
            >
              <ConnectionDetails shell={shell} />
            </Section>
          )}
          <Section id="appearance" title="Appearance" description="Stored in this browser only.">
            <ThemeSetting />
          </Section>
          <Section
            id="shortcuts"
            title="Keyboard shortcuts"
            description="Choose Change, then press the new keys. Sequences such as G then D: press each step, then Enter. Escape cancels. Saved in this browser."
          >
            <ShortcutSettings />
          </Section>
          {demo ? (
            <Section
              id="data"
              title="Demo data"
              description="This example runs on a local SQLite file. Resetting restores the seeded workspaces."
            >
              <ResetData />
            </Section>
          ) : null}
        </div>
      </div>
    </Page>
  );
}

function ConnectionDetails({ shell }: { shell: ShellData }) {
  const connection = shell.connection;
  if (!connection) return null;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
      <dt className="text-muted-foreground">Server</dt>
      <dd className="font-mono">{connection.apiHost}</dd>
      <dt className="text-muted-foreground">Organization</dt>
      <dd>{shell.workspace.name}</dd>
      <dt className="text-muted-foreground">Locale</dt>
      <dd className="font-mono">{connection.locale}</dd>
      <dt className="text-muted-foreground">Roles</dt>
      <dd>{connection.roles.join(', ') || 'none'}</dd>
      <dt className="text-muted-foreground">Permissions</dt>
      <dd className="flex flex-wrap gap-1">
        {connection.permissions.map((permission) => (
          <span key={permission} className="border border-border px-1.5 py-0.5 font-mono text-xs">
            {permission}
          </span>
        ))}
      </dd>
    </dl>
  );
}

function Section({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-20">
      <header className="mb-5 border-b border-border pb-3">
        <h2 id={`${id}-title`} className="text-base font-semibold">
          {title}
        </h2>
        <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>
      </header>
      {children}
    </section>
  );
}

function WorkspaceForm({
  initial,
  workspaceId,
}: {
  initial: WorkspaceSettings;
  workspaceId: string;
}) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const update = useServerFn(updateSettingsFn);
  const lookups = useQuery(lookupsQuery(workspaceId));
  const authorOptions = (lookups.data?.authors ?? []).map((a) => ({ value: a.id, label: a.name }));
  const typeOptions = CONTENT_TYPES.map((t) => ({ value: t, label: CONTENT_TYPE_LABELS[t] }));

  const form = useAppForm({
    formId: 'workspace-settings',
    defaultValues: initial,
    validators: { onChange: workspaceSettingsSchema },
    onSubmit: async ({ value, formApi }) => {
      const result = await update({ data: value });
      if (!result.ok) {
        for (const [name, message] of Object.entries(result.fieldErrors ?? {})) {
          if (name in value) {
            formApi.setFieldMeta(name as keyof WorkspaceSettings, (prev) => ({
              ...prev,
              isTouched: true,
              errorMap: { ...prev.errorMap, onSubmit: message },
            }));
          }
        }
        toast.error('Settings not saved', { description: result.message });
        return;
      }
      formApi.reset(value);
      queryClient.setQueryData(qk.settings(workspaceId), value);
      // The workspace name appears in the shell (switcher, sidebar): refresh it.
      await queryClient.invalidateQueries({ queryKey: shellQuery.queryKey });
      await router.invalidate();
      toast.success('Settings saved');
    },
  });
  const isDefault = useStore(form.store, (s) => s.isDefaultValue);
  const isSubmitting = useStore(form.store, (s) => s.isSubmitting);

  const blocker = useBlocker({
    shouldBlockFn: () => !form.state.isDefaultValue,
    enableBeforeUnload: () => !form.state.isDefaultValue,
    withResolver: true,
  });

  return (
    <>
      <form
        noValidate
        className="flex max-w-2xl flex-col gap-6"
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <FieldGroup>
          <form.AppField name="name">
            {(field) => <field.TextField label="Workspace name" max={60} />}
          </form.AppField>
          <form.AppField name="description">
            {(field) => <field.TextareaField label="Description" max={240} rows={2} />}
          </form.AppField>
          <div className="grid gap-6 sm:grid-cols-2">
            <form.AppField name="defaultContentType">
              {(field) => <field.SelectField label="Default content type" options={typeOptions} />}
            </form.AppField>
            <form.AppField name="defaultAuthorId">
              {(field) => (
                <field.SelectField
                  label="Default author"
                  options={authorOptions}
                  nullable
                  nullLabel="The person writing"
                />
              )}
            </form.AppField>
          </div>
          <form.AppField name="previewBaseUrl">
            {(field) => (
              <field.TextField
                label="Preview base URL"
                placeholder="https://www.example.com"
                description="Where your front end renders drafts. Leave empty to use the built-in preview."
              />
            )}
          </form.AppField>
        </FieldGroup>
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={isDefault || isSubmitting}>
            {isSubmitting ? <Spinner data-icon="inline-start" /> : null}
            Save settings
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={isDefault || isSubmitting}
            onClick={() => form.reset()}
          >
            Discard changes
          </Button>
          <span className="text-xs text-muted-foreground" aria-live="polite">
            {isDefault ? 'All changes saved' : 'Unsaved changes'}
          </span>
        </div>
      </form>
      <AlertDialog
        open={blocker.status === 'blocked'}
        onOpenChange={(open) => !open && blocker.reset?.()}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Leave without saving?</AlertDialogTitle>
            <AlertDialogDescription>
              Your changes to the workspace settings will be lost.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => blocker.proceed?.()}>
              Leave
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

const THEME_ICONS: Record<Theme, ReactNode> = {
  light: <SunIcon />,
  dark: <MoonIcon />,
  system: <MonitorIcon />,
};

function ThemeSetting() {
  const { theme, setTheme } = useTheme();
  return (
    <div className="flex flex-col gap-2">
      <span id="theme-label" className="text-sm font-medium">
        Colour theme
      </span>
      <ToggleGroup
        aria-labelledby="theme-label"
        variant="outline"
        value={[theme]}
        onValueChange={(value) => {
          const next = value[0];
          if (next && (THEMES as readonly string[]).includes(next)) setTheme(next as Theme);
        }}
      >
        {THEMES.map((t) => (
          <ToggleGroupItem key={t} value={t} className="gap-2 px-3 capitalize">
            {THEME_ICONS[t]}
            {t}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <p className="text-xs text-muted-foreground">
        System follows your operating system and switches with it.
      </p>
    </div>
  );
}

function ShortcutSettings() {
  const list = useAppHotkeyList();
  const { customHotkeys, resetCustomHotkeys } = useCustomHotkeys();
  const customCount = Object.keys(customHotkeys).length;
  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <ul className="divide-y divide-border border-y border-border">
        {list.map((item) => (
          <ShortcutRow key={item.appHotkey.id} item={item} />
        ))}
      </ul>
      <div className="flex items-center gap-3">
        <Button
          variant="outline"
          size="sm"
          disabled={customCount === 0}
          onClick={() => {
            resetCustomHotkeys();
            toast.success('Shortcuts restored to the defaults');
          }}
        >
          <RotateCcwIcon data-icon="inline-start" />
          Restore all defaults
        </Button>
        <span className="num text-xs text-muted-foreground">
          {customCount === 0 ? 'Using the defaults' : `${formatNumber(customCount)} changed`}
        </span>
      </div>
    </div>
  );
}

function ShortcutRow({ item }: { item: RegisteredAppHotkeyListItem }) {
  const { setCustomHotkey, resetCustomHotkey, findConflicts } = useCustomHotkeys();
  const [message, setMessage] = useState<string | null>(null);
  const id = item.appHotkey.id;
  const recorder = useHotkeyRecorder({
    maxSteps: 2,
    idleTimeoutMs: 1500,
    validate: (hotkey, context) => {
      const conflicts = findConflicts(id, hotkey, context);
      const first = conflicts[0];
      return first ? `Already used by “${first.meta?.name ?? first.id}”.` : true;
    },
    onReject: (rejection) =>
      setMessage(rejection.message ?? `That shortcut can't be used (${rejection.reason}).`),
    onRecord: (hotkey, context) => {
      const conflicts = setCustomHotkey(id, hotkey, context);
      if (conflicts.length === 0) {
        setMessage(null);
        toast.success(`${item.appHotkey.meta?.name ?? id}: shortcut changed`);
      }
    },
    onCancel: () => setMessage(null),
  });
  const binding = resolveBinding(item.appHotkey.hotkey);
  const steps = recorder.steps;

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="text-sm">
          {item.appHotkey.meta?.name}
          {item.isCustom ? (
            <span className="ml-2 text-xs text-muted-foreground">(custom)</span>
          ) : null}
        </p>
        {item.appHotkey.meta?.description ? (
          <p className="text-xs text-muted-foreground">{item.appHotkey.meta.description}</p>
        ) : null}
        {message ? (
          <p role="alert" className="text-xs text-destructive">
            {message}
          </p>
        ) : null}
      </div>
      <div className="flex items-center gap-2" aria-live="polite">
        {recorder.isRecording ? (
          <span className="text-xs text-primary">
            {steps.length > 0 ? <HotkeyKeys hotkey={steps} /> : 'Press keys…'}
          </span>
        ) : binding ? (
          <HotkeyKeys hotkey={binding} />
        ) : (
          <span className="text-xs text-muted-foreground">Unassigned</span>
        )}
      </div>
      <div className="flex items-center gap-1">
        {recorder.isRecording ? (
          <Button size="sm" variant="ghost" onClick={recorder.cancelRecording}>
            Cancel
          </Button>
        ) : (
          <Button
            size="sm"
            variant="outline"
            aria-label={`Change shortcut for ${item.appHotkey.meta?.name ?? id}`}
            onClick={() => {
              setMessage(null);
              recorder.startRecording();
            }}
          >
            Change
          </Button>
        )}
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={`Restore default shortcut for ${item.appHotkey.meta?.name ?? id}`}
          disabled={!item.isCustom || recorder.isRecording}
          onClick={() => {
            resetCustomHotkey(id);
            setMessage(null);
          }}
        >
          <RotateCcwIcon />
        </Button>
      </div>
    </li>
  );
}

function ResetData() {
  const queryClient = useQueryClient();
  const router = useRouter();
  const reset = useServerFn(resetDemoDataFn);
  const [open, setOpen] = useState(false);
  return (
    <div className="flex max-w-2xl flex-col items-start gap-3">
      <p className="text-sm text-muted-foreground">
        Deletes every change and upload made in this demo, in all workspaces, then seeds the content
        again. Your theme and shortcuts are kept.
      </p>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <RotateCcwIcon data-icon="inline-start" />
        Reset demo data
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Reset all demo data?"
        description="Entries, media, collections and members return to the seeded state. Uploaded files are deleted. This can't be undone."
        confirmLabel="Reset demo data"
        onConfirm={async () => {
          try {
            const result = await reset({ data: { confirm: 'reset' } });
            queryClient.clear();
            await router.invalidate();
            toast.success('Demo data reset', {
              description: `${formatNumber(result.entries)} entries and ${formatNumber(result.media)} files restored.`,
            });
          } catch (error) {
            toast.error('Reset failed', {
              description: error instanceof Error ? error.message : 'Try again.',
            });
          }
        }}
      />
    </div>
  );
}

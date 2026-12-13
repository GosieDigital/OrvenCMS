import { useMemo, useState } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useServerFn } from '@tanstack/react-start';
import { useStore } from '@tanstack/react-form';
import { InfoIcon, SearchIcon, UserPlusIcon } from 'lucide-react';
import { z } from 'zod';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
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
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui/toast';
import { ClientTable, clientColumnHelper } from '@/components/app/client-table';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { HighlightMatches } from '@/components/app/highlight-matches';
import { Page, PageHeader } from '@/components/app/page-header';
import { RelativeTime } from '@/components/app/relative-time';
import { ErrorState, PageSkeleton } from '@/components/app/route-states';
import { SimpleSelect } from '@/components/app/simple-select';
import { useAppForm } from '@/integrations/form';
import { USER_ROLES, USER_ROLE_LABELS } from '@/lib/domain';
import type { UserRole } from '@/lib/domain';
import { formatDate, formatNumber, initials } from '@/lib/format';
import { usersQuery } from '@/lib/queries';
import { qk } from '@/lib/query-keys';
import { searchTerms } from '@/lib/search-terms';
import type { UserSummary } from '@/lib/types';
import { changeRoleFn, inviteUserFn } from '@/server/functions/workspace.functions';

export const Route = createFileRoute('/_app/users')({
  loader: ({ context }) => context.queryClient.ensureQueryData(usersQuery()),
  staticData: { crumb: 'Users' },
  head: () => ({ meta: [{ title: 'Users · OrvenCMS' }] }),
  pendingComponent: PageSkeleton,
  component: UsersPage,
});

const ROLE_OPTIONS = USER_ROLES.map((role) => ({ value: role, label: USER_ROLE_LABELS[role] }));
const INVITE_ROLE_OPTIONS = ROLE_OPTIONS.filter((o) => o.value !== 'owner');

const ROLE_HELP: Record<UserRole, string> = {
  owner: 'Everything, including billing and deleting the workspace.',
  admin: 'Manages members, settings and all content.',
  editor: 'Writes, reviews and publishes content.',
  viewer: 'Reads content and previews; changes nothing.',
};

function UsersPage() {
  const { shell } = Route.useRouteContext();
  const query = useQuery(usersQuery());
  const queryClient = useQueryClient();
  const changeRole = useServerFn(changeRoleFn);
  const [filter, setFilter] = useState('');
  const [inviting, setInviting] = useState(false);
  const [pendingRole, setPendingRole] = useState<{ user: UserSummary; role: UserRole } | null>(
    null,
  );
  const users = query.data ?? [];

  const roleMutation = useMutation({
    mutationFn: async ({ user, role }: { user: UserSummary; role: UserRole }) => {
      const result = await changeRole({ data: { id: user.id, role } });
      if (!result.ok) throw new Error(result.message);
      return { user, role };
    },
    onSuccess: ({ user, role }) =>
      toast.success(`${user.name} is now ${USER_ROLE_LABELS[role].toLowerCase()}`),
    onError: (error) => toast.error('Role not changed', { description: error.message }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: qk.users() }),
  });

  const mutateRole = roleMutation.mutate;
  const columns = useMemo(() => {
    const terms = searchTerms(filter);
    const helper = clientColumnHelper<UserSummary>();
    return helper.columns([
      helper.accessor('name', {
        header: 'Member',
        cell: (info) => {
          const user = info.row.original;
          return (
            <div className="flex items-center gap-3">
              <span
                aria-hidden
                className="flex size-8 shrink-0 items-center justify-center bg-muted font-mono text-xs"
              >
                {initials(user.name)}
              </span>
              <div className="min-w-0">
                <span className="flex items-center gap-2 font-medium">
                  <HighlightMatches text={user.name} terms={terms} />
                  {user.id === shell.user.id ? <Badge variant="outline">You</Badge> : null}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  <HighlightMatches text={user.email} terms={terms} />
                  {user.title ? ` · ${user.title}` : ''}
                </span>
              </div>
            </div>
          );
        },
      }),
      helper.accessor('role', {
        header: 'Role',
        cell: (info) => {
          const user = info.row.original;
          return (
            <SimpleSelect
              size="sm"
              className="w-28"
              ariaLabel={`Role for ${user.name}`}
              value={user.role}
              options={ROLE_OPTIONS}
              disabled={roleMutation.isPending}
              onChange={(role) => {
                if (!role || role === user.role) return;
                // Demotions that remove access deserve a second look; promotions apply at once.
                if (user.role === 'owner' || user.id === shell.user.id)
                  setPendingRole({ user, role });
                else mutateRole({ user, role });
              }}
            />
          );
        },
      }),
      helper.accessor('status', {
        header: 'Status',
        cell: (info) =>
          info.getValue() === 'invited' ? (
            <Badge variant="secondary">Invited</Badge>
          ) : (
            <span className="text-xs text-muted-foreground">Active</span>
          ),
      }),
      helper.accessor((row) => row.lastActiveAt ?? '', {
        id: 'lastActiveAt',
        header: 'Last active',
        cell: (info) =>
          info.row.original.lastActiveAt ? (
            <RelativeTime iso={info.row.original.lastActiveAt} className="text-muted-foreground" />
          ) : (
            <span className="text-muted-foreground">Never</span>
          ),
      }),
      helper.accessor('createdAt', {
        header: 'Joined',
        cell: (info) => (
          <span className="num text-muted-foreground">{formatDate(info.getValue())}</span>
        ),
      }),
    ]);
  }, [filter, shell.user.id, roleMutation.isPending, mutateRole]);

  return (
    <Page>
      <PageHeader
        title="Users"
        description="Members of this OrvenCMS installation and what each may do."
        actions={
          <Button onClick={() => setInviting(true)}>
            <UserPlusIcon data-icon="inline-start" />
            Invite member
          </Button>
        }
      />
      <Alert>
        <InfoIcon />
        <AlertTitle>Local demo: roles are recorded, not enforced</AlertTitle>
        <AlertDescription>
          This example has no sign-in. Everyone acts as {shell.user.name}, and no invitation email
          is sent. The production server in this repository enforces roles on every request.
        </AlertDescription>
      </Alert>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <InputGroup className="w-full max-w-xs">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="Filter by name or email"
            aria-label="Filter members"
          />
        </InputGroup>
        <p className="num text-xs text-muted-foreground">
          {USER_ROLES.map(
            (role) =>
              `${formatNumber(users.filter((u) => u.role === role).length)} ${USER_ROLE_LABELS[role].toLowerCase()}`,
          ).join(' · ')}
        </p>
      </div>
      {query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <ClientTable
          caption="Members"
          data={users}
          columns={columns}
          globalFilter={filter}
          initialSorting={[{ id: 'name', desc: false }]}
          getRowId={(row) => row.id}
          empty={filter ? `No members match “${filter}”.` : 'No members yet.'}
        />
      )}
      <dl className="grid gap-x-8 gap-y-3 border-t border-border pt-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
        {USER_ROLES.map((role) => (
          <div key={role}>
            <dt className="font-medium">{USER_ROLE_LABELS[role]}</dt>
            <dd className="text-muted-foreground">{ROLE_HELP[role]}</dd>
          </div>
        ))}
      </dl>
      <InviteDialog open={inviting} onOpenChange={setInviting} />
      <ConfirmDialog
        open={pendingRole !== null}
        onOpenChange={(open) => !open && setPendingRole(null)}
        title={
          pendingRole?.user.id === shell.user.id
            ? `Change your own role to ${USER_ROLE_LABELS[pendingRole.role].toLowerCase()}?`
            : `Change ${pendingRole?.user.name ?? ''} from owner?`
        }
        description="With fewer permissions they may lose access to settings or members. A workspace always keeps at least one owner."
        confirmLabel="Change role"
        onConfirm={async () => {
          if (pendingRole) await roleMutation.mutateAsync(pendingRole).catch(() => undefined);
        }}
      />
    </Page>
  );
}

const inviteSchema = z.object({
  name: z.string().trim().min(2, 'Use at least 2 characters.').max(80),
  email: z.email('Enter a valid email address.'),
  title: z.string().trim().max(80),
  role: z.enum(['admin', 'editor', 'viewer']),
});

const INVITE_DEFAULTS: z.input<typeof inviteSchema> = {
  name: '',
  email: '',
  title: '',
  role: 'editor',
};

function InviteDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {open ? <InviteForm onDone={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function InviteForm({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient();
  const invite = useServerFn(inviteUserFn);
  const form = useAppForm({
    defaultValues: INVITE_DEFAULTS,
    validators: { onChange: inviteSchema },
    onSubmit: async ({ value, formApi }) => {
      const result = await invite({ data: value });
      if (!result.ok) {
        if (result.fieldErrors?.email) {
          formApi.setFieldMeta('email', (prev) => ({
            ...prev,
            isTouched: true,
            errorMap: { ...prev.errorMap, onSubmit: result.fieldErrors?.email },
          }));
        }
        toast.error('Not invited', { description: result.message });
        return;
      }
      toast.success(`Invited ${value.name}`, {
        description: 'Recorded as invited. No email is sent in the demo.',
      });
      await queryClient.invalidateQueries({ queryKey: qk.users() });
      onDone();
    },
  });
  const isSubmitting = useStore(form.store, (s) => s.isSubmitting);
  return (
    <form
      noValidate
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <DialogHeader>
        <DialogTitle>Invite a member</DialogTitle>
        <DialogDescription>
          Owners are made by changing a role later, never by invitation.
        </DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <form.AppField name="name">{(field) => <field.TextField label="Name" />}</form.AppField>
        <form.AppField name="email">
          {(field) => <field.TextField label="Email" placeholder="name@example.com" />}
        </form.AppField>
        <form.AppField name="title">
          {(field) => <field.TextField label="Job title" placeholder="Optional" />}
        </form.AppField>
        <form.AppField name="role">
          {(field) => <field.SelectField label="Role" options={INVITE_ROLE_OPTIONS} />}
        </form.AppField>
      </FieldGroup>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={isSubmitting}>
          Cancel
        </Button>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? <Spinner data-icon="inline-start" /> : null}
          Send invite
        </Button>
      </DialogFooter>
    </form>
  );
}

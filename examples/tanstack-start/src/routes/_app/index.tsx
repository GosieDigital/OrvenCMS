import { createFileRoute, Link } from '@tanstack/react-router';
import { useSuspenseQuery } from '@tanstack/react-query';
import { ArrowRightIcon, PlusIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { AppHotkeyKbd } from '@/components/app/hotkey-kbd';
import { Page, PageHeader } from '@/components/app/page-header';
import { PageSkeleton } from '@/components/app/route-states';
import { RelativeTime } from '@/components/app/relative-time';
import { StatusBadge } from '@/components/app/status-badge';
import { WeeklyBars } from '@/components/dashboard/weekly-bars';
import { describeActivity } from '@/components/shell/app-header';
import { CONTENT_STATUSES, CONTENT_STATUS_LABELS, CONTENT_TYPE_LABELS } from '@/lib/domain';
import { formatCompact, formatDateTime, formatNumber } from '@/lib/format';
import { dashboardQuery, orvenOverviewQuery, shellQuery } from '@/lib/queries';
import { ConnectedOverview } from '@/components/orven/connected-overview';
import type { ContentListRow } from '@/lib/types';

export const Route = createFileRoute('/_app/')({
  loader: ({ context }) =>
    context.mode === 'connected'
      ? context.queryClient.ensureQueryData(orvenOverviewQuery(context.workspaceId))
      : context.queryClient.ensureQueryData(dashboardQuery(context.workspaceId)),
  staticData: { crumb: 'Overview' },
  head: () => ({ meta: [{ title: 'Overview · OrvenCMS' }] }),
  pendingComponent: PageSkeleton,
  component: OverviewPage,
});

function Section({
  title,
  action,
  children,
  className,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={className}>
      <div className="mb-2 flex items-baseline justify-between gap-2 border-b border-foreground/80 pb-1.5">
        <h2 className="text-sm font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function EntryList({
  rows,
  meta,
  empty,
}: {
  rows: ContentListRow[];
  meta: (row: ContentListRow) => ReactNode;
  empty: string;
}) {
  if (rows.length === 0) return <p className="py-4 text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="divide-y divide-border">
      {rows.map((row) => (
        <li key={row.id} className="flex items-center justify-between gap-3 py-2">
          <div className="min-w-0">
            <Link
              to="/content/$id"
              params={{ id: row.id }}
              className="block truncate text-sm font-medium underline-offset-4 hover:underline"
            >
              {row.title}
            </Link>
            <p className="truncate text-xs text-muted-foreground">
              {row.authorName} · {CONTENT_TYPE_LABELS[row.type]}
            </p>
          </div>
          <div className="shrink-0 text-right text-xs">{meta(row)}</div>
        </li>
      ))}
    </ul>
  );
}

const SeeAll = ({
  to,
  search,
  label,
}: {
  to: '/content' | '/activity';
  search?: Record<string, unknown>;
  label: string;
}) => (
  <Link
    to={to}
    search={search}
    className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
  >
    {label}
    <ArrowRightIcon className="size-3" />
  </Link>
);

function OverviewPage() {
  const { workspaceId, mode } = Route.useRouteContext();
  return mode === 'connected' ? <ConnectedOverview org={workspaceId} /> : <Overview />;
}

function Overview() {
  const { workspaceId } = Route.useRouteContext();
  const { data } = useSuspenseQuery(dashboardQuery(workspaceId));
  const { data: shell } = useSuspenseQuery(shellQuery);
  const typeMax = Math.max(1, ...data.typeBreakdown.map((t) => t.count));

  return (
    <Page>
      <PageHeader
        title={shell.workspace.name}
        description={shell.workspace.description}
        actions={
          <Button render={<Link to="/content/new" />}>
            <PlusIcon data-icon="inline-start" />
            New entry
            <AppHotkeyKbd
              id="content.new"
              className="ml-1 [&_kbd]:bg-primary-foreground/15 [&_kbd]:text-primary-foreground"
            />
          </Button>
        }
      />

      {/* Status ledger: each figure is a link to the matching filtered list. */}
      <dl className="grid grid-cols-2 border-y border-border sm:grid-cols-3 lg:grid-cols-6">
        <div className="border-border p-4 lg:border-r">
          <dt className="text-xs text-muted-foreground">All entries</dt>
          <dd className="num mt-1 text-2xl">
            <Link to="/content" className="hover:underline">
              {formatNumber(data.totals.all)}
            </Link>
          </dd>
        </div>
        {CONTENT_STATUSES.map((status) => (
          <div key={status} className="border-border p-4 lg:border-r lg:last:border-r-0">
            <dt className="text-xs text-muted-foreground">
              <StatusBadge status={status} className="text-muted-foreground" />
            </dt>
            <dd className="num mt-1 text-2xl">
              <Link
                to="/content"
                search={{ status: [status] }}
                className="hover:underline"
                aria-label={`${data.totals[status]} ${CONTENT_STATUS_LABELS[status]}`}
              >
                {formatNumber(data.totals[status])}
              </Link>
            </dd>
          </div>
        ))}
      </dl>

      <div className="grid gap-x-10 gap-y-8 lg:grid-cols-3">
        <Section
          title="Published per week"
          className="lg:col-span-2"
          action={
            <span className="text-xs text-muted-foreground">
              last 12 weeks, by first publication
            </span>
          }
        >
          <WeeklyBars data={data.publishedByWeek} />
          <p className="mt-3 text-sm text-muted-foreground">
            Entries first published in the last 90 days have{' '}
            <span className="num text-foreground">{formatNumber(data.viewsLast90)}</span> recorded
            views between them.
          </p>
        </Section>

        <Section title="By content type">
          <ul className="flex flex-col gap-2.5">
            {data.typeBreakdown.map((t) => (
              <li key={t.type}>
                <Link
                  to="/content"
                  search={{ type: [t.type] }}
                  className="group flex flex-col gap-1"
                >
                  <span className="flex justify-between text-sm">
                    <span className="group-hover:underline">{CONTENT_TYPE_LABELS[t.type]}</span>
                    <span className="num text-muted-foreground">{formatNumber(t.count)}</span>
                  </span>
                  <span className="h-1.5 bg-muted">
                    <span
                      className="block h-full bg-foreground/70"
                      style={{ width: `${(t.count / typeMax) * 100}%` }}
                    />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>

        <Section
          title="Waiting for review"
          action={<SeeAll to="/content" search={{ status: ['in_review'] }} label="All in review" />}
        >
          <EntryList
            rows={data.inReview}
            empty="Nothing is waiting for review."
            meta={(row) => <RelativeTime iso={row.updatedAt} className="text-muted-foreground" />}
          />
        </Section>

        <Section
          title="Scheduled next"
          action={
            <SeeAll
              to="/content"
              search={{ status: ['scheduled'], sort: 'updatedAt', dir: 'asc' }}
              label="All scheduled"
            />
          }
        >
          <EntryList
            rows={data.upcoming}
            empty="Nothing is scheduled."
            meta={(row) => <span className="num">{formatDateTime(row.scheduledFor)}</span>}
          />
        </Section>

        <Section title="Recently edited" action={<SeeAll to="/content" label="All content" />}>
          <EntryList
            rows={data.recentlyEdited}
            empty="No entries yet."
            meta={(row) => (
              <span className="flex flex-col items-end gap-0.5">
                <StatusBadge status={row.status} />
                <RelativeTime iso={row.updatedAt} className="text-muted-foreground" />
              </span>
            )}
          />
        </Section>

        <Section title="Most read" className="lg:col-span-2">
          <EntryList
            rows={data.topByViews}
            empty="No published entries yet."
            meta={(row) => <span className="num">{formatCompact(row.views)} views</span>}
          />
        </Section>

        <Section title="Latest activity" action={<SeeAll to="/activity" label="Activity log" />}>
          <ul className="divide-y divide-border">
            {data.recentActivity.map((item) => (
              <li key={item.id} className="py-2 text-sm">
                <p className="text-pretty">{describeActivity(item)}</p>
                <RelativeTime iso={item.createdAt} className="text-xs text-muted-foreground" />
              </li>
            ))}
          </ul>
        </Section>
      </div>
    </Page>
  );
}

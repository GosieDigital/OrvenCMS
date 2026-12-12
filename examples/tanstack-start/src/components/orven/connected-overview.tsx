import { Link } from '@tanstack/react-router';
import { useSuspenseQuery } from '@tanstack/react-query';
import { FilePlusIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Page, PageHeader } from '@/components/app/page-header';
import { formatNumber } from '@/lib/format';
import { orvenOverviewQuery } from '@/lib/queries';
import { useOrvenPermissions } from './use-orven-permissions';

/** "200+" when the count stopped at the first page; the API reports no totals. */
const countLabel = (count: number, more: boolean) => `${formatNumber(count)}${more ? '+' : ''}`;

/**
 * Connected-mode overview: what the signed-in user can see in the active OrvenCMS organization. Counts
 * come from the first page of each list (up to 200), because the API has no totals endpoint.
 */
export function ConnectedOverview({ org }: { org: string }) {
  const { data } = useSuspenseQuery(orvenOverviewQuery(org));
  const permissions = useOrvenPermissions();
  const editable = data.contentTypes.find((t) => t.editable);

  return (
    <Page>
      <PageHeader
        title={data.organization.name}
        description={`Connected to OrvenCMS at ${data.apiHost} · locale ${data.organization.defaultLocale} · ${data.organization.defaultCurrency}`}
        actions={
          editable && permissions.has('content:create') ? (
            <Button render={<Link to="/orven/content/new" search={{ type: editable.name }} />}>
              <FilePlusIcon data-icon="inline-start" />
              New {editable.label.toLowerCase()}
            </Button>
          ) : null
        }
      />
      <section aria-labelledby="types-title">
        <h2
          id="types-title"
          className="mb-2 border-b border-foreground/80 pb-1.5 text-sm font-semibold"
        >
          Content
        </h2>
        <ul className="divide-y divide-border">
          {data.contentTypes.map((type) => (
            <li key={type.name} className="flex items-center justify-between gap-4 py-2 text-sm">
              {type.kind === 'collection' ? (
                <Link
                  to="/orven/content"
                  search={{ type: type.name }}
                  className="font-medium hover:underline"
                >
                  {type.pluralLabel}
                </Link>
              ) : (
                <span className="font-medium">{type.label}</span>
              )}
              <span className="flex items-center gap-3 text-muted-foreground">
                {type.editable ? <span className="text-xs">Full editor</span> : null}
                <span className="num">{countLabel(type.count, type.more)}</span>
              </span>
            </li>
          ))}
          <li className="flex items-center justify-between gap-4 py-2 text-sm">
            <Link to="/orven/media" className="font-medium hover:underline">
              Media files
            </Link>
            <span className="num text-muted-foreground">
              {countLabel(data.media.count, data.media.more)}
            </span>
          </li>
        </ul>
      </section>
      <section aria-labelledby="access-title" className="text-sm">
        <h2
          id="access-title"
          className="mb-2 border-b border-foreground/80 pb-1.5 text-sm font-semibold"
        >
          Your access
        </h2>
        <p className="text-muted-foreground">
          Roles: {data.access.roles.join(', ') || 'none'}. OrvenCMS checks every request; buttons
          for actions your role cannot take are disabled.
        </p>
      </section>
    </Page>
  );
}

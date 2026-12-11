import type { OrganizationDto } from '@orven/sdk';
import { useCallback } from 'react';
import { RequireOrganization } from '../components/Guards';
import { Card, Link, PageHeader } from '../components/ui';
import { useApi } from '../lib/api';
import { useAsync } from '../lib/use-async';

function countLabel(page: { data: unknown[]; nextCursor: string | null } | undefined): string {
  if (!page) return '…';
  return page.nextCursor ? `${page.data.length}+` : String(page.data.length);
}

function OrganizationStats(props: { organization: OrganizationDto }) {
  const api = useApi();
  const id = props.organization.id;
  const load = useCallback(async () => {
    const [brands, locations, dishes, published] = await Promise.all([
      api.brands.list(id, { limit: 200 }),
      api.locations.list(id, { limit: 200 }),
      api.dishes.list(id, { limit: 200 }),
      api.dishes.list(id, { limit: 200, status: 'published' }),
    ]);
    return { brands, locations, dishes, published };
  }, [api, id]);
  const { data } = useAsync(load);
  const stats = [
    { label: 'Brands', value: countLabel(data?.brands) },
    { label: 'Locations', value: countLabel(data?.locations) },
    { label: 'Dishes', value: countLabel(data?.dishes) },
    { label: 'Published dishes', value: countLabel(data?.published) },
  ];
  return (
    <div className="grid grid--stats">
      {stats.map((stat) => (
        <Card key={stat.label}>
          <div className="stat__label">{stat.label}</div>
          <div className="stat__value">{stat.value}</div>
        </Card>
      ))}
    </div>
  );
}

function ApiStatus() {
  const api = useApi();
  const load = useCallback(() => api.system.health(), [api]);
  const { data, error, loading } = useAsync(load);
  const tone = data ? 'ok' : error ? 'error' : '';
  return (
    <Card title="API status">
      <span className={`status-dot status-dot--${tone}`} />
      {loading ? 'Checking…' : data ? 'Online' : 'Unreachable'}
    </Card>
  );
}

export function DashboardPage() {
  return (
    <>
      <PageHeader title="Dashboard" description="Overview of the selected organization." />
      <div className="grid grid--two">
        <RequireOrganization>
          {(organization) => <OrganizationStats organization={organization} />}
        </RequireOrganization>
        <div className="grid">
          <ApiStatus />
          <Card title="Next steps">
            <ol className="muted" style={{ margin: 0, paddingLeft: 18 }}>
              <li>
                Set up <Link to="/locations">brands and locations</Link>
              </li>
              <li>
                Build your <Link to="/dishes">dish catalog</Link> with allergens
              </li>
              <li>
                Compose pages in the <Link to="/content">content editor</Link> and publish them
              </li>
              <li>Fetch published content from your website via the delivery API or the SDK</li>
            </ol>
          </Card>
        </div>
      </div>
    </>
  );
}

import { Shell } from './components/Shell';
import { Card, EmptyState, Link } from './components/ui';
import { OrganizationProvider } from './lib/organization';
import { matchRoute, usePathname } from './lib/router';
import { DashboardPage } from './pages/DashboardPage';
import { DishesPage } from './pages/DishesPage';
import { LocationsPage } from './pages/LocationsPage';
import { OrganizationsPage } from './pages/OrganizationsPage';
import { SettingsPage } from './pages/SettingsPage';

const PAGES = {
  '/': DashboardPage,
  '/organizations': OrganizationsPage,
  '/locations': LocationsPage,
  '/dishes': DishesPage,
  '/settings': SettingsPage,
} as const;

export function App() {
  const pathname = usePathname();
  const route = matchRoute(pathname);
  const Page = route ? PAGES[route] : null;
  return (
    <OrganizationProvider>
      <Shell pathname={route ?? pathname}>
        {Page ? (
          <Page />
        ) : (
          <Card>
            <EmptyState title="Page not found">
              Go back to the <Link to="/">dashboard</Link>.
            </EmptyState>
          </Card>
        )}
      </Shell>
    </OrganizationProvider>
  );
}

import type { ComponentType } from 'react';
import { Shell } from './components/Shell';
import { Alert, Button, Card, EmptyState, Link, Loading } from './components/ui';
import { describeError } from './lib/api';
import { OrganizationProvider } from './lib/organization';
import { matchRoute, usePathname, type RouteName } from './lib/router';
import { AuthProvider, useAuth } from './lib/session';
import { ContentPage } from './pages/ContentPage';
import { DashboardPage } from './pages/DashboardPage';
import { DishesPage } from './pages/DishesPage';
import { EntryEditorPage } from './pages/EntryEditorPage';
import { LocationsPage } from './pages/LocationsPage';
import { AuthLayout, LoginPage } from './pages/LoginPage';
import { MediaPage } from './pages/MediaPage';
import { MembersPage } from './pages/MembersPage';
import { OrganizationsPage } from './pages/OrganizationsPage';
import { SettingsPage } from './pages/SettingsPage';
import { SetupPage } from './pages/SetupPage';

const PAGES: Record<RouteName, ComponentType<{ params: Record<string, string> }>> = {
  dashboard: DashboardPage,
  organizations: OrganizationsPage,
  locations: LocationsPage,
  dishes: DishesPage,
  content: ContentPage,
  contentType: ContentPage,
  entry: EntryEditorPage,
  media: MediaPage,
  members: MembersPage,
  settings: SettingsPage,
};

function ProtectedApp() {
  const pathname = usePathname();
  const route = matchRoute(pathname);
  const Page = route ? PAGES[route.name] : null;
  return (
    <OrganizationProvider>
      <Shell pathname={pathname}>
        {Page && route ? (
          <Page params={route.params} />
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

/** Protected routes: nothing below renders without a server-confirmed session. */
function AuthGate() {
  const { state, retry } = useAuth();
  switch (state.status) {
    case 'loading':
      return (
        <AuthLayout title="OrvenCMS">
          <Loading label="Connecting…" />
        </AuthLayout>
      );
    case 'unreachable':
      return (
        <AuthLayout title="Cannot reach the server">
          <Alert tone="error" actions={<Button onClick={retry}>Try again</Button>}>
            {describeError(state.error)}
          </Alert>
        </AuthLayout>
      );
    case 'setup':
      return <SetupPage setup={state.setup} />;
    case 'signed-out':
      return <LoginPage setup={state.setup} notice={state.notice} />;
    case 'signed-in':
      return <ProtectedApp />;
  }
}

export function App() {
  return (
    <AuthProvider>
      <AuthGate />
    </AuthProvider>
  );
}

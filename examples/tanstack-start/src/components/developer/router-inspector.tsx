import { ClientOnly, Link, useLocation, useMatches, useRouter } from '@tanstack/react-router';
import { CodeBlock } from '@/components/markdown/code-block';

/** The route tree as the router built it from src/routes, and what matched this URL. */
export function RouterInspector() {
  const router = useRouter();
  const location = useLocation();
  const matches = useMatches({
    select: (all) =>
      all.map((m) => ({ routeId: m.routeId, pathname: m.pathname, status: m.status })),
  });
  const routes = Object.values(router.routesById)
    .map((route) => {
      const options: object = route.options;
      return {
        id: route.id,
        path: route.fullPath,
        loader: 'loader' in options && Boolean(options.loader),
        search: 'validateSearch' in options && Boolean(options.validateSearch),
        server: 'server' in options && Boolean(options.server),
      };
    })
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-4 lg:grid-cols-2">
        <CodeBlock
          title="Current location"
          lang="json"
          code={JSON.stringify(
            { pathname: location.pathname, search: location.search, hash: location.hash },
            null,
            2,
          )}
        />
        <CodeBlock
          title="Matched routes (outermost first)"
          lang="json"
          code={JSON.stringify(matches, null, 2)}
        />
      </div>
      {/* The browser's router is the one inspected; it can differ from the server's (code-split
          route options), so the table renders after hydration only. */}
      <ClientOnly
        fallback={<p className="text-sm text-muted-foreground">Reading the route tree…</p>}
      >
        <div className="max-h-[26rem] overflow-auto border-y border-border">
          <table className="w-full text-sm">
            <caption className="sr-only">Routes</caption>
            <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 text-left font-medium">
                  Route id
                </th>
                <th scope="col" className="px-3 py-2 text-left font-medium">
                  Full path
                </th>
                <th scope="col" className="px-3 py-2 text-left font-medium">
                  Loader
                </th>
                <th scope="col" className="px-3 py-2 text-left font-medium">
                  Search schema
                </th>
                <th scope="col" className="px-3 py-2 text-left font-medium">
                  Server handler
                </th>
              </tr>
            </thead>
            <tbody>
              {routes.map((route) => (
                <tr key={route.id} className="border-t border-border font-mono text-xs">
                  <td className="px-3 py-1.5">{route.id}</td>
                  <td className="px-3 py-1.5 text-muted-foreground">{route.path}</td>
                  <td className="px-3 py-1.5">{route.loader ? 'yes' : ''}</td>
                  <td className="px-3 py-1.5">{route.search ? 'yes' : ''}</td>
                  <td className="px-3 py-1.5">{route.server ? 'yes' : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </ClientOnly>
      <p className="text-sm text-muted-foreground">
        Typed links carry validated search params, for example{' '}
        <Link
          to="/content"
          search={{ status: ['scheduled'], sort: 'updatedAt', dir: 'asc' }}
          className="underline"
        >
          scheduled entries, oldest change first
        </Link>{' '}
        or{' '}
        <Link to="/activity" search={{ action: ['published'] }} className="underline">
          publications in the activity log
        </Link>
        .
      </p>
    </div>
  );
}

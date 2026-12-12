import { Link, createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
import { Page, PageHeader } from '@/components/app/page-header';
import { FormDemo } from '@/components/developer/form-demo';
import { HotkeysDemo } from '@/components/developer/hotkeys-demo';
import { MarkdownPlayground } from '@/components/developer/markdown-playground';
import { PacerDemo } from '@/components/developer/pacer-demo';
import { QueryInspector } from '@/components/developer/query-inspector';
import { RouterInspector } from '@/components/developer/router-inspector';
import { StackOverview } from '@/components/developer/stack-overview';
import { VirtualTableDemo } from '@/components/developer/virtual-table-demo';
import { cn } from '@/lib/utils';

const TABS = [
  {
    id: 'overview',
    label: 'Overview',
    lead: 'Every TanStack library in this app, its version and where to see it.',
  },
  {
    id: 'query',
    label: 'Query cache',
    lead: 'Live queries in this tab. Navigate elsewhere and come back to watch keys appear.',
  },
  { id: 'router', label: 'Router', lead: 'The generated route tree and the matches for this URL.' },
  {
    id: 'table',
    label: 'Table + Virtual',
    lead: 'Sort up to 100,000 rows in memory while rendering only what is visible.',
  },
  {
    id: 'form',
    label: 'Form',
    lead: 'Array fields, schema and async validation, and the live form store.',
  },
  {
    id: 'pacer',
    label: 'Pacer',
    lead: 'Debounce, throttle and rate-limit the same input and compare.',
  },
  {
    id: 'hotkeys',
    label: 'Hotkeys',
    lead: 'Held keys and live registrations from the hotkey manager.',
  },
  {
    id: 'markdown',
    label: 'Markdown + Highlight',
    lead: 'The renderer and highlighter the editor uses, as a playground.',
  },
] as const;
type TabId = (typeof TABS)[number]['id'];

const searchSchema = z.object({
  tab: z
    .enum(TABS.map((t) => t.id) as [TabId, ...TabId[]])
    .optional()
    .catch(undefined),
});

export const Route = createFileRoute('/_app/developer')({
  validateSearch: searchSchema,
  staticData: { crumb: 'Developer Tools' },
  head: () => ({ meta: [{ title: 'Developer Tools · OrvenCMS' }] }),
  component: DeveloperPage,
});

function DeveloperPage() {
  const { tab = 'overview' } = Route.useSearch();
  const { mode } = Route.useRouteContext();
  const active = TABS.find((t) => t.id === tab) ?? TABS[0];
  return (
    <Page>
      <PageHeader
        title="Developer Tools"
        description={`Working demonstrations of the libraries behind this CMS. Each section runs against the live app. Mode: ${mode === 'demo' ? 'local demo (SQLite)' : 'connected (OrvenCMS through @orven/sdk)'}.`}
      />
      <div className="grid gap-8 lg:grid-cols-[12rem_minmax(0,1fr)]">
        <nav aria-label="Developer tools sections">
          <ul className="flex gap-1 overflow-x-auto text-sm lg:sticky lg:top-20 lg:flex-col">
            {TABS.map((t) => (
              <li key={t.id} className="shrink-0">
                <Link
                  to="/developer"
                  search={t.id === 'overview' ? {} : { tab: t.id }}
                  aria-current={t.id === active.id ? 'page' : undefined}
                  className={cn(
                    'block border-b-2 px-3 py-1.5 whitespace-nowrap text-muted-foreground hover:text-foreground lg:border-b-0 lg:border-l-2',
                    t.id === active.id ? 'border-primary text-foreground' : 'border-transparent',
                  )}
                >
                  {t.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <section aria-labelledby="dev-section-title" className="flex min-w-0 flex-col gap-5">
          <header>
            <h2 id="dev-section-title" className="text-base font-semibold">
              {active.label}
            </h2>
            <p className="text-sm text-muted-foreground">{active.lead}</p>
          </header>
          {active.id === 'overview' ? <StackOverview /> : null}
          {active.id === 'query' ? <QueryInspector /> : null}
          {active.id === 'router' ? <RouterInspector /> : null}
          {active.id === 'table' ? <VirtualTableDemo /> : null}
          {active.id === 'form' ? <FormDemo /> : null}
          {active.id === 'pacer' ? <PacerDemo /> : null}
          {active.id === 'hotkeys' ? <HotkeysDemo /> : null}
          {active.id === 'markdown' ? <MarkdownPlayground /> : null}
        </section>
      </div>
    </Page>
  );
}

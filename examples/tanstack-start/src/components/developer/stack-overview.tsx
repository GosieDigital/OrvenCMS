import { version as reactVersion } from 'react';
import { Link } from '@tanstack/react-router';
import { dependencies, devDependencies } from '../../../package.json';

const ALL: Record<string, string> = { ...dependencies, ...devDependencies };

const STACK: { pkg: string; name: string; role: string; where: { label: string; to: string }[] }[] =
  [
    {
      pkg: '@tanstack/react-start',
      name: 'Start',
      role: 'Full-stack framework: SSR, server functions (all data access), the /uploads server route.',
      where: [{ label: 'Media files', to: '/media' }],
    },
    {
      pkg: '@tanstack/react-router',
      name: 'Router',
      role: 'File routes, nested layouts, typed links, validated search params, loaders, blockers.',
      where: [{ label: 'Content filters in the URL', to: '/content' }],
    },
    {
      pkg: '@tanstack/react-query',
      name: 'Query',
      role: 'Server state: SSR-hydrated cache, optimistic bulk edits, infinite activity feed.',
      where: [{ label: 'Activity log', to: '/activity' }],
    },
    {
      pkg: '@tanstack/react-table',
      name: 'Table (v9)',
      role: 'Content list with server sorting and paging, selection, column visibility and resizing.',
      where: [{ label: 'Content', to: '/content' }],
    },
    {
      pkg: '@tanstack/react-virtual',
      name: 'Virtual',
      role: 'Virtualized content rows (up to 250 a page) and the activity feed.',
      where: [{ label: 'Activity log', to: '/activity' }],
    },
    {
      pkg: '@tanstack/react-form',
      name: 'Form',
      role: 'Editor, settings, invites and taxonomy dialogs: Zod validation, async slug check, dirty state.',
      where: [{ label: 'New entry', to: '/content/new' }],
    },
    {
      pkg: '@tanstack/react-pacer',
      name: 'Pacer',
      role: 'Debounced searches and preview, throttled draft recovery, the upload queue.',
      where: [{ label: 'Media uploads', to: '/media' }],
    },
    {
      pkg: '@tanstack/react-hotkeys',
      name: 'Hotkeys',
      role: 'Typed shortcut catalog, sequences, command palette commands, rebinding in Settings.',
      where: [{ label: 'Shortcut settings', to: '/settings' }],
    },
    {
      pkg: '@tanstack/markdown',
      name: 'Markdown',
      role: 'Renders entry bodies in the editor preview and the public preview.',
      where: [{ label: 'Entry editor preview', to: '/content/new' }],
    },
    {
      pkg: '@tanstack/highlight',
      name: 'Highlight',
      role: 'Syntax highlighting for fenced code and JSON payloads, at render time.',
      where: [{ label: 'Playground', to: '/developer?tab=markdown' }],
    },
    {
      pkg: '@tanstack/react-devtools',
      name: 'Devtools',
      role: 'One panel for Query, Router, Form, Pacer and Hotkeys. Development builds only.',
      where: [],
    },
    {
      pkg: '@tanstack/redact',
      name: 'Redact',
      role: 'Optional React replacement, evaluated behind ORVEN_RUNTIME=redact. React stays the default.',
      where: [],
    },
  ];

export function StackOverview() {
  const runtime = import.meta.env.VITE_ORVEN_RUNTIME;
  return (
    <div className="flex flex-col gap-6">
      <dl className="grid gap-px border border-border bg-border sm:grid-cols-3">
        <div className="bg-background p-4">
          <dt className="text-xs text-muted-foreground">UI runtime</dt>
          <dd className="mt-1 font-medium">{runtime === 'redact' ? 'TanStack Redact' : 'React'}</dd>
          <dd className="num text-xs text-muted-foreground">
            {runtime === 'redact'
              ? `@tanstack/redact ${ALL['@tanstack/redact'] ?? ''}`
              : `react ${reactVersion}`}
          </dd>
        </div>
        <div className="bg-background p-4">
          <dt className="text-xs text-muted-foreground">Build</dt>
          <dd className="mt-1 font-medium">{import.meta.env.DEV ? 'Development' : 'Production'}</dd>
          <dd className="text-xs text-muted-foreground">
            {import.meta.env.DEV
              ? 'Devtools panel available (bottom right)'
              : 'Devtools removed from the bundle'}
          </dd>
        </div>
        <div className="bg-background p-4">
          <dt className="text-xs text-muted-foreground">Data</dt>
          <dd className="mt-1 font-medium">SQLite via Drizzle</dd>
          <dd className="text-xs text-muted-foreground">Local demo, no authentication</dd>
        </div>
      </dl>
      <div className="overflow-x-auto border-y border-border">
        <table className="w-full text-sm">
          <caption className="sr-only">TanStack libraries in this app</caption>
          <thead className="bg-muted text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 text-left font-medium">
                Library
              </th>
              <th scope="col" className="px-3 py-2 text-left font-medium">
                Version
              </th>
              <th scope="col" className="px-3 py-2 text-left font-medium">
                What it does here
              </th>
              <th scope="col" className="px-3 py-2 text-left font-medium">
                See it
              </th>
            </tr>
          </thead>
          <tbody>
            {STACK.map((item) => (
              <tr key={item.pkg} className="border-t border-border align-top">
                <td className="px-3 py-2">
                  <span className="font-medium">{item.name}</span>
                  <span className="block font-mono text-xs text-muted-foreground">{item.pkg}</span>
                </td>
                <td className="num px-3 py-2 text-xs">
                  {(ALL[item.pkg] ?? '').replace(/^\^/, '')}
                </td>
                <td className="max-w-md px-3 py-2 text-muted-foreground">{item.role}</td>
                <td className="px-3 py-2 whitespace-nowrap">
                  {item.where.map((w) => (
                    <Link key={w.to} to={w.to} className="underline underline-offset-2">
                      {w.label}
                    </Link>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

import { Outlet, createFileRoute } from '@tanstack/react-router';

/** Connected mode: gives entry pages a "Content" breadcrumb parent. */
export const Route = createFileRoute('/_app/orven/content')({
  staticData: { crumb: 'Content' },
  component: Outlet,
});

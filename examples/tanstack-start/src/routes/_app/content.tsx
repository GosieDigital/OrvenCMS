import { Outlet, createFileRoute } from '@tanstack/react-router';

/** Pass-through layout: gives detail pages a "Content" breadcrumb parent. */
export const Route = createFileRoute('/_app/content')({
  staticData: { crumb: 'Content' },
  component: Outlet,
});

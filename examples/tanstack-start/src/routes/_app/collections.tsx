import { Outlet, createFileRoute } from '@tanstack/react-router';

/** Pass-through layout: gives detail pages a "Collections" breadcrumb parent. */
export const Route = createFileRoute('/_app/collections')({
  staticData: { crumb: 'Collections' },
  component: Outlet,
});

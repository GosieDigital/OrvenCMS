import { Fragment } from 'react';
import { Link, useMatches } from '@tanstack/react-router';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';

function crumbOf(match: { staticData?: { crumb?: string }; loaderData?: unknown }): string | null {
  const data = match.loaderData;
  if (data && typeof data === 'object' && 'crumb' in data && typeof data.crumb === 'string') {
    return data.crumb;
  }
  return match.staticData?.crumb ?? null;
}

/** Breadcrumbs from the matched route tree: static labels plus titles returned by loaders. */
export function Breadcrumbs() {
  const crumbs = useMatches({
    select: (matches) =>
      matches
        .map((match) => ({
          id: match.id,
          // Layout and index matches differ only by a trailing slash (/content vs /content/).
          pathname: match.pathname.replace(/(.)\/$/, '$1'),
          label: crumbOf(match),
        }))
        .filter((c): c is { id: string; pathname: string; label: string } => c.label !== null),
  });
  // Several matches can share a pathname (layout + index); keep the deepest label for each.
  const unique = crumbs.filter(
    (crumb, index) => crumbs.findIndex((c, i) => i > index && c.pathname === crumb.pathname) === -1,
  );
  return (
    <Breadcrumb className="min-w-0">
      <BreadcrumbList className="flex-nowrap">
        {unique.map((crumb, index) => {
          const last = index === unique.length - 1;
          return (
            <Fragment key={crumb.id}>
              {index > 0 ? <BreadcrumbSeparator /> : null}
              <BreadcrumbItem className={last ? 'min-w-0' : 'hidden md:inline-flex'}>
                {last ? (
                  <BreadcrumbPage className="truncate">{crumb.label}</BreadcrumbPage>
                ) : (
                  <BreadcrumbLink render={<Link to={crumb.pathname} />}>
                    {crumb.label}
                  </BreadcrumbLink>
                )}
              </BreadcrumbItem>
            </Fragment>
          );
        })}
      </BreadcrumbList>
    </Breadcrumb>
  );
}

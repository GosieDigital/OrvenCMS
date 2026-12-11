import { useState, type ReactNode } from 'react';
import { useOrganizations } from '../lib/organization';
import { useAuth, useSession } from '../lib/session';
import { Button, Link } from './ui';

interface NavItem {
  to: string;
  label: string;
  icon: string;
  /** Hidden when the server does not grant this permission in the organization. */
  permission?: string;
}

const NAVIGATION: { section: string; items: NavItem[] }[] = [
  { section: 'Overview', items: [{ to: '/', label: 'Dashboard', icon: '◎' }] },
  {
    section: 'Content',
    items: [
      { to: '/content', label: 'Content', icon: '▤', permission: 'content:read' },
      { to: '/media', label: 'Media', icon: '▣', permission: 'media:read' },
    ],
  },
  {
    section: 'Hospitality',
    items: [
      { to: '/organizations', label: 'Organizations', icon: '▦' },
      { to: '/locations', label: 'Locations', icon: '⌖', permission: 'location:read' },
      { to: '/dishes', label: 'Dishes', icon: '◍', permission: 'dish:read' },
    ],
  },
  {
    section: 'System',
    items: [
      { to: '/members', label: 'Members', icon: '◇', permission: 'member:manage' },
      { to: '/settings', label: 'Settings', icon: '⚙' },
    ],
  },
];

function OrganizationSwitcher() {
  const { organizations, current, select } = useOrganizations();
  if (organizations.length === 0) return <span className="muted">No organization selected</span>;
  return (
    <select
      className="select topbar__switcher"
      aria-label="Current organization"
      value={current?.id ?? ''}
      onChange={(event) => {
        select(event.target.value);
      }}
    >
      {organizations.map((organization) => (
        <option key={organization.id} value={organization.id}>
          {organization.name}
        </option>
      ))}
    </select>
  );
}

function UserMenu() {
  const session = useSession();
  const { logout } = useAuth();
  const [busy, setBusy] = useState(false);
  const name = session.user.displayName ?? session.user.email ?? 'Signed in';
  return (
    <div className="topbar__user">
      <span className="topbar__name" title={session.user.email ?? undefined}>
        {name}
      </span>
      <Button
        variant="secondary"
        size="small"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void logout();
        }}
      >
        Sign out
      </Button>
    </div>
  );
}

/** First path segment, so `/content/page/123` highlights "Content". */
function section(pathname: string): string {
  const [first] = pathname.split('/').filter(Boolean);
  return first ? `/${first}` : '/';
}

export function Shell(props: { pathname: string; children: ReactNode }) {
  const { can, access } = useOrganizations();
  const active = section(props.pathname);
  return (
    <div className="shell">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <aside className="sidebar">
        <div className="brand-mark">
          <span className="brand-mark__logo" aria-hidden="true" />
          OrvenCMS
        </div>
        <nav className="nav" aria-label="Main navigation">
          {NAVIGATION.map((group) => {
            const items = group.items.filter(
              // Until access is known, show everything; the pages handle 403s.
              (item) => !item.permission || access === undefined || can(item.permission),
            );
            if (items.length === 0) return null;
            return (
              <div key={group.section}>
                <div className="nav__section">{group.section}</div>
                {items.map((item) => (
                  <Link
                    key={item.to}
                    to={item.to}
                    className="nav__link"
                    current={active === item.to}
                  >
                    <span className="nav__icon" aria-hidden="true">
                      {item.icon}
                    </span>
                    {item.label}
                  </Link>
                ))}
              </div>
            );
          })}
        </nav>
        <div className="sidebar__footer">v0.0.1 · Apache-2.0</div>
      </aside>
      <div className="main">
        <header className="topbar">
          <OrganizationSwitcher />
          <UserMenu />
        </header>
        <main className="content" id="main-content" tabIndex={-1}>
          {props.children}
        </main>
      </div>
    </div>
  );
}

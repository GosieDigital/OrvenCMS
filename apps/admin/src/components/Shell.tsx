import type { ReactNode } from 'react';
import { useOrganizations } from '../lib/organization';
import type { RoutePath } from '../lib/router';
import { Link } from './ui';

const NAVIGATION: { section: string; items: { to: RoutePath; label: string; icon: string }[] }[] = [
  { section: 'Overview', items: [{ to: '/', label: 'Dashboard', icon: '◎' }] },
  {
    section: 'Hospitality',
    items: [
      { to: '/organizations', label: 'Organizations', icon: '▦' },
      { to: '/locations', label: 'Locations', icon: '⌖' },
      { to: '/dishes', label: 'Dishes', icon: '◍' },
    ],
  },
  { section: 'System', items: [{ to: '/settings', label: 'Settings', icon: '⚙' }] },
];

function OrganizationSwitcher() {
  const { organizations, current, select } = useOrganizations();
  if (organizations.length === 0) return <span className="muted">No organization selected</span>;
  return (
    <label className="field" style={{ minWidth: 260 }}>
      <select
        className="select"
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
    </label>
  );
}

export function Shell(props: { pathname: string; children: ReactNode }) {
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand-mark">
          <span className="brand-mark__logo" aria-hidden="true" />
          OrvenCMS
        </div>
        <nav className="nav" aria-label="Main navigation">
          {NAVIGATION.map((group) => (
            <div key={group.section}>
              <div className="nav__section">{group.section}</div>
              {group.items.map((item) => (
                <Link
                  key={item.to}
                  to={item.to}
                  className="nav__link"
                  current={props.pathname === item.to}
                >
                  <span className="nav__icon" aria-hidden="true">
                    {item.icon}
                  </span>
                  {item.label}
                </Link>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar__footer">v0.0.1 · Apache-2.0</div>
      </aside>
      <div className="main">
        <div className="topbar">
          <OrganizationSwitcher />
          <Link to="/settings" className="muted">
            Connection settings
          </Link>
        </div>
        <main className="content">{props.children}</main>
      </div>
    </div>
  );
}

import type { ButtonHTMLAttributes, MouseEvent, ReactNode } from 'react';
import { navigate, type RoutePath } from '../lib/router';

/** Design-system primitives. Pages compose these instead of styling ad hoc. */

export function PageHeader(props: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <header className="page-header">
      <div>
        <h1>{props.title}</h1>
        {props.description && <p>{props.description}</p>}
      </div>
      {props.actions}
    </header>
  );
}

export function Card(props: { title?: ReactNode; children: ReactNode; flush?: boolean }) {
  return (
    <section className="card">
      {props.title && <div className="card__header">{props.title}</div>}
      {props.flush ? props.children : <div className="card__body">{props.children}</div>}
    </section>
  );
}

export function Button({
  variant = 'primary',
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' }) {
  const classes = ['button', variant === 'secondary' ? 'button--secondary' : '', className ?? '']
    .filter(Boolean)
    .join(' ');
  return <button type="button" className={classes} {...rest} />;
}

export function Field(props: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field__label">{props.label}</span>
      {props.children}
      {props.hint && <span className="field__hint">{props.hint}</span>}
    </label>
  );
}

/** Labels a group of controls (checkboxes, radios) – a <label> must wrap only one control. */
export function FieldGroup(props: { label: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="field fieldset">
      <legend className="field__label">{props.label}</legend>
      {props.children}
      {props.hint && <span className="field__hint">{props.hint}</span>}
    </fieldset>
  );
}

export function Badge(props: {
  tone?: 'neutral' | 'success' | 'warning' | 'accent';
  children: ReactNode;
}) {
  const tone = props.tone && props.tone !== 'neutral' ? ` badge--${props.tone}` : '';
  return <span className={`badge${tone}`}>{props.children}</span>;
}

export function Alert(props: { tone: 'error' | 'success'; children: ReactNode }) {
  return (
    <div
      className={`alert alert--${props.tone}`}
      role={props.tone === 'error' ? 'alert' : 'status'}
    >
      {props.children}
    </div>
  );
}

export function EmptyState(props: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <strong>{props.title}</strong>
      {props.children}
    </div>
  );
}

export function Link(props: {
  to: RoutePath;
  className?: string;
  children: ReactNode;
  current?: boolean;
}) {
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    navigate(props.to);
  };
  return (
    <a
      href={props.to}
      className={props.className}
      onClick={onClick}
      aria-current={props.current ? 'page' : undefined}
    >
      {props.children}
    </a>
  );
}

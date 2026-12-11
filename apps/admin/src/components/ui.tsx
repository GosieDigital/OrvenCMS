import {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { href, navigate } from '../lib/router';

/** Design-system primitives. Pages compose these instead of styling ad hoc. */

export function PageHeader(props: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  breadcrumb?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div>
        {props.breadcrumb && <div className="page-header__breadcrumb">{props.breadcrumb}</div>}
        <h1>{props.title}</h1>
        {props.description && <p>{props.description}</p>}
      </div>
      {props.actions && <div className="page-header__actions">{props.actions}</div>}
    </header>
  );
}

export function Card(props: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  flush?: boolean;
}) {
  return (
    <section className="card">
      {(props.title !== undefined || props.actions !== undefined) && (
        <div className="card__header">
          <span>{props.title}</span>
          {props.actions}
        </div>
      )}
      {props.flush ? props.children : <div className="card__body">{props.children}</div>}
    </section>
  );
}

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';

export function Button({
  variant = 'primary',
  size,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: 'small' }) {
  const classes = [
    'button',
    variant !== 'primary' ? `button--${variant}` : '',
    size === 'small' ? 'button--small' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');
  return <button type="button" className={classes} {...rest} />;
}

/**
 * A labelled form control. The label names the control; hint and error are
 * linked with aria-describedby (not part of the accessible name).
 */
export function Field(props: {
  label: string;
  hint?: ReactNode;
  error?: string | undefined;
  required?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy =
    [props.hint ? hintId : '', props.error ? errorId : ''].filter(Boolean).join(' ') || undefined;
  // Only native controls (input/select/textarea) are labelled with htmlFor;
  // anything else is wrapped by the label element instead.
  const control =
    isValidElement<{ id?: string; 'aria-describedby'?: string }>(props.children) &&
    typeof props.children.type === 'string'
      ? cloneElement(props.children, {
          id: props.children.props.id ?? id,
          'aria-describedby':
            [props.children.props['aria-describedby'], describedBy].filter(Boolean).join(' ') ||
            undefined,
        })
      : null;
  // The required marker is drawn with CSS so the label text (and the
  // accessible name) stays exactly `props.label`; the control's `required`
  // attribute conveys the requirement to assistive technology.
  const label = (
    <span className={`field__label${props.required ? ' field__label--required' : ''}`}>
      {props.label}
    </span>
  );
  return (
    <div className={`field${props.error ? ' field--invalid' : ''}`}>
      {control ? (
        <>
          <label htmlFor={control.props.id ?? id}>{label}</label>
          {control}
        </>
      ) : (
        <label className="field__wrap">
          {label}
          {props.children}
        </label>
      )}
      {props.hint && (
        <span id={hintId} className="field__hint">
          {props.hint}
        </span>
      )}
      {props.error && (
        <span id={errorId} className="field__error">
          {props.error}
        </span>
      )}
    </div>
  );
}

/** Labels a group of controls (checkboxes, radios) – a <label> must wrap only one control. */
export function FieldGroup(props: {
  label: string;
  hint?: ReactNode;
  error?: string | undefined;
  children: ReactNode;
  className?: string;
}) {
  return (
    <fieldset className={`field fieldset ${props.className ?? ''}`}>
      <legend className="field__label">{props.label}</legend>
      {props.children}
      {props.hint && <span className="field__hint">{props.hint}</span>}
      {props.error && <span className="field__error">{props.error}</span>}
    </fieldset>
  );
}

export function Badge(props: {
  tone?: 'neutral' | 'success' | 'warning' | 'accent' | 'danger';
  children: ReactNode;
}) {
  const tone = props.tone && props.tone !== 'neutral' ? ` badge--${props.tone}` : '';
  return <span className={`badge${tone}`}>{props.children}</span>;
}

const STATUS_TONE = { draft: 'warning', published: 'success', archived: 'neutral' } as const;
const STATUS_LABEL = { draft: 'Draft', published: 'Published', archived: 'Archived' } as const;

export function StatusBadge(props: {
  status: 'draft' | 'published' | 'archived';
  changed?: boolean;
}) {
  return (
    <>
      <Badge tone={STATUS_TONE[props.status]}>{STATUS_LABEL[props.status]}</Badge>
      {props.changed && <Badge tone="accent">Unpublished changes</Badge>}
    </>
  );
}

export function Alert(props: {
  tone: 'error' | 'success' | 'info' | 'warning';
  title?: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div
      className={`alert alert--${props.tone}`}
      role={props.tone === 'error' || props.tone === 'warning' ? 'alert' : 'status'}
    >
      {props.title && <strong className="alert__title">{props.title}</strong>}
      <div>{props.children}</div>
      {props.actions && <div className="alert__actions">{props.actions}</div>}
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

export function Loading(props: { label?: string }) {
  return (
    <p className="muted loading" role="status">
      {props.label ?? 'Loading…'}
    </p>
  );
}

export function Link(props: {
  to: string;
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
      href={href(props.to)}
      className={props.className}
      onClick={onClick}
      aria-current={props.current ? 'page' : undefined}
    >
      {props.children}
    </a>
  );
}

/**
 * Modal drawer/dialog on the native <dialog> element: the browser traps focus,
 * closes on Escape and makes the rest of the page inert. Focus returns to the
 * element that opened it. Children render only while open.
 */
export function Dialog(props: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  variant?: 'drawer' | 'modal';
  children: ReactNode;
  footer?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  const { open } = props;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      opener.current = document.activeElement;
      dialog.showModal();
      const preferred = dialog.querySelector<HTMLElement>('[data-autofocus]');
      preferred?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    if (open) return;
    const previous = opener.current;
    opener.current = null;
    if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={`dialog dialog--${props.variant ?? 'drawer'}`}
      aria-labelledby={titleId}
      aria-describedby={props.description ? descriptionId : undefined}
      onClose={props.onClose}
    >
      {open && (
        <>
          <div className="dialog__header">
            <div>
              <h2 id={titleId} className="dialog__title">
                {props.title}
              </h2>
              {props.description && (
                <p id={descriptionId} className="muted dialog__description">
                  {props.description}
                </p>
              )}
            </div>
            <Button variant="ghost" aria-label="Close" onClick={props.onClose}>
              ×
            </Button>
          </div>
          <div className="dialog__body">{props.children}</div>
          {props.footer && <div className="dialog__footer">{props.footer}</div>}
        </>
      )}
    </dialog>
  );
}

/** Accessible tabs (WAI-ARIA tabs pattern with arrow-key navigation). */
export function Tabs<T extends string>(props: {
  label: string;
  tabs: { id: T; label: ReactNode }[];
  selected: T;
  onSelect: (id: T) => void;
  idPrefix: string;
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (delta === 0) return;
    event.preventDefault();
    const next = props.tabs[(index + delta + props.tabs.length) % props.tabs.length];
    if (!next) return;
    props.onSelect(next.id);
    document.getElementById(`${props.idPrefix}-tab-${next.id}`)?.focus();
  };
  return (
    <div className="tabs" role="tablist" aria-label={props.label}>
      {props.tabs.map((tab, index) => (
        <button
          key={tab.id}
          id={`${props.idPrefix}-tab-${tab.id}`}
          type="button"
          role="tab"
          className="tabs__tab"
          aria-selected={tab.id === props.selected}
          aria-controls={`${props.idPrefix}-panel-${tab.id}`}
          tabIndex={tab.id === props.selected ? 0 : -1}
          onClick={() => props.onSelect(tab.id)}
          onKeyDown={(event) => onKeyDown(event, index)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export function TabPanel(props: { idPrefix: string; id: string; children: ReactNode }) {
  return (
    <div
      id={`${props.idPrefix}-panel-${props.id}`}
      role="tabpanel"
      aria-labelledby={`${props.idPrefix}-tab-${props.id}`}
      className="tabs__panel"
    >
      {props.children}
    </div>
  );
}

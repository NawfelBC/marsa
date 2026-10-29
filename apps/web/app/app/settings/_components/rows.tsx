import { Lock } from 'lucide-react';
import { cloneElement, isValidElement, useId, type ReactElement, type ReactNode } from 'react';

// The settings page's building blocks (design/screens/Settings): sections divided by a rule, a field row
// with its explanation on the left and the control on the right, and a switch row.

export function SettingsSection({
  title,
  meta,
  action,
  locked,
  id,
  children,
}: {
  title: ReactNode;
  meta?: ReactNode;
  /** A link or small button at the heading's right ("Add a rule", "All rules"). */
  action?: ReactNode;
  /** The lock icon before the heading (switches only the operator can unlock). */
  locked?: boolean;
  id?: string;
  children?: ReactNode;
}) {
  const headingId = `${useId().replace(/:/g, '')}-h`;
  return (
    <section className="set-sec" aria-labelledby={headingId} id={id}>
      <div className="set-sec-head">
        <span className="set-sec-title">
          {locked ? <Lock size={15} strokeWidth={1.8} aria-hidden="true" /> : null}
          <h2 id={headingId}>{title}</h2>
        </span>
        {action}
      </div>
      {meta ? <span className="meta">{meta}</span> : null}
      {children ? <div className="set-sec-body">{children}</div> : null}
    </section>
  );
}

type Describable = { id?: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean };

/** A field: what it is and why on the left, the control (220 px) on the right, the error under it. */
export function FieldRow({
  label,
  help,
  error,
  wide,
  children,
}: {
  label: ReactNode;
  help?: ReactNode;
  error?: string;
  /** Controls that need the width (a list of codes, a long text): the control goes under the label. */
  wide?: boolean;
  children: ReactNode;
}) {
  const base = `fr-${useId().replace(/:/g, '')}`;
  const describedBy = [help ? `${base}-help` : null, error ? `${base}-err` : null].filter(Boolean).join(' ');
  const control = isValidElement(children)
    ? cloneElement(children as ReactElement<Describable>, {
        id: `${base}-control`,
        'aria-describedby': describedBy || undefined,
        'aria-invalid': error ? true : undefined,
      })
    : children;
  return (
    <div className={wide ? 'fr wide' : 'fr'}>
      <div className="fr-text">
        <label htmlFor={`${base}-control`}>{label}</label>
        {help ? <span id={`${base}-help`}>{help}</span> : null}
      </div>
      <div className="fr-control">
        {control}
        {error ? (
          <span className="err" id={`${base}-err`} role="alert">
            {error}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** A value shown, not edited, in a field row ("Managers for low-margin quotes"). */
export function ValueRow({
  label,
  help,
  children,
}: {
  label: ReactNode;
  help?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="fr">
      <div className="fr-text">
        <b>{label}</b>
        {help ? <span>{help}</span> : null}
      </div>
      <div className="fr-value">{children}</div>
    </div>
  );
}

/** A switch with what it does; `locked` shows "Always on" or "Locked" beside it. */
export function SwitchRow({
  label,
  help,
  lock,
  children,
}: {
  label: ReactNode;
  help?: ReactNode;
  lock?: string;
  children: ReactNode;
}) {
  return (
    <div className="swrow">
      <div>
        <b>{label}</b>
        {help ? <span>{help}</span> : null}
      </div>
      <span className="swrow-end">
        {lock ? <span className="lock">{lock}</span> : null}
        {children}
      </span>
    </div>
  );
}

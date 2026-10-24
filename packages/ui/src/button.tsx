import { useId, type AnchorHTMLAttributes, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cx } from './cx';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost';
export type ButtonSize = 'sm' | 'md' | 'lg';

interface CommonProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Shows a spinner, keeps the width, and blocks clicks. */
  loading?: boolean;
  /**
   * Explains why the button is disabled. The button then stays focusable (`aria-disabled`) so keyboard
   * and screen-reader users reach the explanation, which is its accessible description and tooltip.
   */
  disabledReason?: string;
  block?: boolean;
  children: ReactNode;
  className?: string;
}

type ButtonAsButton = CommonProps & ButtonHTMLAttributes<HTMLButtonElement> & { href?: undefined };
type ButtonAsLink = CommonProps &
  AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; disabled?: boolean };
export type ButtonProps = ButtonAsButton | ButtonAsLink;

function classes({ variant = 'secondary', size = 'md', loading, block, className }: CommonProps) {
  return cx(
    'm-btn',
    `m-btn--${variant}`,
    size !== 'md' && `m-btn--${size}`,
    loading && 'is-loading',
    block && 'm-btn--block',
    className,
  );
}

function Content({ loading, children }: { loading?: boolean; children: ReactNode }) {
  return (
    <>
      <span className="m-btn-label">{children}</span>
      {loading ? (
        <span className="m-btn-spinner" aria-hidden="true">
          <span className="m-spinner" />
        </span>
      ) : null}
    </>
  );
}

/**
 * Kit button. One primary per decision area (08-design-system §3).
 * With `href` it renders a link styled as a button.
 */
export function Button(props: ButtonProps) {
  const reasonId = `btn-reason-${useId().replace(/:/g, '')}`;
  if (props.href !== undefined) {
    const { variant, size, loading, disabledReason, block, children, className, disabled, href, ...rest } =
      props;
    const isDisabled = Boolean(disabled || loading);
    const explained = isDisabled && Boolean(disabledReason);
    return (
      <>
        <a
          {...rest}
          href={isDisabled ? undefined : href}
          role={isDisabled ? 'link' : rest.role}
          tabIndex={explained ? 0 : rest.tabIndex}
          className={classes({ variant, size, loading, block, className, children })}
          aria-disabled={isDisabled || undefined}
          aria-busy={loading || undefined}
          aria-describedby={explained ? reasonId : rest['aria-describedby']}
          title={explained ? disabledReason : rest.title}
        >
          <Content loading={loading}>{children}</Content>
        </a>
        {explained ? (
          <span id={reasonId} className="m-sr">
            {disabledReason}
          </span>
        ) : null}
      </>
    );
  }
  const { variant, size, loading, disabledReason, block, children, className, disabled, type, ...rest } =
    props;
  // With a reason the button stays focusable: aria-disabled instead of disabled, clicks swallowed and
  // never a form submit.
  const explained = Boolean(disabled && disabledReason && !loading);
  const { onClick } = rest;
  return (
    <>
      <button
        {...rest}
        type={explained ? 'button' : (type ?? 'button')}
        className={classes({ variant, size, loading, block, className, children })}
        disabled={explained ? undefined : Boolean(disabled || loading)}
        aria-disabled={explained || undefined}
        aria-busy={loading || undefined}
        aria-describedby={explained ? reasonId : rest['aria-describedby']}
        title={explained ? disabledReason : rest.title}
        onClick={explained && onClick ? (event) => event.preventDefault() : onClick}
      >
        <Content loading={loading}>{children}</Content>
      </button>
      {explained ? (
        <span id={reasonId} className="m-sr">
          {disabledReason}
        </span>
      ) : null}
    </>
  );
}

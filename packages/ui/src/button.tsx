import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from 'react';
import { cx } from './cx';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost';
export type ButtonSize = 'sm' | 'md' | 'lg';

interface CommonProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Shows a spinner, keeps the width, and blocks clicks. */
  loading?: boolean;
  /** Explains why the button is disabled (tooltip and accessible description). */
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
  if (props.href !== undefined) {
    const { variant, size, loading, disabledReason, block, children, className, disabled, href, ...rest } =
      props;
    const isDisabled = Boolean(disabled || loading);
    return (
      <a
        {...rest}
        href={isDisabled ? undefined : href}
        className={classes({ variant, size, loading, block, className, children })}
        aria-disabled={isDisabled || undefined}
        aria-busy={loading || undefined}
        title={isDisabled && disabledReason ? disabledReason : rest.title}
      >
        <Content loading={loading}>{children}</Content>
      </a>
    );
  }
  const { variant, size, loading, disabledReason, block, children, className, disabled, type, ...rest } =
    props;
  const isDisabled = Boolean(disabled || loading);
  return (
    <button
      {...rest}
      type={type ?? 'button'}
      className={classes({ variant, size, loading, block, className, children })}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      title={isDisabled && disabledReason ? disabledReason : rest.title}
    >
      <Content loading={loading}>{children}</Content>
    </button>
  );
}

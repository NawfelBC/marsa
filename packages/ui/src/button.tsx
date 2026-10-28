import { useId, type AnchorHTMLAttributes, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cx } from './cx';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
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

function classes({
  variant = 'secondary',
  size = 'md',
  loading,
  block,
  className,
}: Omit<CommonProps, 'children'>) {
  return cx(
    'btn',
    `btn-${variant}`,
    size !== 'md' && `btn-${size}`,
    loading && 'is-loading',
    block && 'btn-block',
    className,
  );
}

function Content({ loading, children }: { loading?: boolean; children: ReactNode }) {
  return (
    <>
      {children}
      {loading ? <span className="spin" aria-hidden="true" /> : null}
    </>
  );
}

function Reason({ id, text }: { id: string; text: string }) {
  return (
    <span id={id} className="sr-only">
      {text}
    </span>
  );
}

/**
 * Primary is the one dark button of an area; secondary the next most likely step; ghost the rest
 * (design/screens/Foundations). With `href` it renders a link styled as a button.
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
          className={classes({ variant, size, loading, block, className })}
          aria-disabled={isDisabled || undefined}
          aria-busy={loading || undefined}
          aria-describedby={explained ? reasonId : rest['aria-describedby']}
          title={explained ? disabledReason : rest.title}
        >
          <Content loading={loading}>{children}</Content>
        </a>
        {explained && disabledReason ? <Reason id={reasonId} text={disabledReason} /> : null}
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
        className={classes({ variant, size, loading, block, className })}
        disabled={explained ? undefined : Boolean(disabled || loading)}
        aria-disabled={explained || undefined}
        aria-busy={loading || undefined}
        aria-describedby={explained ? reasonId : rest['aria-describedby']}
        title={explained ? disabledReason : rest.title}
        onClick={explained && onClick ? (event) => event.preventDefault() : onClick}
      >
        <Content loading={loading}>{children}</Content>
      </button>
      {explained && disabledReason ? <Reason id={reasonId} text={disabledReason} /> : null}
    </>
  );
}

type IconButtonProps = {
  /** Required: an icon button has no visible text. */
  label: string;
  icon: ReactNode;
  /** A small accent dot (unread notifications). */
  dot?: boolean;
  /** Phone top bars: a 44 px touch target. */
  touch?: boolean;
  className?: string;
} & (
  | ({ href: string } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'children'>)
  | ({ href?: undefined } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'>)
);

export function IconButton({ label, icon, dot, touch, className, ...rest }: IconButtonProps) {
  const cls = cx(touch ? 'ib' : 'icon-btn', className);
  const inner = (
    <>
      {icon}
      {dot ? <span className="dot" aria-hidden="true" /> : null}
    </>
  );
  if (rest.href !== undefined) {
    return (
      <a {...rest} className={cls} aria-label={label} title={rest.title ?? label}>
        {inner}
      </a>
    );
  }
  const { type, ...button } = rest;
  return (
    <button
      {...button}
      type={type ?? 'button'}
      className={cls}
      aria-label={label}
      title={button.title ?? label}
    >
      {inner}
    </button>
  );
}

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return <kbd className={cx('kbd', className)}>{children}</kbd>;
}

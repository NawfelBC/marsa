'use client';

import { MoreHorizontal } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { IconButton } from './button';
import { cx } from './cx';

// A disclosure (a button and a panel, not an ARIA menu) for the shell's company and account menus. Closes on
// Escape, on a click outside and after choosing an item; focus returns to the button.

export interface MenuProps {
  /** Renders the trigger; spread `props` onto a button. */
  trigger: (props: { 'aria-expanded': boolean; 'aria-controls': string; onClick: () => void }) => ReactNode;
  children: ReactNode;
  /** Accessible name of the panel. */
  label: string;
  /** Where the panel opens: under the trigger (default) or above it (sidebar footer). */
  placement?: 'below' | 'above';
  /** Which edge of the trigger the panel lines up with: `end` for a trigger at the right of a row, so the
   *  panel opens leftwards and stays inside the page. */
  align?: 'start' | 'end';
  className?: string;
}

export function Menu({
  trigger,
  children,
  label,
  placement = 'below',
  align = 'start',
  className,
}: MenuProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      root.current?.querySelector<HTMLElement>('[aria-controls]')?.focus();
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className={cx('menu', className)} ref={root}>
      {trigger({ 'aria-expanded': open, 'aria-controls': id, onClick: () => setOpen((v) => !v) })}
      <div
        id={id}
        className={cx('menu-panel', placement === 'above' && 'above', align === 'end' && 'end')}
        role="region"
        aria-label={label}
        hidden={!open}
        onClick={(event) => {
          if ((event.target as HTMLElement).closest('a, button')) setOpen(false);
        }}
      >
        {children}
      </div>
    </div>
  );
}

export function MenuHeader({ title, sub }: { title: ReactNode; sub?: ReactNode }) {
  return (
    <div className="menu-head">
      <strong>{title}</strong>
      {sub ? <span>{sub}</span> : null}
    </div>
  );
}

export function MenuLink({ href, icon, children }: { href: string; icon?: ReactNode; children: ReactNode }) {
  return (
    <a className="menu-item" href={href}>
      {icon}
      {children}
    </a>
  );
}

/** A menu entry that submits a form (sign out) or runs a handler. */
export function MenuButton({
  icon,
  children,
  type = 'button',
  onClick,
}: {
  icon?: ReactNode;
  children: ReactNode;
  type?: 'button' | 'submit';
  onClick?: () => void;
}) {
  return (
    <button type={type} className="menu-item" onClick={onClick}>
      {icon}
      {children}
    </button>
  );
}

export function MenuDivider() {
  return <hr className="menu-sep" />;
}

/**
 * A page header's rarely used actions behind one outlined "More actions" button (DECISIONS UI12): a header
 * row shows at most three actions (one primary, the rest outlined, a destructive one in danger) and the
 * rest go here, at the row's right end. Nothing is removed, only moved.
 */
export function MoreMenu({ children, label = 'More actions' }: { children: ReactNode; label?: string }) {
  return (
    <Menu
      label={label}
      align="end"
      trigger={(props) => (
        <IconButton
          label={label}
          icon={<MoreHorizontal size={16} strokeWidth={1.8} aria-hidden />}
          className="btn btn-secondary icon-only"
          {...props}
        />
      )}
    >
      {children}
    </Menu>
  );
}

'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { cx } from './cx';

// A disclosure menu for top-bar tools (avatar, notifications): a button that opens a panel below it.
// Closes on Escape, on a click outside and after choosing an item; focus returns to the button.

export interface MenuProps {
  /** Renders the trigger; spread `props` onto a button (or the kit's IconButton). */
  trigger: (props: {
    'aria-expanded': boolean;
    'aria-controls': string;
    'aria-haspopup': true;
    onClick: () => void;
  }) => ReactNode;
  children: ReactNode;
  /** Accessible name of the panel. */
  label: string;
  className?: string;
  wide?: boolean;
}

export function Menu({ trigger, children, label, className, wide }: MenuProps) {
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
      root.current?.querySelector<HTMLElement>('[aria-haspopup]')?.focus();
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className={cx('m-menu', className)} ref={root}>
      {trigger({
        'aria-expanded': open,
        'aria-controls': id,
        'aria-haspopup': true,
        onClick: () => setOpen((v) => !v),
      })}
      <div
        id={id}
        className={cx('m-menu-panel', wide && 'm-menu-panel--wide')}
        role="region"
        aria-label={label}
        hidden={!open}
        onClick={(event) => {
          // Choosing a link or a button inside closes the menu.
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
    <div className="m-menu-head">
      <strong>{title}</strong>
      {sub ? <span>{sub}</span> : null}
    </div>
  );
}

export function MenuLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="m-menu-item" href={href}>
      {children}
    </a>
  );
}

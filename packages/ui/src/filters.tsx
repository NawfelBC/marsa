'use client';

import { Check } from 'lucide-react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cx } from './cx';
import { Menu } from './menu';

// List filters (design/screens/Shipments): a dashed button until a value is set, then solid with the value
// in bold. Options are links, so filtering works without JavaScript and every view has its own address.

export interface FilterOption {
  label: string;
  href: string;
  active?: boolean;
}

export function FilterButton({
  label,
  value,
  size = 'md',
  ...rest
}: {
  label: string;
  value?: ReactNode;
  size?: 'md' | 'sm';
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'value'>) {
  return (
    <button
      type="button"
      {...rest}
      className={cx('fbtn', value !== undefined && 'set', size === 'sm' && 'sm', rest.className)}
    >
      {label}
      {value !== undefined ? <b>{value}</b> : null}
    </button>
  );
}

export function FilterMenu({
  label,
  options,
  size,
}: {
  label: string;
  options: FilterOption[];
  size?: 'md' | 'sm';
}) {
  const active = options.find((o) => o.active);
  return (
    <Menu
      label={`${label} filter`}
      trigger={(props) => (
        <FilterButton label={label} value={active?.label} size={size} {...props}>
          {null}
        </FilterButton>
      )}
    >
      {options.map((o) => (
        <a key={o.href} href={o.href} className="menu-item" aria-current={o.active ? 'true' : undefined}>
          <span style={{ flex: 1 }}>{o.label}</span>
          {o.active ? <Check size={14} strokeWidth={2} aria-hidden="true" /> : null}
        </a>
      ))}
    </Menu>
  );
}

/** Phone filters (design/screens/PhoneShipments): a row of chips that scrolls sideways. */
export function FilterChips({
  label,
  items,
}: {
  label: string;
  items: Array<{ key: string; label: string; href: string; count?: number; active?: boolean }>;
}) {
  return (
    <nav className="chips" aria-label={label}>
      {items.map((c) => (
        <a
          key={c.key}
          href={c.href}
          className={cx('chip', c.active && 'on')}
          aria-current={c.active ? 'true' : undefined}
        >
          {c.label}
          {c.count !== undefined ? (
            <>
              {' '}
              <span className="num">{c.count.toLocaleString('en-US')}</span>
            </>
          ) : null}
        </a>
      ))}
    </nav>
  );
}

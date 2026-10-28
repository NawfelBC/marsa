'use client';

import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from './cx';

export interface TabItem {
  id: string;
  label: string;
  /** Link tabs are page-level routes (crew member, settings sections). */
  href?: string;
  /** A quiet count after the label (view tabs: "Needs attention 4"). */
  count?: number;
}

export interface TabsProps {
  items: TabItem[];
  value: string;
  onChange?: (id: string) => void;
  label: string;
  /** Prefix for tab/panel ids so TabPanel can reference them (button tabs only). Must be unique per page. */
  idBase?: string;
  /** `sm`: the console's denser tabs. */
  size?: 'md' | 'sm';
  className?: string;
}

/**
 * Page-level tabs. Link tabs render a nav with `aria-current`; button tabs implement the WAI-ARIA
 * tablist pattern (arrow keys, Home/End, roving tabindex).
 */
export function Tabs({ items, value, onChange, label, idBase, size = 'md', className: extra }: TabsProps) {
  const className = cx(size === 'sm' && 'sm', extra);
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const generated = `tabs-${useId().replace(/:/g, '')}`;
  const base = idBase ?? generated;

  if (items.every((item) => item.href !== undefined)) {
    return (
      <nav className={cx('tabs', className)} aria-label={label}>
        {items.map((item) => (
          <a
            key={item.id}
            href={item.href}
            className={item.id === value ? 'on' : undefined}
            aria-current={item.id === value ? 'page' : undefined}
          >
            {item.label}
            {item.count !== undefined ? (
              <>
                {' '}
                <span>{item.count.toLocaleString('en-US')}</span>
              </>
            ) : null}
          </a>
        ))}
      </nav>
    );
  }

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = items.length - 1;
    const next =
      event.key === 'ArrowRight'
        ? index === last
          ? 0
          : index + 1
        : event.key === 'ArrowLeft'
          ? index === 0
            ? last
            : index - 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : null;
    if (next === null) return;
    event.preventDefault();
    const target = items[next];
    if (target) {
      onChange?.(target.id);
      refs.current[next]?.focus();
    }
  };

  return (
    <div className={cx('tabs', className)} role="tablist" aria-label={label}>
      {items.map((item, index) => {
        const selected = item.id === value;
        return (
          <button
            key={item.id}
            ref={(el) => {
              refs.current[index] = el;
            }}
            type="button"
            role="tab"
            id={`${base}-tab-${item.id}`}
            aria-selected={selected}
            aria-controls={`${base}-panel-${item.id}`}
            tabIndex={selected ? 0 : -1}
            className={selected ? 'on' : undefined}
            onClick={() => onChange?.(item.id)}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            {item.label}
            {item.count !== undefined ? (
              <>
                {' '}
                <span>{item.count.toLocaleString('en-US')}</span>
              </>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/** Pair with `<Tabs idBase=…>` using the same `idBase`. */
export function TabPanel({
  idBase,
  id,
  active,
  children,
}: {
  idBase: string;
  id: string;
  active: boolean;
  children: ReactNode;
}) {
  return (
    <div
      role="tabpanel"
      id={`${idBase}-panel-${id}`}
      aria-labelledby={`${idBase}-tab-${id}`}
      hidden={!active}
    >
      {children}
    </div>
  );
}

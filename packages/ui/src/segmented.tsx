'use client';

import { cx } from './cx';

export interface SegmentOption {
  value: string;
  label: string;
  /** When set the segment is a link (URL-driven state, works without JavaScript). */
  href?: string;
}

export interface SegmentedProps {
  options: SegmentOption[];
  value: string;
  onChange?: (value: string) => void;
  /** Accessible name of the group, e.g. "Period". */
  label: string;
  /** Full width: the segments share the row (phone filters, Appearance). */
  fullWidth?: boolean;
  className?: string;
}

/** Period pickers and small filters (Today / Week / Month). */
export function Segmented({ options, value, onChange, label, fullWidth, className }: SegmentedProps) {
  return (
    <div className={cx('seg', fullWidth && 'full', className)} role="group" aria-label={label}>
      {options.map((option) => {
        const on = option.value === value;
        if (option.href !== undefined) {
          return (
            <a
              key={option.value}
              href={option.href}
              className={on ? 'on' : undefined}
              aria-current={on ? 'true' : undefined}
            >
              {option.label}
            </a>
          );
        }
        return (
          <button
            key={option.value}
            type="button"
            className={on ? 'on' : undefined}
            aria-pressed={on}
            onClick={() => onChange?.(option.value)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

'use client';

import { useId, useState } from 'react';
import { cx } from './cx';

export interface SwitchProps {
  /** Controlled state. Omit to use `defaultChecked`. */
  checked?: boolean;
  defaultChecked?: boolean;
  onChange?: (checked: boolean) => void;
  /** Accessible name; shown next to the switch when `showLabel`. */
  label: string;
  showLabel?: boolean;
  disabled?: boolean;
  /** Why it is disabled (e.g. locked policies). The switch stays focusable and announces the reason. */
  disabledReason?: string;
  /** Form field name: submits "on" or "off". */
  name?: string;
  className?: string;
}

/** A real `button role="switch"` with `aria-checked` (08-design-system §9). */
export function Switch({
  checked,
  defaultChecked = false,
  onChange,
  label,
  showLabel = false,
  disabled,
  disabledReason,
  name,
  className,
}: SwitchProps) {
  const [internal, setInternal] = useState(defaultChecked);
  const isOn = checked ?? internal;
  const base = `switch-${useId().replace(/:/g, '')}`;
  const explained = Boolean(disabled && disabledReason);
  return (
    <span className={cx('m-switch', className)}>
      {showLabel ? <span id={`${base}-label`}>{label}</span> : null}
      <button
        type="button"
        role="switch"
        aria-checked={isOn}
        aria-label={showLabel ? undefined : label}
        aria-labelledby={showLabel ? `${base}-label` : undefined}
        disabled={disabled && !explained}
        aria-disabled={explained || undefined}
        aria-describedby={explained ? `${base}-reason` : undefined}
        title={explained ? disabledReason : undefined}
        className={cx('m-toggle', isOn && 'is-on')}
        onClick={() => {
          if (disabled) return;
          const next = !isOn;
          if (checked === undefined) setInternal(next);
          onChange?.(next);
        }}
      />
      {explained ? (
        <span id={`${base}-reason`} className="m-sr">
          {disabledReason}
        </span>
      ) : null}
      {name ? <input type="hidden" name={name} value={isOn ? 'on' : 'off'} /> : null}
    </span>
  );
}

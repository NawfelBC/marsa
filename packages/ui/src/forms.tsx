import { Search } from 'lucide-react';
import {
  cloneElement,
  isValidElement,
  useId,
  type InputHTMLAttributes,
  type ReactElement,
  type ReactNode,
  type Ref,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { cx } from './cx';

export interface LabelProps {
  label: ReactNode;
  /** Visually hide the label text (still read by screen readers). */
  hideLabel?: boolean;
  help?: ReactNode;
  error?: ReactNode;
  /** A single control (Input, InputWithSuffix, Select, Textarea): it receives aria-describedby/aria-invalid. */
  children: ReactNode;
  className?: string;
}

type DescribableProps = { 'aria-describedby'?: string; 'aria-invalid'?: boolean | 'true' | 'false' };

/**
 * Label text plus a control, as in the kit's `.m-label`. Help and error text sit outside the <label> so
 * they are the control's description, not part of its name.
 */
export function Label({ label, hideLabel, help, error, children, className }: LabelProps) {
  const base = `field-${useId().replace(/:/g, '')}`;
  const describedBy = error ? `${base}-error` : help ? `${base}-help` : undefined;
  const control = isValidElement(children)
    ? cloneElement(children as ReactElement<DescribableProps>, {
        'aria-describedby': describedBy,
        'aria-invalid': error ? true : (children as ReactElement<DescribableProps>).props['aria-invalid'],
      })
    : children;
  return (
    <div className={cx('m-label', className)}>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <span className={hideLabel ? 'm-sr' : undefined}>{label}</span>
        {control}
      </label>
      {help && !error ? (
        <span className="m-field-help" id={`${base}-help`}>
          {help}
        </span>
      ) : null}
      {error ? (
        <span className="m-field-error" id={`${base}-error`} role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cx('m-input', className)} {...props} />;
}

export interface InputWithSuffixProps extends InputHTMLAttributes<HTMLInputElement> {
  /** Unit shown inside the field: "%", "kg", "AED". */
  suffix: string;
}

export function InputWithSuffix({ suffix, className, ...props }: InputWithSuffixProps) {
  return (
    <span className={cx('m-suffix', className)}>
      <input {...props} />
      <span aria-hidden="true">{suffix}</span>
    </span>
  );
}

export interface SearchInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  label: string;
  ref?: Ref<HTMLInputElement>;
  size?: 'md' | 'lg';
  /** Keyboard hint shown at the end, e.g. "Ctrl K". */
  shortcut?: string;
}

export function SearchInput({ label, size = 'md', shortcut, className, ...props }: SearchInputProps) {
  return (
    <label className={cx(size === 'lg' ? 'mm-search' : 'm-search', className)}>
      <Search
        size={size === 'lg' ? 18 : 16}
        strokeWidth={2}
        style={{ color: 'var(--faint)', flex: 'none' }}
        aria-hidden="true"
      />
      <span className="m-sr">{label}</span>
      <input type="search" {...props} />
      {shortcut ? (
        <span className="m-kbd" aria-hidden="true">
          {shortcut}
        </span>
      ) : null}
    </label>
  );
}

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export function Select({
  options,
  placeholder,
  className,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { options: SelectOption[]; placeholder?: string }) {
  return (
    <select className={cx('m-select', className)} {...props}>
      {placeholder ? <option value="">{placeholder}</option> : null}
      {options.map((option) => (
        <option key={option.value} value={option.value} disabled={option.disabled}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

/** Multi-line editor for drafts. `dir="auto"` so Arabic drafts render right-to-left. */
export function Textarea({ className, dir = 'auto', ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cx('m-textarea', className)} dir={dir} {...props} />;
}

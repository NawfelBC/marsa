import { Search } from 'lucide-react';
import {
  type InputHTMLAttributes,
  type ReactNode,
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
  children: ReactNode;
  className?: string;
}

/** Wraps label text plus a control, as in the kit's `.m-label`. */
export function Label({ label, hideLabel, help, error, children, className }: LabelProps) {
  return (
    <label className={cx('m-label', className)}>
      <span className={hideLabel ? 'm-sr' : undefined}>{label}</span>
      {children}
      {help && !error ? <span className="m-field-help">{help}</span> : null}
      {error ? (
        <span className="m-field-error" role="alert">
          {error}
        </span>
      ) : null}
    </label>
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

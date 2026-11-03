import { Search } from 'lucide-react';
import {
  cloneElement,
  isValidElement,
  useId,
  type InputHTMLAttributes,
  type ReactElement,
  type ReactNode,
  type Ref,
  type TextareaHTMLAttributes,
} from 'react';
import { cx } from './cx';

export interface LabelProps {
  label: ReactNode;
  /** Keeps the label for screen readers only (a search field with its own icon). */
  hideLabel?: boolean;
  help?: ReactNode;
  error?: ReactNode;
  children: ReactNode;
  className?: string;
}

type DescribableProps = { 'aria-describedby'?: string; 'aria-invalid'?: boolean };

/** A labelled control with optional help or an error, wired to the control's description. */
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
    <div className={cx('flbl', className)}>
      <label className="flbl-inner">
        <span className={hideLabel ? 'sr-only' : undefined}>{label}</span>
        {control}
      </label>
      {help && !error ? (
        <span className="hint" id={`${base}-help`}>
          {help}
        </span>
      ) : null}
      {error ? (
        <span className="err" id={`${base}-error`} role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cx('inp', className)} {...props} />;
}

export interface InputWithSuffixProps extends InputHTMLAttributes<HTMLInputElement> {
  /** The unit shown in the field's right cell ("%", "AED", "days"). */
  suffix: string;
}

export function InputWithSuffix({ suffix, className, ...props }: InputWithSuffixProps) {
  return (
    <span className={cx('inp-wrap', className)}>
      <input {...props} />
      <em aria-hidden="true">{suffix}</em>
    </span>
  );
}

export function Textarea({
  className,
  dir = 'auto',
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { ref?: Ref<HTMLTextAreaElement> }) {
  return <textarea className={cx('inp', className)} dir={dir} {...props} />;
}

export interface SearchFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  label: string;
  ref?: Ref<HTMLInputElement>;
  /** `lg`: the phone's 44 px field. */
  size?: 'md' | 'lg';
}

/** The search box above lists (design/screens/Shipments): icon, field, no button. */
export function SearchField({ label, size = 'md', className, ...props }: SearchFieldProps) {
  return (
    <label className={cx('field', size === 'lg' && 'lg', className)}>
      <Search size={size === 'lg' ? 17 : 14} strokeWidth={1.8} aria-hidden="true" />
      <span className="sr-only">{label}</span>
      <input type="search" {...props} />
    </label>
  );
}

export function Checkbox({
  label,
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode }) {
  return (
    <label className={cx('check', className)}>
      <input type="checkbox" {...props} />
      <span>{label}</span>
    </label>
  );
}

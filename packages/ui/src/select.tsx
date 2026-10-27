'use client';

import { Check } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type SelectHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';
import { cx } from './cx';

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & {
  options: SelectOption[];
  placeholder?: string;
};

// The native <select> stays the real control: it carries the label, the form value, `required`, keyboard focus
// and works before hydration or without JavaScript. Once hydrated, the browser's own popup is suppressed and a
// kit-styled listbox opens in its place. The listbox is a popover so it sits in the top layer, above modal
// <dialog>s and outside any overflow clipping.
//
// Touch devices keep the native picker: a tap on the field's <label>, or focusing the select during a tap,
// opens the phone's own wheel or sheet whatever the CSS says, so enhancing there showed both lists at once.
// The phone picker is also the better control on a small screen.

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;
const FINE_POINTER = '(hover: hover) and (pointer: fine)';

function prefersNativePicker(): boolean {
  // jsdom and old browsers have no matchMedia; they get the kit list.
  return typeof window.matchMedia === 'function' && !window.matchMedia(FINE_POINTER).matches;
}
const GAP = 6;
const MAX_HEIGHT = 288;

export function Select({ options, placeholder, className, ...props }: SelectProps) {
  const select = useRef<HTMLSelectElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const listId = `select-${useId().replace(/:/g, '')}`;
  const [enhanced, setEnhanced] = useState(false);
  const [popover, setPopover] = useState(false);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const typed = useRef({ text: '', at: 0 });

  const items: SelectOption[] = placeholder ? [{ value: '', label: placeholder }, ...options] : options;

  useEffect(() => {
    if (prefersNativePicker()) return;
    setEnhanced(true);
    // Without the Popover API the list falls back to a fixed layer with a high z-index.
    setPopover(typeof HTMLElement.prototype.showPopover === 'function');
    // Outside the <label> so the options are not part of the select's name; inside a modal dialog so they
    // are not inert.
    setHost(select.current?.closest('dialog') ?? document.body);
  }, []);

  const place = useCallback(() => {
    const el = list.current;
    const anchor = select.current;
    if (!el || !anchor) return;
    const rect = anchor.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom - GAP - 8;
    const above = rect.top - GAP - 8;
    const up = below < Math.min(MAX_HEIGHT, el.scrollHeight) && above > below;
    el.style.minWidth = `${rect.width}px`;
    el.style.maxHeight = `${Math.min(MAX_HEIGHT, up ? above : below)}px`;
    el.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - el.offsetWidth - 8))}px`;
    el.style.top = up ? 'auto' : `${rect.bottom + GAP}px`;
    el.style.bottom = up ? `${window.innerHeight - rect.top + GAP}px` : 'auto';
  }, []);

  const close = useCallback(() => setOpen(false), []);

  const show = () => {
    const el = select.current;
    if (!el || el.disabled) return;
    const current = items.findIndex((item) => item.value === el.value);
    setActive(current >= 0 ? current : items.findIndex((item) => !item.disabled));
    setOpen(true);
  };

  const choose = (index: number) => {
    const el = select.current;
    const item = items[index];
    if (!el || !item || item.disabled) return;
    setOpen(false);
    el.focus();
    if (el.value === item.value) return;
    el.value = item.value;
    // React's onChange for a <select> listens to the native change event.
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };

  useIsoLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    if (open) {
      if (popover && !el.matches(':popover-open')) el.showPopover();
      place();
    } else if (popover && el.matches(':popover-open')) {
      el.hidePopover();
    }
  }, [open, place, popover]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (list.current?.contains(target) || select.current?.parentElement?.contains(target)) return;
      setOpen(false);
    };
    // Scrolling the list itself must not move it; scrolling the page or a dialog does.
    const onScroll = (event: Event) => {
      if (event.target !== list.current) place();
    };
    document.addEventListener('pointerdown', onPointer);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', place);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', place);
    };
  }, [open, place]);

  useEffect(() => {
    if (!open || active < 0) return;
    list.current?.querySelector(`#${listId}-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active, listId]);

  const step = (from: number, direction: 1 | -1) => {
    for (let i = from + direction; i >= 0 && i < items.length; i += direction) {
      if (!items[i]?.disabled) return i;
    }
    return from;
  };

  const typeAhead = (key: string) => {
    const now = Date.now();
    typed.current = {
      text: (now - typed.current.at < 700 ? typed.current.text : '') + key.toLowerCase(),
      at: now,
    };
    const { text } = typed.current;
    const start = text.length === 1 ? active + 1 : active;
    for (let n = 0; n < items.length; n += 1) {
      const i = (Math.max(start, 0) + n) % items.length;
      const item = items[i];
      if (item && !item.disabled && item.label.toLowerCase().startsWith(text)) return i;
    }
    return active;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLSelectElement>) => {
    props.onKeyDown?.(event);
    if (event.defaultPrevented || !enhanced) return;
    const { key, altKey } = event;
    if (!open) {
      if (key === ' ' || key === 'Enter' || key === 'ArrowDown' || key === 'ArrowUp' || key === 'F4') {
        // Enter in a form would otherwise do nothing on a select; opening matches what Space does.
        event.preventDefault();
        show();
      }
      return;
    }
    if (key === 'Tab') {
      setOpen(false);
      return;
    }
    event.preventDefault();
    if (key === 'Escape' || (altKey && key === 'ArrowUp')) setOpen(false);
    else if (key === 'ArrowDown') setActive((i) => step(i, 1));
    else if (key === 'ArrowUp') setActive((i) => step(i, -1));
    else if (key === 'Home' || key === 'PageUp') setActive(step(-1, 1));
    else if (key === 'End' || key === 'PageDown') setActive(step(items.length, -1));
    else if (key === 'Enter' || key === ' ') choose(active);
    else if (key.length === 1) setActive(typeAhead(key));
  };

  return (
    <span
      className="m-select-wrap"
      data-enhanced={enhanced ? '' : undefined}
      // Once enhanced the select ignores the pointer (CSS), which reliably keeps every browser's own popup
      // closed, iOS included; the wrapper takes the press instead and the select keeps keyboard focus.
      onMouseDown={(event) => {
        if (!enhanced || event.button !== 0 || list.current?.contains(event.target as Node)) return;
        event.preventDefault();
        select.current?.focus();
        if (open) setOpen(false);
        else show();
      }}
    >
      <select
        ref={select}
        className={cx('m-select', className)}
        {...props}
        aria-expanded={enhanced ? open : undefined}
        aria-controls={enhanced ? listId : undefined}
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        onKeyDown={onKeyDown}
        onBlur={(event) => {
          props.onBlur?.(event);
          close();
        }}
      >
        {placeholder ? <option value="">{placeholder}</option> : null}
        {options.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
      </select>
      {enhanced && host
        ? createPortal(
            <div
              ref={list}
              id={listId}
              className="m-select-list"
              role="listbox"
              popover={popover ? 'manual' : undefined}
              data-open={open ? '' : undefined}
              // Keeps focus on the select while an option is clicked.
              onMouseDown={(event) => event.preventDefault()}
            >
              {items.map((item, i) => {
                const selected = select.current ? select.current.value === item.value : false;
                return (
                  <div
                    key={`${item.value}-${i}`}
                    id={`${listId}-${i}`}
                    role="option"
                    aria-selected={selected}
                    aria-disabled={item.disabled || undefined}
                    data-active={i === active ? '' : undefined}
                    className={cx(
                      'm-select-option',
                      item.value === '' && placeholder && 'm-select-option--placeholder',
                    )}
                    onMouseMove={() => !item.disabled && active !== i && setActive(i)}
                    onClick={() => choose(i)}
                  >
                    <span>{item.label}</span>
                    {selected ? <Check size={16} strokeWidth={2.25} aria-hidden="true" /> : null}
                  </div>
                );
              })}
            </div>,
            host,
          )
        : null}
    </span>
  );
}

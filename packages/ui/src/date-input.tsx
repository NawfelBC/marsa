'use client';

import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { cx } from './cx';
import {
  addDays,
  addMonths,
  formatDateLong,
  formatDateText,
  inRange,
  localToday,
  monthGrid,
  monthOf,
  monthTitle,
  parseDateText,
  type CalendarMonth,
} from './date-grid';

// A date field in the kit's style (the browser's own date popup cannot be themed). The text field takes a
// typed date (31/10/2026, 31 Oct 2026, 2026-10-31) and shows `31 Oct 2026`; the calendar button opens a
// month grid. The form receives the ISO day (`YYYY-MM-DD`) under `name`, exactly as a native date input
// sends it, so server code reads it unchanged. The text field comes first so a wrapping <label> names it.

export interface DateInputProps {
  name: string;
  /** ISO `YYYY-MM-DD`. */
  defaultValue?: string | null;
  required?: boolean;
  disabled?: boolean;
  /** Earliest and latest choosable day, ISO. */
  min?: string;
  max?: string;
  /** The day the calendar marks as today (the tenant's today); the browser's own day by default. */
  today?: string;
  placeholder?: string;
  id?: string;
  className?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
}

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

export function DateInput({
  name,
  defaultValue,
  required,
  disabled,
  min,
  max,
  today: todayProp,
  placeholder = 'dd/mm/yyyy',
  id,
  className,
  ...aria
}: DateInputProps) {
  const initial = defaultValue && parseDateText(defaultValue) ? parseDateText(defaultValue) : null;
  const [value, setValue] = useState<string | null>(initial);
  const [text, setText] = useState(initial ? formatDateText(initial) : '');
  const [open, setOpen] = useState(false);
  const [today, setToday] = useState(todayProp ?? '');
  const [focusDay, setFocusDay] = useState<string>(initial ?? todayProp ?? '');
  const [view, setView] = useState<CalendarMonth | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();

  // The browser's day is only known on the client; reading it during render would mismatch the server.
  useEffect(() => {
    if (!todayProp) setToday(localToday());
  }, [todayProp]);

  // A form reset puts the field back to its default, as it would a native input.
  useEffect(() => {
    const form = input.current?.form;
    if (!form) return;
    const onReset = () => {
      setValue(initial);
      setText(initial ? formatDateText(initial) : '');
    };
    form.addEventListener('reset', onReset);
    return () => form.removeEventListener('reset', onReset);
  }, [initial]);

  // The typed text must be a date the calendar would accept; the browser's own validation reports it.
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    const typed = text.trim() !== '';
    const parsed = typed ? parseDateText(text) : null;
    el.setCustomValidity(
      typed && !parsed
        ? 'Enter a date as dd/mm/yyyy.'
        : parsed && !inRange(parsed, min, max)
          ? `Choose a date ${min && max ? `from ${formatDateText(min)} to ${formatDateText(max)}` : min ? `from ${formatDateText(min)}` : `up to ${formatDateText(max!)}`}.`
          : '',
    );
  }, [text, min, max]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [open]);

  // The panel opens under the field, as the browser's own does; the page scrolls just enough to show it
  // (flipping it above the field cut it off at the top of a phone screen).
  useEffect(() => {
    if (open) panel.current?.scrollIntoView({ block: 'nearest' });
  }, [open]);

  // Keep keyboard focus on the active day while the grid is open.
  useEffect(() => {
    if (!open) return;
    grid.current?.querySelector<HTMLButtonElement>(`[data-day="${focusDay}"]`)?.focus();
  }, [open, focusDay, view]);

  const commit = (iso: string | null) => {
    setValue(iso);
    setText(iso ? formatDateText(iso) : '');
  };

  const show = () => {
    const start = value ?? (today || localToday());
    setFocusDay(start);
    setView(monthOf(start));
    setOpen(true);
  };

  const close = () => {
    setOpen(false);
    root.current?.querySelector<HTMLButtonElement>('.dp-btn')?.focus();
  };

  const choose = (iso: string) => {
    if (!inRange(iso, min, max)) return;
    commit(iso);
    close();
  };

  const move = (iso: string) => {
    setFocusDay(iso);
    setView(monthOf(iso));
  };

  const onGridKey = (event: KeyboardEvent) => {
    const step: Record<string, () => string> = {
      ArrowLeft: () => addDays(focusDay, -1),
      ArrowRight: () => addDays(focusDay, 1),
      ArrowUp: () => addDays(focusDay, -7),
      ArrowDown: () => addDays(focusDay, 7),
      PageUp: () => addMonths(focusDay, event.shiftKey ? -12 : -1),
      PageDown: () => addMonths(focusDay, event.shiftKey ? 12 : 1),
      Home: () => addDays(focusDay, -((new Date(`${focusDay}T00:00:00Z`).getUTCDay() + 6) % 7)),
      End: () => addDays(focusDay, 6 - ((new Date(`${focusDay}T00:00:00Z`).getUTCDay() + 6) % 7)),
    };
    const next = step[event.key];
    if (next) {
      event.preventDefault();
      move(next());
    }
  };

  const shown = view ?? monthOf(value ?? (today || '2000-01-01'));
  const shift = (months: number) => {
    const next = addMonths(
      focusDay || `${shown.year}-${String(shown.month + 1).padStart(2, '0')}-01`,
      months,
    );
    move(next);
  };

  return (
    <div
      ref={root}
      className={cx('dp', className)}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
      }}
    >
      <input
        ref={input}
        id={id}
        className="inp dp-text"
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder={placeholder}
        value={text}
        required={required}
        disabled={disabled}
        aria-describedby={aria['aria-describedby']}
        aria-invalid={aria['aria-invalid']}
        onChange={(event) => {
          setText(event.target.value);
          const parsed = parseDateText(event.target.value);
          setValue(parsed && inRange(parsed, min, max) ? parsed : null);
        }}
        onBlur={() => {
          const parsed = parseDateText(text);
          if (parsed && inRange(parsed, min, max)) setText(formatDateText(parsed));
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && event.altKey) {
            event.preventDefault();
            show();
          }
        }}
      />
      <input type="hidden" name={name} value={value ?? ''} disabled={disabled} />
      <button
        type="button"
        className="dp-btn"
        aria-label={value ? `Choose date, ${formatDateLong(value)}` : 'Choose date'}
        aria-expanded={open}
        aria-controls={panelId}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : show())}
      >
        <Calendar size={15} strokeWidth={1.8} aria-hidden />
      </button>
      {open ? (
        <div id={panelId} className="dp-panel" ref={panel} role="dialog" aria-label="Choose a date">
          <div className="dp-head">
            <button type="button" className="dp-nav" aria-label="Previous month" onClick={() => shift(-1)}>
              <ChevronLeft size={16} strokeWidth={1.8} aria-hidden />
            </button>
            <span className="dp-title" aria-live="polite">
              {monthTitle(shown)}
            </span>
            <button type="button" className="dp-nav" aria-label="Next month" onClick={() => shift(1)}>
              <ChevronRight size={16} strokeWidth={1.8} aria-hidden />
            </button>
          </div>
          <div
            className="dp-grid"
            role="grid"
            aria-label={monthTitle(shown)}
            ref={grid}
            onKeyDown={onGridKey}
          >
            <div className="dp-row" role="row">
              {WEEKDAYS.map((d) => (
                <span key={d} className="dp-wd" role="columnheader" aria-label={d}>
                  {d}
                </span>
              ))}
            </div>
            {monthGrid(shown).map((week) => (
              <div key={week[0]} className="dp-row" role="row">
                {week.map((iso) => {
                  const outside = monthOf(iso).month !== shown.month;
                  const allowed = inRange(iso, min, max);
                  return (
                    <span key={iso} role="gridcell" aria-selected={iso === value}>
                      <button
                        type="button"
                        data-day={iso}
                        className={cx(
                          'dp-day',
                          outside && 'out',
                          iso === today && 'today',
                          iso === value && 'on',
                        )}
                        tabIndex={iso === focusDay ? 0 : -1}
                        disabled={!allowed}
                        aria-label={formatDateLong(iso)}
                        aria-current={iso === today ? 'date' : undefined}
                        onClick={() => choose(iso)}
                      >
                        {Number(iso.slice(8))}
                      </button>
                    </span>
                  );
                })}
              </div>
            ))}
          </div>
          <div className="dp-foot">
            <button
              type="button"
              className="dp-link"
              onClick={() => {
                commit(null);
                close();
              }}
            >
              Clear
            </button>
            {today && inRange(today, min, max) ? (
              <button type="button" className="dp-link" onClick={() => choose(today)}>
                Today
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

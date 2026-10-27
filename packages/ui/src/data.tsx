import type { HTMLAttributes, Key, ReactNode } from 'react';
import { cx } from './cx';

// ---------- Stat ----------

export interface StatProps {
  label: ReactNode;
  value: ReactNode;
  /** The delta always states its comparison, e.g. "+12% vs last Tuesday". */
  delta?: { text: string; direction: 'up' | 'down' };
  note?: ReactNode;
  /** Value colour for emphasis, e.g. money flagged in accent. */
  valueTone?: 'accent' | 'default';
  children?: ReactNode;
  className?: string;
}

export function Stat({ label, value, delta, note, valueTone = 'default', children, className }: StatProps) {
  return (
    <div className={cx('m-stat', className)}>
      <span className="m-stat-label">{label}</span>
      <span className={cx('m-stat-value', valueTone === 'accent' && 'm-stat-value--accent')}>{value}</span>
      {delta ? (
        <span className={delta.direction === 'up' ? 'm-delta-up' : 'm-delta-down'}>{delta.text}</span>
      ) : null}
      {note ? <span className="m-desc">{note}</span> : null}
      {children}
    </div>
  );
}

// ---------- Progress ----------

export interface ProgressProps {
  /** 0–100. Values outside the range are clamped. */
  value: number;
  /** Plain thin track instead of the striped default. */
  thin?: boolean;
  label: string;
  className?: string;
  height?: number;
}

export function Progress({ value, thin = false, label, className, height }: ProgressProps) {
  const clamped = Math.max(0, Math.min(100, value));
  return (
    <div
      className={cx('m-track', thin && 'm-track--thin', className)}
      style={height ? { height } : undefined}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped)}
    >
      <div className="m-fill" style={{ width: `${clamped}%` }} />
    </div>
  );
}

// ---------- ListRow ----------

export interface ListRowProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  tile?: ReactNode;
  meta?: ReactNode;
  title: ReactNode;
  desc?: ReactNode;
  actions?: ReactNode;
  selected?: boolean;
  /** Makes the whole row a link (only when there are no inner actions). */
  href?: string;
}

/** The core row pattern for approvals, activity and invoices. */
export function ListRow({
  tile,
  meta,
  title,
  desc,
  actions,
  selected,
  href,
  className,
  ...props
}: ListRowProps) {
  const body = (
    <>
      {tile}
      <div className="m-row-main">
        {meta ? <span className="m-meta">{meta}</span> : null}
        <span className="m-title">{title}</span>
        {desc ? <span className="m-desc">{desc}</span> : null}
      </div>
      {actions ? <div className="m-row-actions">{actions}</div> : null}
    </>
  );
  const classes = cx('m-row', selected && 'is-on', className);
  if (href) {
    return (
      <a className={classes} href={href} aria-current={selected ? 'true' : undefined} {...props}>
        {body}
      </a>
    );
  }
  return (
    <div className={classes} {...props}>
      {body}
    </div>
  );
}

// ---------- DataTable ----------

export interface Column<Row> {
  key: string;
  header: ReactNode;
  align?: 'left' | 'right';
  render: (row: Row) => ReactNode;
  /** Use JetBrains Mono for identifiers. */
  mono?: boolean;
  /** Highlights the whole column (the recommended option). */
  highlight?: boolean;
  /**
   * A secondary column hidden on narrow desktops (below 1200 or 1024px), so the key columns stay in
   * view. Not the first column: its cell carries the row's rounded start.
   */
  hideBelow?: 1200 | 1024;
  /**
   * Long text (names, descriptions, routes) may wrap to more lines instead of widening the table past
   * its card; the kit keeps every cell on one line otherwise.
   */
  wrap?: boolean;
  /** Shown before the value when a settings table turns into rows (`st-rows`, narrow widths). */
  label?: string;
}

const hideClass = (col: { hideBelow?: 1200 | 1024 }) =>
  col.hideBelow ? `m-hide-lt${col.hideBelow}` : undefined;

/** The cell that ends the row once hidden columns give way, so it takes the rounded end. */
function lastVisibleClasses(columns: Array<{ hideBelow?: 1200 | 1024 }>): Array<string | undefined> {
  const lastShown = (bp: 1200 | 1024) =>
    columns.findLastIndex((c) => !c.hideBelow || (bp === 1200 ? c.hideBelow !== 1200 : false));
  const at1200 = lastShown(1200);
  const at1024 = lastShown(1024);
  const end = columns.length - 1;
  return columns.map(
    (_, i) =>
      cx(i === at1200 && i !== end && 'm-last-lt1200', i === at1024 && i !== end && 'm-last-lt1024') ||
      undefined,
  );
}

export interface DataTableProps<Row> {
  columns: Column<Row>[];
  rows: Row[];
  rowKey: (row: Row) => Key;
  /** Accessible table caption (visually hidden). */
  caption: string;
  selectedKey?: Key;
  /** Extra class per row (e.g. `is-mismatch`). */
  rowClassName?: (row: Row) => string | undefined;
  empty?: ReactNode;
  className?: string;
}

/** "Pill row" table. Wide tables scroll inside the wrapper, never the page. */
export function DataTable<Row>({
  columns,
  rows,
  rowKey,
  caption,
  selectedKey,
  rowClassName,
  empty,
  className,
}: DataTableProps<Row>) {
  const ends = lastVisibleClasses(columns);
  return (
    // Focusable, so a table that scrolls sideways can be scrolled with the keyboard (WCAG 2.1.1); the
    // table inside carries the name.
    <div className={cx('m-tablewrap', className)} tabIndex={0}>
      <table className="m-table">
        <caption className="m-sr">{caption}</caption>
        <thead>
          <tr>
            {columns.map((col) => (
              <th
                key={col.key}
                scope="col"
                className={
                  cx(col.align === 'right' && 'm-right', col.highlight && 'm-col-on', hideClass(col)) ||
                  undefined
                }
              >
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && empty ? (
            <tr>
              <td colSpan={columns.length}>{empty}</td>
            </tr>
          ) : (
            rows.map((row) => {
              const key = rowKey(row);
              return (
                <tr
                  key={key}
                  className={cx(selectedKey === key && 'is-on', rowClassName?.(row)) || undefined}
                >
                  {columns.map((col, i) => (
                    <td
                      key={col.key}
                      data-label={col.label}
                      className={cx(
                        col.align === 'right' && 'm-right m-num',
                        col.mono && 'm-mono',
                        col.highlight && 'm-col-on',
                        hideClass(col),
                        col.wrap && 'm-cell-wrap',
                        ends[i],
                      )}
                    >
                      {col.render(row)}
                    </td>
                  ))}
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}

// ---------- Fields ----------

export function FieldGrid({ className, ...props }: HTMLAttributes<HTMLDListElement>) {
  return <dl className={cx('m-fields', className)} style={{ margin: 0 }} {...props} />;
}

export interface FieldProps {
  label: ReactNode;
  value: ReactNode;
  /** `accent` highlights a computed value (e.g. chargeable weight); `warn` marks a low-confidence value. */
  tone?: 'default' | 'accent' | 'warn';
  mono?: boolean;
  /** Shown under warn-tone values: "Check this value". */
  hint?: ReactNode;
}

export function Field({ label, value, tone = 'default', mono, hint }: FieldProps) {
  return (
    <div className={cx('m-field', tone === 'warn' && 'm-field--warn')}>
      <dt className="m-field-label">{label}</dt>
      <dd
        className={cx('m-field-value', tone === 'accent' && 'm-field-value--accent', mono && 'm-mono')}
        style={{ margin: 0 }}
      >
        {value}
      </dd>
      {hint ? (
        <dd className="m-field-hint" style={{ margin: 0 }}>
          {hint}
        </dd>
      ) : null}
    </div>
  );
}

// ---------- Timeline ----------

export interface TimelineItem {
  id: Key;
  title: ReactNode;
  meta?: ReactNode;
  state: 'done' | 'now' | 'todo';
}

export function Timeline({ items, label }: { items: TimelineItem[]; label?: string }) {
  return (
    <ol className="m-tl" aria-label={label} style={{ margin: 0, padding: 0, listStyle: 'none' }}>
      {items.map((item, index) => (
        <li key={item.id} className="m-tl-item">
          <span
            className={cx('m-tl-dot', item.state === 'done' && 'is-done', item.state === 'now' && 'is-now')}
            aria-hidden="true"
          />
          {index < items.length - 1 ? <span className="m-tl-line" aria-hidden="true" /> : null}
          <div className="m-tl-body">
            <span className="m-tl-title">{item.title}</span>
            {item.meta ? <span className="m-tl-meta">{item.meta}</span> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

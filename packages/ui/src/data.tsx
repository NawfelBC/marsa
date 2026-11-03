import { Check } from 'lucide-react';
import type { HTMLAttributes, Key, ReactNode } from 'react';
import { cx, type Tone } from './cx';

// ---------- Metric ----------

/** A big number with its label and a change (design/screens/Main "Tasks handled since 07:00"). */
export function Stat({
  label,
  value,
  delta,
  note,
  size = 'lg',
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  /** `good` colours it green, `bad` red (fewer errors is good news, so direction alone cannot say). */
  delta?: { text: string; tone: 'good' | 'bad' | 'neutral' };
  note?: ReactNode;
  /** `lg` 30 px (Home), `md` 22 px (phone tiles, crew member). */
  size?: 'lg' | 'md';
  className?: string;
}) {
  return (
    <div className={cx('stat', className)}>
      <span className="meta">{label}</span>
      <div className="stat-line">
        <span className={cx('stat-value num', size)}>{value}</span>
        {delta ? (
          <span
            className={cx(
              'num stat-delta',
              delta.tone === 'good' ? 'c-ok' : delta.tone === 'bad' ? 'c-crit' : 'c-muted',
            )}
          >
            {delta.text}
          </span>
        ) : null}
      </div>
      {note ? <span className="meta">{note}</span> : null}
    </div>
  );
}

/** A thin accent bar (4 px) with its accessible value. */
export function Progress({
  value,
  label,
  tone = 'accent',
  className,
}: {
  value: number;
  label: string;
  tone?: 'accent' | 'ok' | 'warn' | 'crit';
  className?: string;
}) {
  const clamped = Math.max(0, Math.min(100, value));
  return (
    <div
      className={cx('bar-track', tone !== 'accent' && tone, className)}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped)}
    >
      <div style={{ width: `${clamped}%` }} />
    </div>
  );
}

// ---------- Rows ----------

/** The square icon at the start of a row; tinted for problems. */
export function IconTile({
  tone,
  children,
  className,
}: {
  tone?: Tone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span className={cx('ico', tone && tone !== 'muted' && tone, className)} aria-hidden="true">
      {children}
    </span>
  );
}

export function Avatar({
  initials,
  name,
  className,
}: {
  initials: string;
  name?: string;
  className?: string;
}) {
  return (
    <span className={cx('avatar', className)} role={name ? 'img' : undefined} aria-label={name}>
      {initials}
    </span>
  );
}

export interface ListRowProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  /** The icon square (`IconTile`). */
  tile?: ReactNode;
  title: ReactNode;
  /** The meta line under the title. */
  meta?: ReactNode;
  /** A line above the title (who drafted it). */
  eyebrow?: ReactNode;
  /** The age on the right ("4 min"). */
  age?: ReactNode;
  /** The one action at the end. */
  actions?: ReactNode;
  selected?: boolean;
  href?: string;
}

/** One line of a list: icon square, title and meta, right-aligned age and one action (design/screens/Main). */
export function ListRow({
  tile,
  title,
  meta,
  eyebrow,
  age,
  actions,
  selected,
  href,
  className,
  ...props
}: ListRowProps) {
  const body = (
    <>
      {tile}
      <div className="row-main">
        {eyebrow ? <span className="meta">{eyebrow}</span> : null}
        <span className="row-title">{title}</span>
        {meta ? <span className="meta">{meta}</span> : null}
      </div>
      {age ? <span className="meta num row-age">{age}</span> : null}
      {actions ? <div className="row-actions">{actions}</div> : null}
    </>
  );
  const classes = cx('row', selected && 'sel', className);
  if (href && actions) {
    // The title is the link and covers the row; the action stays its own button above it.
    return (
      <div className={cx(classes, 'row-linked')} {...props}>
        {tile}
        <div className="row-main">
          {eyebrow ? <span className="meta">{eyebrow}</span> : null}
          <a href={href} className="row-title row-link" aria-current={selected ? 'true' : undefined}>
            {title}
          </a>
          {meta ? <span className="meta">{meta}</span> : null}
        </div>
        {age ? <span className="meta num row-age">{age}</span> : null}
        <div className="row-actions">{actions}</div>
      </div>
    );
  }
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
  /** Geist Mono, for identifiers. */
  mono?: boolean;
  /** The row's name: text colour and weight 550. */
  strong?: boolean;
  /** Hidden below this width (desktop tables that keep their key columns on narrow screens). */
  hideBelow?: 1200 | 1024;
  /** Hidden while the list column it sits in is narrow (a list beside a side panel; see `.list-main`). */
  hideNarrow?: boolean;
  /** Long text wraps instead of widening the table. */
  wrap?: boolean;
  /** Secondary text colour (a mode, a date). */
  muted?: boolean;
  /** A fixed width, e.g. '120px' or '22%'. */
  width?: string;
}

export interface DataTableProps<Row> {
  columns: Column<Row>[];
  rows: Row[];
  rowKey: (row: Row) => Key;
  /** The table's accessible name. */
  caption: string;
  selectedKey?: Key;
  rowClassName?: (row: Row) => string | undefined;
  /** Shown in the body when there are no rows. */
  empty?: ReactNode;
  /** Header cells stay at the top of a scrolling box. */
  stickyHeader?: boolean;
  /** The whole row opens this page (the first cell's text is the link, stretched over the row). */
  rowHref?: (row: Row) => string | null;
  /** A totals row. */
  footer?: ReactNode;
  /** `roomy` 36/46 (Shipments), `compact` 40 rows with 14 px sides (Approvals, Settings). */
  density?: 'default' | 'roomy' | 'compact';
  /**
   * The list has no data at all (not a filter that matched nothing): only the empty state shows, without
   * column headers that describe nothing yet.
   */
  bare?: boolean;
  className?: string;
}

/** Hairline rows, right-aligned money, horizontal scroll inside its own box. */
export function DataTable<Row>({
  columns,
  rows,
  rowKey,
  caption,
  selectedKey,
  rowClassName,
  empty,
  stickyHeader,
  rowHref,
  footer,
  density = 'default',
  bare,
  className,
}: DataTableProps<Row>) {
  if (bare && rows.length === 0) return <div className={cx('tbl-bare', className)}>{empty}</div>;
  const hide = (col: Column<Row>) =>
    cx(col.hideBelow && `hide-lt-${col.hideBelow}`, col.hideNarrow && 'hide-narrow') || undefined;
  return (
    // Focusable, so a table that scrolls sideways can be scrolled with the keyboard (WCAG 2.1.1).
    <div className={cx('tbl-wrap', className)} tabIndex={0}>
      <table className={cx('tbl', stickyHeader && 'sticky', density !== 'default' && density)}>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {columns.map((col) => (
              <th
                key={col.key}
                scope="col"
                className={cx(col.align === 'right' && 'r', hide(col)) || undefined}
              >
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && empty ? (
            <tr className="tbl-empty">
              <td colSpan={columns.length}>{empty}</td>
            </tr>
          ) : (
            rows.map((row) => {
              const key = rowKey(row);
              const href = rowHref?.(row) ?? null;
              return (
                <tr
                  key={key}
                  className={
                    cx(selectedKey === key && 'sel', href && 'linked', rowClassName?.(row)) || undefined
                  }
                >
                  {columns.map((col, i) => (
                    <td
                      key={col.key}
                      className={
                        cx(
                          col.align === 'right' && 'r num',
                          col.mono && 'mono',
                          col.strong && 'strong',
                          col.muted && 'muted',
                          col.wrap && 'wrap',
                          hide(col),
                        ) || undefined
                      }
                    >
                      {href && i === 0 ? (
                        <a href={href} className="row-link">
                          {col.render(row)}
                        </a>
                      ) : (
                        col.render(row)
                      )}
                    </td>
                  ))}
                </tr>
              );
            })
          )}
        </tbody>
        {footer ? <tfoot>{footer}</tfoot> : null}
      </table>
    </div>
  );
}

// ---------- Facts and key-values ----------

/** A strip of facts joined by 1 px lines (design/screens/Approvals: route, weight, ready date…). */
export function FactsStrip({
  children,
  variant = 'metric',
  min,
  className,
}: {
  children: ReactNode;
  /** `metric`: 16 px figures; `text`: 14 px words; `big`: 22 px (crew member). */
  variant?: 'metric' | 'text' | 'big';
  /** Narrowest column in px (the strip wraps to fill the width). */
  min?: number;
  className?: string;
}) {
  return (
    <dl
      className={cx('facts', variant !== 'metric' && variant, className)}
      style={min ? { gridTemplateColumns: `repeat(auto-fit, minmax(min(${min}px, 100%), 1fr))` } : undefined}
    >
      {children}
    </dl>
  );
}

export function Fact({
  label,
  value,
  note,
  tone,
  mono,
}: {
  label: ReactNode;
  value: ReactNode;
  note?: ReactNode;
  tone?: 'warn' | 'crit' | 'ok' | 'accent';
  mono?: boolean;
}) {
  return (
    <div>
      <dt>{label}</dt>
      <dd className={cx(tone && `c-${tone}`, mono && 'mono')}>{value}</dd>
      {note ? <dd className="note">{note}</dd> : null}
    </div>
  );
}

/** Label on the left, value on the right (rails: customer, terms, dates). */
export function KeyValue({
  items,
  align = 'right',
  className,
}: {
  items: Array<{ label: ReactNode; value: ReactNode; key?: Key }>;
  /** `left` for the console's denser lists. */
  align?: 'right' | 'left';
  className?: string;
}) {
  return (
    <dl className={cx('kv', align === 'left' && 'left', className)}>
      {items.map((item, i) => (
        <div key={item.key ?? i} className="kv-row">
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

// ---------- Progress steps and timeline ----------

const STEP_WORD: Record<'done' | 'now' | 'todo' | 'expected', string> = {
  done: ', done',
  now: ', current',
  todo: ', to come',
  expected: ', expected',
};

export interface Step {
  key: Key;
  label: ReactNode;
  meta?: ReactNode;
  state: 'done' | 'now' | 'todo';
}

/** A shipment's stages as bars: done in --text-2, now in accent (design/screens/ShipmentDetail). */
export function ProgressSteps({ steps, label }: { steps: Step[]; label: string }) {
  return (
    <ol className="steps" aria-label={label}>
      {steps.map((s) => (
        <li
          key={s.key}
          className={s.state === 'todo' ? undefined : s.state}
          aria-current={s.state === 'now' ? 'step' : undefined}
        >
          <b>{s.label}</b>
          <span className="sr-only">{STEP_WORD[s.state]}</span>
          {s.meta ? <span>{s.meta}</span> : null}
        </li>
      ))}
    </ol>
  );
}

export interface TimelineItem {
  id: Key;
  title: ReactNode;
  meta?: ReactNode;
  /** What happened at that time, on the right ("09:42"). */
  aside?: ReactNode;
  /** `expected`: a hollow dot, for something announced but not happened yet (an estimate). */
  state?: 'done' | 'now' | 'todo' | 'expected';
  /** Shown on hover (where an item came from). */
  hint?: string;
}

/** Events joined by a thin line, oldest or newest first as given. */
export function Timeline({ items, label }: { items: TimelineItem[]; label?: string }) {
  return (
    <ol className="tl" aria-label={label}>
      {items.map((item) => (
        <li key={item.id} className={item.aside ? 'with-aside' : undefined} title={item.hint}>
          <i
            className={cx(
              item.state === 'done' && 'on',
              item.state === 'now' && 'accent',
              item.state === 'expected' && 'hollow',
            )}
            aria-hidden="true"
          />
          <div className="tl-body">
            <span className="tl-title">
              {item.title}
              {item.state ? <span className="sr-only">{STEP_WORD[item.state]}</span> : null}
            </span>
            {item.meta ? <span className="meta">{item.meta}</span> : null}
          </div>
          {item.aside ? <span className="meta num">{item.aside}</span> : null}
        </li>
      ))}
    </ol>
  );
}

// ---------- Checks ----------

export type CheckStatus = 'pass' | 'warn' | 'fail';

/** A check and its result: a green tick when it passed (design/screens/Approvals "Checked"). */
export function CheckLine({
  status = 'pass',
  icon,
  children,
}: {
  status?: CheckStatus;
  /** Replaces the tick (warnings and failures pass their own icon). */
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <li className={cx('chk', status === 'warn' && 'warn', status === 'fail' && 'crit')}>
      {icon ?? <Check size={15} strokeWidth={2} aria-hidden="true" />}
      <span>{children}</span>
    </li>
  );
}

export function CheckList({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <ul className="chk-list" aria-label={label}>
      {children}
    </ul>
  );
}

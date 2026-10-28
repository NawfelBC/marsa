'use client';

import { Kbd, PaletteDialog } from '@marsa/ui';
import {
  Bell,
  Box,
  Building2,
  ChartColumn,
  CircleCheck,
  FileStack,
  House,
  Inbox,
  LayoutGrid,
  Mail,
  MessageCircleQuestion,
  Plus,
  Plug,
  ReceiptText,
  Search,
  SlidersHorizontal,
  Table,
  Tag,
  UserRound,
  Users,
  type LucideIcon,
} from 'lucide-react';
import {
  Fragment,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { matchRanges, queryWords } from '../search/_lib/highlight';
import { GROUP_LABEL, type SearchGroup, type SearchItem } from '../search/_lib/items';

// Global search (02 §2.3, design/screens/SearchPalette): the sidebar's Search button is a link to
// /app/search (works without JavaScript); with JavaScript, it and Ctrl K / ⌘K open the palette. Before
// typing it offers what this person opened lately, the screens and the actions; typing filters the screens
// at once and searches records from two letters. The first row is always chosen, so Enter opens the best
// match; the last row opens the full results page. "N" then "Q" or "S" starts a new quote or shipment.

export interface PaletteLink {
  label: string;
  href: string;
  /** Other words people use for the screen ("rates" for Pricing rules). */
  keywords?: string;
  /** A quiet note on the right ("142 active", "7 waiting"). */
  meta?: string;
}

/** A "New …" action, with its two-key shortcut ("N", then the key). */
export interface PaletteAction {
  label: string;
  href: string;
  key: string;
}

interface Row {
  key: string;
  icon: LucideIcon;
  title: string;
  detail?: string;
  meta?: string;
  keys?: string[];
  href: string | null;
  /** A record row from a query that is no longer the one typed: Enter goes to the results page instead. */
  stale?: boolean;
  recent?: SearchItem;
}

interface Section {
  key: string;
  label: string;
  rows: Row[];
}

const GROUP_ICON: Record<SearchGroup, LucideIcon> = {
  shipments: Box,
  quotes: Tag,
  invoices: ReceiptText,
  organizations: Building2,
  messages: Mail,
};
/** Each screen's own icon, by address (the server sends plain data, so the icon is picked here). */
const PAGE_ICON: Record<string, LucideIcon> = {
  '/app': House,
  '/app/approvals': CircleCheck,
  '/app/shipments': Box,
  '/app/quotes': Tag,
  '/app/tenders': FileStack,
  '/app/ask': MessageCircleQuestion,
  '/app/invoices': ReceiptText,
  '/app/crew': Users,
  '/app/reports': ChartColumn,
  '/app/inbox': Inbox,
  '/app/quotes/new': Plus,
  '/app/shipments/new': Plus,
  '/app/customers/new': Plus,
  '/app/customers': Building2,
  '/app/notifications': Bell,
  '/app/settings/pricing': SlidersHorizontal,
  '/app/settings/rate-sheets': Table,
  '/app/settings/approvals': CircleCheck,
  '/app/settings/connections': Plug,
  '/app/settings/team': Users,
  '/app/settings/profile': UserRound,
};
const GROUPS: SearchGroup[] = ['shipments', 'quotes', 'invoices', 'organizations', 'messages'];

const RECENT_MAX = 5;

/** Recents are kept per person and company, so a shared browser or "View as" never shows another's. */
const recentKey = (scope: string) => `marsa.search.recent:${scope}`;

/** What this person opened from the palette lately; per browser, and only a convenience. */
function readRecent(scope: string): SearchItem[] {
  try {
    const raw = window.localStorage.getItem(recentKey(scope));
    const list: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) return [];
    return list
      .filter(
        (i): i is SearchItem =>
          typeof i === 'object' &&
          i !== null &&
          typeof (i as SearchItem).title === 'string' &&
          typeof (i as SearchItem).href === 'string' &&
          // Only the app's own pages: a stored value is never trusted to be a safe address.
          (i as SearchItem).href!.startsWith('/app/') &&
          GROUPS.includes((i as SearchItem).group),
      )
      .slice(0, RECENT_MAX);
  } catch {
    return [];
  }
}

function remember(scope: string, item: SearchItem) {
  try {
    const rest = readRecent(scope).filter((i) => i.href !== item.href);
    window.localStorage.setItem(recentKey(scope), JSON.stringify([item, ...rest].slice(0, RECENT_MAX)));
  } catch {
    // Private windows and blocked storage simply have no recents.
  }
}

/** Every typed word appears in the screen's name or keywords. */
function matchesLink(link: PaletteLink, text: string) {
  const hay = `${link.label} ${link.keywords ?? ''}`.toLowerCase();
  const words = queryWords(text);
  return words.length > 0 && words.every((w) => hay.includes(w));
}

/** The typed words marked in a row, so the eye finds why it matched. */
function Highlight({ text, query }: { text: string; query: string }) {
  const ranges = matchRanges(text, query);
  if (ranges.length === 0) return <>{text}</>;
  const parts: ReactNode[] = [];
  let at = 0;
  for (const [start, end] of ranges) {
    if (start > at) parts.push(<Fragment key={`t${at}`}>{text.slice(at, start)}</Fragment>);
    parts.push(<mark key={`m${start}`}>{text.slice(start, end)}</mark>);
    at = end;
  }
  if (at < text.length) parts.push(<Fragment key={`t${at}`}>{text.slice(at)}</Fragment>);
  return <>{parts}</>;
}

const noSubscription = () => () => {};

/** True while focus is in a field, where letters are typing, not shortcuts. */
function typing(target: EventTarget | null) {
  const el = target as HTMLElement | null;
  return Boolean(el?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])'));
}

/** Another layer is open (a dialog or a menu): shortcuts wait until it closes. */
function layerOpen() {
  return Boolean(document.querySelector('dialog[open]:not(.pal), .menu-panel:not([hidden])'));
}

export function SearchButton({
  links,
  actions,
  scope,
}: {
  links: PaletteLink[];
  actions: PaletteAction[];
  /** Who and which company the recents belong to. */
  scope: string;
}) {
  const [open, setOpen] = useState(false);
  // The hint matches the keyboard: ⌘K on a Mac, Ctrl K elsewhere (and on the server).
  const shortcut = useSyncExternalStore(
    noSubscription,
    () => (/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K'),
    () => 'Ctrl K',
  );
  const button = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    let chord = 0;
    const onKey = (e: globalThis.KeyboardEvent) => {
      // The button lives in the desktop sidebar; below 768 px it is hidden and the phone uses /app/search.
      const visible = Boolean(button.current && button.current.getClientRects().length > 0);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        if (!visible || (layerOpen() && !open)) return;
        e.preventDefault();
        setOpen((o) => !o);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.isComposing || !visible) return;
      if (typing(e.target) || layerOpen() || document.querySelector('dialog[open]')) return;
      const key = e.key.toLowerCase();
      if (key === 'n') {
        chord = Date.now();
        return;
      }
      const action = Date.now() - chord < 1200 ? actions.find((a) => a.key.toLowerCase() === key) : undefined;
      chord = 0;
      if (action) {
        e.preventDefault();
        window.location.assign(action.href);
      }
    };
    window.addEventListener('keydown', onKey);
    // Tests wait for this instead of racing hydration.
    button.current?.setAttribute('data-shortcut-ready', '');
    return () => window.removeEventListener('keydown', onKey);
  }, [actions, open]);
  return (
    <>
      <a
        ref={button}
        href="/app/search"
        className="search-btn"
        aria-haspopup="dialog"
        onClick={(e) => {
          e.preventDefault();
          setOpen(true);
        }}
      >
        <Search size={15} strokeWidth={1.8} aria-hidden="true" />
        <span>Search</span>
        <Kbd>{shortcut}</Kbd>
      </a>
      <PaletteDialog open={open} onClose={() => setOpen(false)} label="Search">
        <SearchPalette links={links} actions={actions} scope={scope} onClose={() => setOpen(false)} />
      </PaletteDialog>
    </>
  );
}

function SearchPalette({
  links,
  actions,
  scope,
  onClose,
}: {
  links: PaletteLink[];
  actions: PaletteAction[];
  scope: string;
  onClose: () => void;
}) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState<SearchItem[]>([]);
  /** The text the shown results answer: Enter never opens a result of an earlier query. */
  const [answered, setAnswered] = useState('');
  const [loading, setLoading] = useState(false);
  const [recent] = useState(() => readRecent(scope));
  /** The chosen row, for the list it was chosen in: a new list chooses its first row again, as Linear does. */
  const [choice, setChoice] = useState({ list: '', index: 0 });
  const base = useId().replace(/:/g, '');
  const input = useRef<HTMLInputElement>(null);
  const text = q.trim();
  const searching = text.length >= 2;

  useEffect(() => {
    requestAnimationFrame(() => input.current?.focus());
  }, []);

  useEffect(() => {
    if (!searching) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(`/app/search/results?q=${encodeURIComponent(text)}`, {
          signal: controller.signal,
        });
        if (res.ok) {
          const data = (await res.json()) as { items: SearchItem[] };
          setItems(data.items);
          setAnswered(text);
        }
      } catch {
        // An aborted or failed request leaves the last results; the last row still opens the results page.
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 120);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [text, searching]);

  const sections = useMemo<Section[]>(() => {
    const linkRow = (l: PaletteLink): Row => ({
      key: `page:${l.href}`,
      icon: PAGE_ICON[l.href] ?? LayoutGrid,
      title: l.label,
      meta: l.meta,
      href: l.href,
    });
    const actionRow = (a: PaletteAction): Row => ({
      key: `action:${a.href}`,
      icon: PAGE_ICON[a.href] ?? Plus,
      title: a.label,
      keys: ['N', a.key],
      href: a.href,
    });
    const matchingActions = (t: string) =>
      actions.filter((a) => queryWords(t).every((w) => a.label.toLowerCase().includes(w)));
    if (!text) {
      return [
        {
          key: 'recent',
          label: 'Recently opened',
          rows: recent.map((i) => ({
            key: `recent:${i.href}`,
            icon: GROUP_ICON[i.group],
            title: i.title,
            detail: i.detail,
            href: i.href,
            recent: i,
          })),
        },
        { key: 'pages', label: 'Go to', rows: links.map(linkRow) },
        { key: 'actions', label: 'Actions', rows: actions.map(actionRow) },
      ].filter((s) => s.rows.length);
    }
    const stale = answered !== text;
    const records: Section[] = searching
      ? GROUPS.map((g) => ({
          key: g,
          label: GROUP_LABEL[g],
          rows: items
            .filter((i) => i.group === g)
            .map((i) => ({
              key: `${i.group}:${i.id}`,
              icon: GROUP_ICON[i.group],
              title: i.title,
              detail: i.detail,
              href: i.href,
              stale,
              recent: i,
            })),
        }))
      : [];
    const all: Row = {
      key: 'all',
      icon: Search,
      title: `See all results for “${text}”`,
      href: `/app/search?q=${encodeURIComponent(text)}`,
    };
    return [
      // A reference typed in full is what people look for most; screens follow the records.
      ...records,
      { key: 'pages', label: 'Go to', rows: links.filter((l) => matchesLink(l, text)).map(linkRow) },
      { key: 'actions', label: 'Actions', rows: matchingActions(text).map(actionRow) },
      // Nothing found means the results page would be empty too: the note says so instead.
      ...(searching && !(answered === text && items.length === 0)
        ? [{ key: 'more', label: '', rows: [all] }]
        : []),
    ].filter((s) => s.rows.length);
  }, [text, searching, items, answered, links, actions, recent]);

  /** The rows Up, Down and Enter move through: those that lead somewhere. */
  const reachable = useMemo(() => sections.flatMap((s) => s.rows).filter((r) => r.href), [sections]);
  const listKey = reachable.map((r) => r.key).join('|');
  const active = choice.list === listKey ? choice.index : 0;
  const setActive = (index: number) => setChoice({ list: listKey, index });
  const current = reachable[Math.min(active, reachable.length - 1)];
  const optionId = (r: Row) => `${base}-${r.key.replace(/[^a-zA-Z0-9-]/g, '_')}`;

  // Only keyboard moves and fresh results scroll: a hovered row that is half out of view must stay
  // where it is, or the list creeps under a resting pointer.
  const followActive = useRef(true);
  const scrolledList = useRef(listKey);
  useEffect(() => {
    const listChanged = scrolledList.current !== listKey;
    scrolledList.current = listKey;
    if (!followActive.current && !listChanged) return;
    if (current) document.getElementById(optionId(current))?.scrollIntoView({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the id derives from `current` alone
  }, [current, listKey]);

  const open = (row: Row) => {
    if (!row.href) return;
    if (row.stale) return go(`/app/search?q=${encodeURIComponent(text)}`);
    if (row.recent) remember(scope, row.recent);
    go(row.href);
  };
  const go = (href: string) => {
    onClose();
    window.location.assign(href);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || (e.ctrlKey && (e.key === 'n' || e.key === 'p'))) {
      e.preventDefault();
      if (reachable.length === 0) return;
      const step = e.key === 'ArrowDown' || e.key === 'n' ? 1 : -1;
      followActive.current = true;
      setActive((active + step + reachable.length) % reachable.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (current) open(current);
      else if (text) go(`/app/search?q=${encodeURIComponent(text)}`);
    }
  };

  const recordCount = searching && answered === text ? items.length : null;
  let note: ReactNode = null;
  if (searching && answered !== text && loading && items.length === 0) note = 'Searching…';
  else if (searching && recordCount === 0 && !sections.some((s) => s.key === 'pages'))
    note = `No shipments, quotes, invoices, companies or emails match “${text}”.`;
  else if (text.length === 1 && reachable.length === 0) note = 'Keep typing to search records.';

  return (
    <>
      <label className="pal-field">
        <Search size={18} strokeWidth={1.8} aria-hidden="true" />
        <input
          ref={input}
          type="text"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Search shipments, quotes, B/L, container, customer…"
          aria-label="Search shipments, quotes, invoices, companies and emails"
          role="combobox"
          aria-expanded={reachable.length > 0}
          aria-controls={`${base}-list`}
          aria-autocomplete="list"
          aria-activedescendant={current ? optionId(current) : undefined}
          autoComplete="off"
          spellCheck={false}
        />
        <Kbd>esc</Kbd>
      </label>
      <div id={`${base}-list`} role="listbox" aria-label="Results" className="pal-list">
        {sections.map((s) => (
          <div key={s.key} role="group" aria-label={s.label || 'More'} className="pal-g">
            {s.label ? (
              <div className="pal-h" aria-hidden="true">
                {s.label}
              </div>
            ) : null}
            {s.rows.map((r) => {
              const on = r === current;
              const Glyph = r.icon;
              return (
                <div
                  key={r.key}
                  id={optionId(r)}
                  role="option"
                  aria-selected={on}
                  aria-disabled={r.href ? undefined : true}
                  className="pal-r"
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseMove={() => {
                    const i = reachable.indexOf(r);
                    if (i < 0 || i === active) return;
                    followActive.current = false;
                    setActive(i);
                  }}
                  onClick={() => open(r)}
                >
                  <Glyph size={15} strokeWidth={1.8} aria-hidden="true" />
                  {r.detail ? (
                    <>
                      <span className="pal-t num">
                        <Highlight text={r.title} query={r.key === 'all' ? '' : text} />
                      </span>
                      <span className="pal-d">
                        <Highlight text={r.detail} query={text} />
                      </span>
                    </>
                  ) : (
                    <span className="pal-d" style={{ color: 'var(--text)' }}>
                      <Highlight text={r.title} query={r.key === 'all' ? '' : text} />
                    </span>
                  )}
                  {r.meta ? <span className="meta">{r.meta}</span> : null}
                  {r.keys ? (
                    <span style={{ display: 'inline-flex', gap: 4 }} aria-hidden="true">
                      {r.keys.map((k) => (
                        <Kbd key={k}>{k}</Kbd>
                      ))}
                    </span>
                  ) : r.href ? (
                    <span className="kbd pal-enter" aria-hidden="true" />
                  ) : (
                    <span className="meta">No page</span>
                  )}
                </div>
              );
            })}
          </div>
        ))}
        {note ? <div className="pal-note">{note}</div> : null}
      </div>
      <footer className="pal-foot">
        <span className="pal-keys" aria-hidden="true">
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd> to move
        </span>
        <span className="pal-keys" aria-hidden="true">
          <Kbd>↵</Kbd> to open
        </span>
        <span className="pal-keys" aria-hidden="true">
          <Kbd>esc</Kbd> to close
        </span>
        <span className="pal-scope" role="status">
          {recordCount === null
            ? loading
              ? 'Searching…'
              : 'Searches shipments, B/L and container numbers, quotes, invoices, customers'
            : recordCount === 0
              ? 'No results'
              : `${recordCount} record${recordCount === 1 ? '' : 's'} found`}
        </span>
      </footer>
    </>
  );
}

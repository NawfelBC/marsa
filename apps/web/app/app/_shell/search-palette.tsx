'use client';

import { Kbd, PaletteDialog, SearchInput } from '@marsa/ui/legacy';
import {
  ArrowRight,
  Bell,
  Box,
  Building2,
  ChartColumn,
  CircleCheck,
  CornerDownLeft,
  FileStack,
  House,
  Inbox,
  LayoutGrid,
  Mail,
  MessageCircleQuestion,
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

// Global search (02 §2.3): the top bar's field submits to /app/search (works without JavaScript); with
// JavaScript, focusing it or pressing Ctrl K / ⌘K opens the palette. Before typing it offers the screens
// and what this person opened lately; typing filters the screens at once and searches records from two
// letters. The first row is always chosen, so Enter opens the best match; the last row opens the full
// results page.

export interface PaletteLink {
  label: string;
  href: string;
  /** Other words people use for the screen ("rates" for Pricing rules). */
  keywords?: string;
}

interface Row {
  key: string;
  icon: LucideIcon;
  title: string;
  detail?: string;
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

const RECENT_KEY = 'marsa.search.recent';
const RECENT_MAX = 5;

/** What this person opened from the palette lately; per browser, and only a convenience. */
function readRecent(): SearchItem[] {
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) return [];
    return list
      .filter(
        (i): i is SearchItem =>
          typeof i === 'object' &&
          i !== null &&
          typeof (i as SearchItem).title === 'string' &&
          typeof (i as SearchItem).href === 'string' &&
          GROUPS.includes((i as SearchItem).group),
      )
      .slice(0, RECENT_MAX);
  } catch {
    return [];
  }
}

function remember(item: SearchItem) {
  try {
    const rest = readRecent().filter((i) => i.href !== item.href);
    window.localStorage.setItem(RECENT_KEY, JSON.stringify([item, ...rest].slice(0, RECENT_MAX)));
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
    parts.push(
      <mark key={`m${start}`} className="m-palette-hl">
        {text.slice(start, end)}
      </mark>,
    );
    at = end;
  }
  if (at < text.length) parts.push(<Fragment key={`t${at}`}>{text.slice(at)}</Fragment>);
  return <>{parts}</>;
}

const noSubscription = () => () => {};

export function SearchBox({ links }: { links: PaletteLink[] }) {
  const [open, setOpen] = useState(false);
  // The hint matches the keyboard: ⌘K on a Mac, Ctrl K elsewhere (and on the server).
  const shortcut = useSyncExternalStore(
    noSubscription,
    () => (/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'),
    () => 'Ctrl K',
  );
  const searchForm = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    // Tests wait for this instead of racing hydration.
    searchForm.current?.setAttribute('data-shortcut-ready', '');
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <>
      <form ref={searchForm} action="/app/search" role="search" aria-label="Search everywhere">
        <SearchInput
          label="Search"
          name="q"
          className="m-search--palette"
          placeholder="Search anything"
          shortcut={shortcut}
          onFocus={(e) => {
            e.currentTarget.blur();
            setOpen(true);
          }}
        />
      </form>
      <PaletteDialog open={open} onClose={() => setOpen(false)} label="Search">
        <SearchPalette links={links} onClose={() => setOpen(false)} />
      </PaletteDialog>
    </>
  );
}

function SearchPalette({ links, onClose }: { links: PaletteLink[]; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState<SearchItem[]>([]);
  /** The text the shown results answer: Enter never opens a result of an earlier query. */
  const [answered, setAnswered] = useState('');
  const [loading, setLoading] = useState(false);
  const [recent] = useState(readRecent);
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
      href: l.href,
    });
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
      // Nothing found means the results page would be empty too: the note says so instead.
      ...(searching && !(answered === text && items.length === 0)
        ? [{ key: 'more', label: '', rows: [all] }]
        : []),
    ].filter((s) => s.rows.length);
  }, [text, searching, items, answered, links, recent]);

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
    if (row.recent) remember(row.recent);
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
      <div className="m-palette-field">
        <Search
          size={18}
          strokeWidth={2}
          style={{ color: 'var(--faint)', flex: 'none' }}
          aria-hidden="true"
        />
        <input
          ref={input}
          type="text"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Search shipments, containers, B/Ls, quotes, invoices, companies…"
          aria-label="Search shipments, quotes, invoices, companies and emails"
          role="combobox"
          aria-expanded={reachable.length > 0}
          aria-controls={`${base}-list`}
          aria-autocomplete="list"
          aria-activedescendant={current ? optionId(current) : undefined}
          autoComplete="off"
          spellCheck={false}
        />
      </div>
      <div id={`${base}-list`} role="listbox" aria-label="Results" className="m-palette-list">
        {sections.map((s) => (
          <div key={s.key} role="group" aria-label={s.label || 'More'} className="m-palette-group">
            {s.label ? (
              <div className="m-palette-heading" aria-hidden="true">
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
                  className="m-palette-item"
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseMove={() => {
                    const i = reachable.indexOf(r);
                    if (i < 0 || i === active) return;
                    followActive.current = false;
                    setActive(i);
                  }}
                  onClick={() => open(r)}
                >
                  <span className="m-palette-icon" aria-hidden="true">
                    <Glyph size={15} strokeWidth={1.8} />
                  </span>
                  <span className="m-palette-text">
                    <span className="m-palette-title">
                      <Highlight text={r.title} query={r.key === 'all' ? '' : text} />
                    </span>
                    {r.detail ? (
                      <span className="m-palette-detail">
                        <Highlight text={r.detail} query={text} />
                      </span>
                    ) : null}
                  </span>
                  {r.href ? (
                    <ArrowRight className="m-palette-go" size={15} strokeWidth={1.8} aria-hidden="true" />
                  ) : (
                    <span className="m-palette-detail">No page</span>
                  )}
                </div>
              );
            })}
          </div>
        ))}
        {note ? <div className="m-palette-note">{note}</div> : null}
      </div>
      <div className="m-palette-foot">
        <span role="status">
          {recordCount === null
            ? loading
              ? 'Searching…'
              : text
                ? ''
                : 'Type a reference, a company or a few words'
            : recordCount === 0
              ? 'No results'
              : `${recordCount} record${recordCount === 1 ? '' : 's'} found`}
        </span>
        <span className="m-palette-keys" aria-hidden="true">
          <span>
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd> to move
          </span>
          <span>
            <Kbd>
              <CornerDownLeft size={11} strokeWidth={2} style={{ verticalAlign: '-1px' }} />
            </Kbd>{' '}
            to open
          </span>
          <span>
            <Kbd>Esc</Kbd> to close
          </span>
        </span>
      </div>
    </>
  );
}

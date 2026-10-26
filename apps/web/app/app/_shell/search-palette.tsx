'use client';

import { Dialog, SearchInput } from '@marsa/ui';
import { useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { GROUP_LABEL, type SearchItem } from '../search/_lib/items';

// Global search (02 §2.3): the top bar's field submits to /app/search (works without JavaScript); with
// JavaScript, focusing it or pressing Ctrl K / ⌘K opens the palette, which searches as you type.
// Up and down move through the results, Enter opens one (or all results when none is chosen).

const noSubscription = () => () => {};

export function SearchBox() {
  const [open, setOpen] = useState(false);
  // The hint matches the keyboard: ⌘K on a Mac, Ctrl K elsewhere (and on the server).
  const shortcut = useSyncExternalStore(
    noSubscription,
    () => (/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'),
    () => 'Ctrl K',
  );
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <>
      <form action="/app/search" role="search" aria-label="Search everywhere">
        <SearchInput
          label="Search"
          name="q"
          placeholder="Search anything"
          shortcut={shortcut}
          onFocus={(e) => {
            e.currentTarget.blur();
            setOpen(true);
          }}
        />
      </form>
      <SearchPalette open={open} onClose={() => setOpen(false)} />
    </>
  );
}

export function SearchPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState<SearchItem[]>([]);
  /** The text the shown results answer: Enter never opens a result of an earlier query. */
  const [answered, setAnswered] = useState('');
  const [active, setActive] = useState(-1);
  const [loading, setLoading] = useState(false);
  const base = useId().replace(/:/g, '');
  const input = useRef<HTMLInputElement>(null);
  const reachable = items.filter((i) => i.href);

  useEffect(() => {
    if (open) requestAnimationFrame(() => input.current?.focus());
  }, [open]);

  useEffect(() => {
    const text = q.trim();
    if (text.length < 2) return;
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
          setActive(-1);
        }
      } catch {
        // An aborted or failed request leaves the last results; Enter still opens the results page.
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 150);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [q]);

  const go = (href: string) => {
    onClose();
    window.location.assign(href);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (reachable.length === 0) return;
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((a) => (a + step + reachable.length) % reachable.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      // Enter opens the chosen result, else the first one (02 §2.3), else the results page.
      const fresh = answered === q.trim();
      const chosen = fresh ? (reachable[active] ?? reachable[0]) : undefined;
      if (chosen?.href) go(chosen.href);
      else if (q.trim()) go(`/app/search?q=${encodeURIComponent(q.trim())}`);
    }
  };
  const shown = q.trim().length >= 2 ? items : [];
  const groups = (['shipments', 'quotes', 'invoices', 'organizations', 'messages'] as const)
    .map((g) => ({ group: g, items: shown.filter((i) => i.group === g) }))
    .filter((g) => g.items.length);
  const activeItem = reachable[active];

  return (
    <Dialog open={open} onClose={onClose} title="Search">
      <div className="m-stack" style={{ gap: 12, minWidth: 'min(560px, 100%)' }}>
        <SearchInput
          ref={input}
          label="Search shipments, quotes, invoices, companies and emails"
          placeholder="Shipment, container, B/L, quote, invoice, company, email"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKeyDown}
          role="combobox"
          aria-expanded={shown.length > 0}
          aria-controls={`${base}-list`}
          aria-autocomplete="list"
          aria-activedescendant={activeItem ? `${base}-${activeItem.group}-${activeItem.id}` : undefined}
        />
        <div
          id={`${base}-list`}
          role="listbox"
          aria-label="Results"
          style={{ maxHeight: 420, overflowY: 'auto' }}
        >
          {groups.map((g) => (
            <div key={g.group} role="group" aria-label={GROUP_LABEL[g.group]} style={{ marginBottom: 8 }}>
              <div className="m-eyebrow" style={{ padding: '6px 4px' }} aria-hidden="true">
                {GROUP_LABEL[g.group]}
              </div>
              {g.items.map((i) => {
                const on = activeItem === i;
                return (
                  <div
                    key={i.id}
                    id={`${base}-${i.group}-${i.id}`}
                    role="option"
                    aria-selected={on}
                    aria-disabled={i.href ? undefined : true}
                    className={on ? 'm-row is-on' : 'm-row'}
                    style={{ cursor: i.href ? 'pointer' : 'default' }}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => i.href && go(i.href)}
                  >
                    <span className="m-row-main">
                      <span className="m-title" style={{ fontSize: 14 }}>
                        {i.title}
                      </span>
                      <span className="m-desc">{i.detail}</span>
                    </span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <div role="status" className="m-desc" style={{ minHeight: 18 }}>
          {q.trim().length < 2
            ? 'Type at least two letters.'
            : loading && shown.length === 0
              ? 'Searching…'
              : shown.length === 0
                ? `Nothing found for “${q.trim()}”.`
                : `${shown.length} results. Enter opens the first; the full list is on the results page.`}
        </div>
      </div>
    </Dialog>
  );
}

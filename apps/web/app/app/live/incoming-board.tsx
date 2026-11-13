'use client';

import { incomingCard, type IncomingCard } from '@marsa/core/incoming';
import { Badge, cx } from '@marsa/ui';
import { AlertTriangle, Check, Clock, Mail, MessageCircle, Paperclip } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useCrewEvents, useLiveStatus } from '../_components/live';

// "Incoming" on Live (B280): one card per email or WhatsApp message, shown the moment it is stored (from
// the stream's `inbound` event), then its path as the crew works. The cards are re-read, debounced, when
// the stream says something happened; every label comes from `@marsa/core/incoming` (code, never the AI).

const REFETCH_MS = 700;

// The page renders the desktop and the phone tree at once: both boards share one request in flight.
// Shared only when it started a moment ago: one started before a newer event may not include it.
let inflight: { at: number; cards: Promise<IncomingCard[]> } | null = null;
function fetchCards(): Promise<IncomingCard[]> {
  if (inflight && Date.now() - inflight.at < 300) return inflight.cards;
  const cards = fetch('/api/live/incoming', { cache: 'no-store' })
    .then(async (res) => {
      if (!res.ok) throw new Error(String(res.status));
      return ((await res.json()) as { cards: IncomingCard[] }).cards;
    })
    .finally(() => {
      if (inflight?.cards === cards) inflight = null;
    });
  inflight = { at: Date.now(), cards };
  return cards;
}

function ago(at: string, now: number): string {
  const s = Math.max(0, Math.round((now - Date.parse(at)) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ${m % 60} min ago`;
  const d = Math.floor(h / 24);
  return `${d} ${d === 1 ? 'day' : 'days'} ago`;
}

function clock(at: string, tz: string): string {
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: tz }).format(
    new Date(at),
  );
}

export function IncomingBoard({ initial, tz }: { initial: IncomingCard[]; tz: string }) {
  const [cards, setCards] = useState(initial);
  const [fresh, setFresh] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [error, setError] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Only the latest request's answer is shown (answers can come back out of order).
  const seq = useRef(0);
  const { status } = useLiveStatus();

  const refetch = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      timer.current = null;
      const mine = ++seq.current;
      try {
        const next = await fetchCards();
        if (mine !== seq.current) return;
        setCards(next);
        setError(false);
      } catch {
        if (mine === seq.current) setError(true);
      }
    }, REFETCH_MS);
  }, []);

  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  // Relative times move on; a card still working is re-read now and then so "stuck" can show.
  useEffect(() => {
    const id = setInterval(() => {
      setNow(Date.now());
      if (cards.some((c) => c.result.tone === 'working')) refetch();
    }, 30_000);
    return () => clearInterval(id);
  }, [cards, refetch]);

  useCrewEvents((e) => {
    if (e.type === 'inbound') {
      // Shown at once from the event's own facts; the full path follows with the re-read.
      setCards((prev) =>
        prev.some((c) => c.id === e.messageId)
          ? prev
          : [
              incomingCard({
                message: {
                  id: e.messageId,
                  channel: e.channel,
                  fromName: e.from,
                  fromAddress: null,
                  subject: e.subject,
                  attachments: Array.from({ length: e.attachments }, (_, i) => `Attachment ${i + 1}`),
                  status: 'new',
                  classification: null,
                  ignoredReason: null,
                  storedAt: e.at,
                  simulated: false,
                  forwardedBy: null,
                },
                tasks: [],
                quote: null,
                rateRequest: null,
                approvals: [],
                now: new Date().toISOString(),
              }),
              ...prev,
            ],
      );
      setFresh(e.messageId);
      setNow(Date.now());
    }
    if (e.type !== 'counter' && e.type !== 'catch') refetch();
  });

  return (
    <section className="lv-in-list" aria-label="Incoming emails and messages">
      {status === 'reconnecting' || error ? (
        <p className="meta lv-in-note" role="status">
          {error
            ? 'Could not refresh the list: it tries again with the next event.'
            : 'Reconnecting to the live stream…'}
        </p>
      ) : null}
      {cards.length === 0 ? (
        <div className="panel lv-in-empty">
          <Mail size={18} aria-hidden="true" />
          <span>Nothing has arrived today yet. A new email shows here the moment it is stored.</span>
        </div>
      ) : (
        cards.map((c) => (
          <article
            key={c.id}
            className={cx('lv-in', `is-${c.result.tone}`, fresh === c.id && 'just-changed')}
          >
            <header className="lv-in-top">
              <span className="lv-ico" aria-hidden="true">
                {c.channel === 'whatsapp' ? <MessageCircle size={15} /> : <Mail size={15} />}
              </span>
              <div className="lv-lane-name">
                <span dir="auto">{c.from}</span>
                <span className="meta" dir="auto">
                  {c.subject}
                </span>
              </div>
              <div className="lv-lane-state">
                <span className="meta">{ago(c.storedAt, now)}</span>
                <span className="mono meta">{clock(c.storedAt, tz)}</span>
              </div>
            </header>
            {c.attachments.length > 0 || c.forwardedBy || c.simulated ? (
              <div className="lv-in-tags">
                {c.simulated ? <Badge tone="info">Simulated reply</Badge> : null}
                {c.forwardedBy ? <span className="meta">Forwarded by {c.forwardedBy}</span> : null}
                {c.attachments.map((a, i) => (
                  <span key={`${a}-${i}`} className="lv-in-file meta">
                    <Paperclip size={12} aria-hidden="true" />
                    <span dir="auto">{a}</span>
                  </span>
                ))}
              </div>
            ) : null}
            <ol className="lv-in-steps">
              {c.steps.map((s) => (
                <li
                  key={s.key}
                  className={cx(
                    'lv-step',
                    s.state === 'done'
                      ? 'done'
                      : s.state === 'working'
                        ? 'active'
                        : s.state === 'failed'
                          ? 'need'
                          : '',
                  )}
                >
                  <span className="lv-mk" aria-hidden="true">
                    {s.state === 'done' ? (
                      <Check size={13} strokeWidth={2.2} />
                    ) : s.state === 'working' ? (
                      <span className="lv-spin" />
                    ) : s.state === 'failed' ? (
                      <AlertTriangle size={13} />
                    ) : (
                      <Clock size={13} />
                    )}
                  </span>
                  <span>{s.label}</span>
                </li>
              ))}
            </ol>
            <div className="lv-in-res">
              <div className="lv-lane-name">
                <span>{c.result.label}</span>
                {c.result.detail ? (
                  <span className="meta" dir="auto">
                    {c.result.detail}
                  </span>
                ) : null}
              </div>
              {c.result.href ? (
                <a href={c.result.href} className="lnk">
                  Open →
                </a>
              ) : null}
            </div>
          </article>
        ))
      )}
    </section>
  );
}

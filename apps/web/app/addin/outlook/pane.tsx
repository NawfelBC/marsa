'use client';

import type { Theme } from '@marsa/core/enums';
import {
  applyTheme,
  Badge,
  Button,
  CheckLine,
  CheckList,
  Dialog,
  EmptyState,
  ErrorState,
  Label,
  LoadingRows,
  LogoTile,
  Select,
  Textarea,
  ThemeToggle,
} from '@marsa/ui';
import { ExternalLink, Inbox, Mail, Package, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { AddinPanel } from '../../api/addin/_lib/panel';
import { keepHyphenatedWords } from '../../../lib/text';

// The Outlook task pane (02 §2.15, OutlookPanel mockup). The token lives in memory only (D24): on a 401
// the Office dialog signs in again. Actions use the same decision engine as the web app; nothing is sent
// from here, the executor does.

type Panel = AddinPanel | { state: 'unknown' };
type Phase =
  | { kind: 'waiting' }
  | { kind: 'no-office' }
  | { kind: 'signed-out'; error?: string }
  | { kind: 'loading' }
  | { kind: 'ready'; panel: Panel }
  | { kind: 'error'; message: string };

// Outlook on the web runs the pane in a third-party frame, where the theme cookie is not kept: the choice
// is a local flag there instead (02 §2.15 allows a non-sensitive flag in localStorage).
const THEME_FLAG = 'marsa-addin-theme';

function rememberTheme(theme: Theme) {
  try {
    window.localStorage.setItem(THEME_FLAG, theme);
  } catch {
    // Storage blocked: the switch still applies to this pane.
  }
}

function savedTheme(): Theme | null {
  try {
    const value = window.localStorage.getItem(THEME_FLAG);
    return value === 'light' || value === 'dark' ? value : null;
  } catch {
    return null;
  }
}

const external = { target: '_blank', rel: 'noopener noreferrer' } as const;

/** Outlook's reply form takes HTML: the plain draft is escaped and keeps its line breaks. */
export function draftHtml(text: string): string {
  const escaped = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
  return escaped
    .split(/\n{2,}/)
    .map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`)
    .join('');
}

function officeReady(): Promise<OfficeNamespace | null> {
  return new Promise((resolve) => {
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      if (window.Office?.onReady) {
        clearInterval(timer);
        void window.Office.onReady().then(() => resolve(window.Office ?? null));
      } else if (tries > 40) {
        clearInterval(timer);
        resolve(null);
      }
    }, 100);
  });
}

export function Pane({ theme }: { theme: Theme }) {
  const [phase, setPhase] = useState<Phase>({ kind: 'waiting' });
  const [note, setNote] = useState<{ tone: 'ok' | 'warn' | 'crit'; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmChecks, setConfirmChecks] = useState<{
    action: 'approve' | 'insert';
    message: string;
  } | null>(null);
  const [escalating, setEscalating] = useState(false);
  const [confirmingSend, setConfirmingSend] = useState(false);
  const token = useRef<string | null>(null);
  const office = useRef<OfficeNamespace | null>(null);
  const messageId = useRef<string>('');

  const signIn = useCallback(
    () =>
      new Promise<string | null>((resolve) => {
        const ui = office.current?.context.ui;
        if (!ui) return resolve(null);
        ui.displayDialogAsync(
          `${window.location.origin}/addin/outlook/sign-in`,
          { height: 60, width: 30 },
          (result) => {
            if (result.status !== 'succeeded') return resolve(null);
            const dialog = result.value;
            dialog.addEventHandler(office.current!.EventType.DialogMessageReceived, (arg) => {
              dialog.close();
              resolve(arg.message ?? null);
            });
            dialog.addEventHandler(office.current!.EventType.DialogEventReceived, () => resolve(null));
          },
        );
      }),
    [],
  );

  /** A call with the token; a 401 signs in again once. */
  const call = useCallback(
    async (path: string, init: RequestInit = {}): Promise<Response | null> => {
      const attempt = () =>
        fetch(path, {
          ...init,
          headers: {
            ...(init.headers ?? {}),
            authorization: `Bearer ${token.current ?? ''}`,
            'content-type': 'application/json',
          },
        });
      let res = token.current ? await attempt() : null;
      if (!res || res.status === 401) {
        token.current = await signIn();
        if (!token.current) {
          setPhase({ kind: 'signed-out' });
          return null;
        }
        res = await attempt();
      }
      return res;
    },
    [signIn],
  );

  const load = useCallback(async () => {
    setPhase({ kind: 'loading' });
    const res = await call(`/api/addin/message?id=${encodeURIComponent(messageId.current)}`);
    if (!res) return;
    if (!res.ok) return setPhase({ kind: 'error', message: 'Marsa could not load this email. Try again.' });
    setPhase({ kind: 'ready', panel: (await res.json()) as Panel });
  }, [call]);

  useEffect(() => {
    const saved = savedTheme();
    if (saved) applyTheme(saved);
  }, []);

  useEffect(() => {
    void (async () => {
      const o = await officeReady();
      if (!o?.context.mailbox?.item) return setPhase({ kind: 'no-office' });
      office.current = o;
      messageId.current = o.context.mailbox.item.internetMessageId ?? '';
      await load();
    })();
  }, [load]);

  const act = async (
    action: 'approve' | 'insert',
    approvalId: string,
    draft: string | null,
    checksConfirmed = false,
  ) => {
    setBusy(action);
    setNote(null);
    try {
      const res = await call(`/api/addin/${action}`, {
        method: 'POST',
        body: JSON.stringify({ approvalId, checksConfirmed }),
      });
      if (!res) return;
      const data = (await res.json()) as { status?: string; error?: string; confirmChecks?: string };
      if (data.confirmChecks) return setConfirmChecks({ action, message: data.confirmChecks });
      if (!res.ok) return setNote({ tone: 'crit', text: data.error ?? 'That did not work. Try again.' });
      setConfirmChecks(null);
      if (action === 'insert') {
        if (draft) office.current?.context.mailbox?.item?.displayReplyForm({ htmlBody: draftHtml(draft) });
        setNote({ tone: 'ok', text: 'In your reply. Send it from Outlook.' });
      } else {
        setNote({
          tone: 'ok',
          text:
            data.status === 'copied'
              ? 'Drafts-only mode: copied, nothing was sent.'
              : 'Approved. Marsa is sending it.',
        });
      }
      await load();
    } finally {
      setBusy(null);
    }
  };

  const escalate = async (approvalId: string, form: FormData) => {
    setBusy('escalate');
    setNote(null);
    try {
      const res = await call('/api/addin/escalate', {
        method: 'POST',
        body: JSON.stringify({ approvalId, userId: form.get('userId'), note: form.get('note') ?? '' }),
      });
      if (!res) return;
      const data = (await res.json()) as { to?: string; error?: string };
      if (!res.ok) return setNote({ tone: 'crit', text: data.error ?? 'That did not work. Try again.' });
      setEscalating(false);
      setNote({ tone: 'ok', text: `Passed to ${data.to}.` });
    } finally {
      setBusy(null);
    }
  };

  const processNow = async () => {
    setBusy('process');
    try {
      const res = await call('/api/addin/process', { method: 'POST', body: '{}' });
      if (res?.ok)
        setNote({ tone: 'ok', text: 'Marsa is reading your mailbox now. Check again in a minute.' });
    } finally {
      setBusy(null);
    }
  };

  const panel = phase.kind === 'ready' && phase.panel.state === 'known' ? phase.panel : null;
  const quote = panel?.quote ?? null;
  const pending = quote?.approval?.status === 'pending' ? quote.approval : null;

  const openHref = pending
    ? `/app/approvals/${pending.id}`
    : quote
      ? `/app/quotes/${quote.quoteId}`
      : panel?.shipment
        ? `/app/shipments/${panel.shipment.ref}`
        : '/app';
  const passed = quote?.checks.filter((c) => c.result === 'pass').length ?? 0;
  const toLook = (quote?.checks.length ?? 0) - passed;

  let body: ReactNode;
  if (phase.kind === 'waiting' || phase.kind === 'loading') {
    body = <LoadingRows rows={4} label="Loading this email" />;
  } else if (phase.kind === 'no-office') {
    body = (
      <EmptyState icon={<Mail size={18} aria-hidden />} title="Open this from Outlook">
        This panel works inside Outlook, next to an email.
      </EmptyState>
    );
  } else if (phase.kind === 'signed-out') {
    body = (
      <EmptyState
        icon={<Mail size={18} aria-hidden />}
        title="Sign in to Marsa"
        action={
          <Button variant="primary" onClick={() => void load()}>
            Sign in
          </Button>
        }
      >
        Marsa needs you to sign in to show this email.
      </EmptyState>
    );
  } else if (phase.kind === 'error') {
    body = (
      <ErrorState
        icon={<TriangleAlert size={18} aria-hidden />}
        title="This email didn't load"
        action={<Button onClick={() => void load()}>Retry</Button>}
      >
        {phase.message}
      </ErrorState>
    );
  } else if (phase.panel.state === 'unknown') {
    body = (
      <EmptyState
        icon={<Inbox size={18} aria-hidden />}
        title="Marsa hasn’t processed this email yet"
        action={
          <Button onClick={() => void processNow()} loading={busy === 'process'}>
            Process now
          </Button>
        }
      >
        New emails reach Marsa within a few minutes.
      </EmptyState>
    );
  } else {
    const p = panel!;
    body = (
      <>
        {p.message.from || p.message.snippet ? (
          <div className="olk-mail">
            <span className="meta">
              {['This email', p.message.from, p.message.when].filter(Boolean).join(' · ')}
            </span>
            {p.message.snippet ? <span className="olk-snip">{p.message.snippet}</span> : null}
          </div>
        ) : null}
        <div className="olk-tags">
          <Badge tone={p.message.nothingForCrew ? 'muted' : 'accent'}>{p.message.label}</Badge>
          {p.shipment ? (
            <a href={`/app/shipments/${p.shipment.ref}`} className="badge b-muted" {...external}>
              <Package size={12} strokeWidth={2} aria-hidden />
              {p.shipment.ref}
            </a>
          ) : null}
          {quote ? <span className="meta num olk-number">{quote.number}</span> : null}
        </div>
        {p.message.nothingForCrew ? (
          <EmptyState title="Nothing for your crew here">This email is not about freight.</EmptyState>
        ) : null}
        {quote ? (
          <>
            <div className="olk-head">
              <span className="meta">{quote.crewLine}</span>
              <h1>{quote.title}</h1>
              {quote.customerLine ? <span className="olk-sub">{quote.customerLine}</span> : null}
            </div>
            {quote.fields.length ? (
              <dl className="olk-facts">
                {quote.fields.map((f) => (
                  <div key={f.label}>
                    <dt>{f.label}</dt>
                    <dd className="num">{f.value}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
            {quote.options.length ? (
              <section className="olk-sec" aria-labelledby="olk-options">
                <h2 id="olk-options">Options</h2>
                <ul className="olk-opts">
                  {quote.options.map((o) => (
                    <li key={o.id}>
                      <span className="olk-opt-main">
                        <strong>{o.label}</strong>
                        <span className="meta num">
                          {o.recommended ? 'Recommended · ' : ''}
                          {o.margin}
                        </span>
                      </span>
                      <span className={o.recommended ? 'num olk-total is-rec' : 'num olk-total'}>
                        {o.total}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            {quote.checks.length ? (
              <section className="olk-sec" aria-labelledby="olk-checks">
                <div className="olk-sec-head">
                  <h2 id="olk-checks">Checks</h2>
                  <Badge tone={toLook ? 'warn' : 'ok'}>
                    {toLook ? `${toLook} to look at` : `${passed} passed`}
                  </Badge>
                </div>
                <CheckList label="Checks">
                  {quote.checks.map((c) => (
                    <CheckLine
                      key={c.message}
                      status={c.result}
                      icon={c.result === 'pass' ? undefined : <TriangleAlert size={15} aria-hidden />}
                    >
                      {c.message}
                    </CheckLine>
                  ))}
                </CheckList>
              </section>
            ) : null}
            {quote.draft ? (
              <section className="olk-sec" aria-labelledby="olk-draft">
                <div className="olk-sec-head">
                  <h2 id="olk-draft">Draft reply</h2>
                  {pending ? (
                    <a href={`/app/approvals/${pending.id}`} className="lnk" {...external}>
                      Edit in Marsa
                    </a>
                  ) : null}
                </div>
                <div className="olk-draft" dir="auto">
                  {quote.draft.split(/\n{2,}/).map((para, i) => (
                    <p key={i}>{keepHyphenatedWords(para)}</p>
                  ))}
                </div>
              </section>
            ) : null}
            {quote.approval && !pending ? (
              <p className="olk-note">This quote was already decided ({quote.approval.status}).</p>
            ) : null}
          </>
        ) : null}
        {!quote && p.shipment ? (
          <div className="olk-ship">
            <strong className="num">{p.shipment.ref}</strong>
            <span className="meta">{[p.shipment.title, p.shipment.stage].filter(Boolean).join(' · ')}</span>
          </div>
        ) : null}
        {!quote && p.documents.length ? (
          <section className="olk-sec" aria-labelledby="olk-files">
            <h2 id="olk-files">Attachments</h2>
            <ul className="olk-opts">
              {p.documents.map((d) => (
                <li key={d.filename}>
                  <span className="olk-opt-main">
                    <strong>{d.filename}</strong>
                    <span className="meta">
                      {d.types.length ? d.types.join(', ') : 'Not a shipping document'}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {!quote && p.checks.length ? (
          <section className="olk-sec" aria-labelledby="olk-checks">
            <h2 id="olk-checks">Checks</h2>
            <CheckList label="Checks">
              {p.checks.map((c) => (
                <CheckLine key={c.message} status={c.result} icon={<TriangleAlert size={15} aria-hidden />}>
                  {c.message}
                </CheckLine>
              ))}
            </CheckList>
          </section>
        ) : null}
        {!quote && !p.message.nothingForCrew && !p.shipment && p.documents.length === 0 ? (
          <p className="olk-note">Marsa read this email; there is nothing to decide here.</p>
        ) : null}
      </>
    );
  }

  return (
    <div className="app olk">
      <header className="olk-top">
        <span className="olk-brand">
          <LogoTile size={20} />
          Marsa
        </span>
        <span className="olk-tools">
          <ThemeToggle initial={theme} onChange={rememberTheme} />
          <a
            href={openHref}
            className="icon-btn"
            aria-label="Open in Marsa"
            title="Open in Marsa"
            {...external}
          >
            <ExternalLink size={15} strokeWidth={1.8} aria-hidden />
          </a>
        </span>
      </header>
      <main className="olk-body">
        {quote && phase.kind === 'ready' ? null : <h1 className="sr-only">Marsa for this email</h1>}
        {body}
        {note ? (
          <p role="status" className={`olk-note ${note.tone}`}>
            {note.text}
          </p>
        ) : null}
        {confirmChecks ? (
          <div className="olk-box" role="alert">
            <span>{confirmChecks.message}</span>
            <Button
              variant="primary"
              onClick={() =>
                pending && void act(confirmChecks.action, pending.id, quote?.draft ?? null, true)
              }
            >
              {confirmChecks.action === 'approve' ? 'Approve anyway' : 'Insert anyway'}
            </Button>
          </div>
        ) : null}
        {escalating && pending ? (
          <form
            className="olk-box"
            onSubmit={(e) => {
              e.preventDefault();
              void escalate(pending.id, new FormData(e.currentTarget));
            }}
          >
            <Label label="Who decides">
              <Select
                name="userId"
                required
                options={panel!.managers.map((m) => ({ value: m.id, label: m.name }))}
                placeholder="Choose a manager"
              />
            </Label>
            <Label label="Note">
              <Textarea name="note" rows={2} maxLength={500} />
            </Label>
            <div className="olk-box-actions">
              <Button type="button" variant="ghost" onClick={() => setEscalating(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={busy === 'escalate'}>
                Pass it on
              </Button>
            </div>
          </form>
        ) : null}
      </main>
      {pending && quote ? (
        <footer className="olk-bar">
          <Button
            variant="primary"
            block
            loading={busy === 'approve'}
            onClick={() => setConfirmingSend(true)}
          >
            Approve &amp; send
          </Button>
          <Dialog
            open={confirmingSend}
            onClose={() => setConfirmingSend(false)}
            title="Approve & send?"
            description="The quote goes out as drafted as soon as you confirm."
            actions={
              <>
                <Button variant="ghost" onClick={() => setConfirmingSend(false)}>
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  onClick={() => {
                    setConfirmingSend(false);
                    void act('approve', pending.id, quote.draft);
                  }}
                >
                  Approve &amp; send
                </Button>
              </>
            }
          />
          <div className="olk-bar-row">
            <Button loading={busy === 'insert'} onClick={() => void act('insert', pending.id, quote.draft)}>
              Insert into reply
            </Button>
            <Button
              variant="ghost"
              onClick={() => setEscalating(true)}
              disabledReason={panel!.managers.length === 0 ? 'No other manager to pass it to' : undefined}
            >
              Escalate
            </Button>
          </div>
        </footer>
      ) : null}
    </div>
  );
}

'use client';

import { Brand, Button, CheckLine, Chip, Dialog, EmptyState, Label, Select, Textarea } from '@marsa/ui/legacy';
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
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

const section: CSSProperties = {
  fontSize: 12,
  fontWeight: 700,
  color: 'var(--faint)',
  textTransform: 'uppercase',
  letterSpacing: '.05em',
  paddingTop: 4,
};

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

export function Pane() {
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

  let body: ReactNode;
  if (phase.kind === 'waiting' || phase.kind === 'loading') {
    body = (
      <p className="m-desc" role="status">
        Loading…
      </p>
    );
  } else if (phase.kind === 'no-office') {
    body = (
      <EmptyState title="Open this from Outlook">
        This panel works inside Outlook, next to an email.
      </EmptyState>
    );
  } else if (phase.kind === 'signed-out') {
    body = (
      <EmptyState title="Sign in to Marsa" action={<Button onClick={() => void load()}>Sign in</Button>}>
        Marsa needs you to sign in to show this email.
      </EmptyState>
    );
  } else if (phase.kind === 'error') {
    body = (
      <EmptyState
        title="Something went wrong"
        action={<Button onClick={() => void load()}>Try again</Button>}
      >
        {phase.message}
      </EmptyState>
    );
  } else if (phase.panel.state === 'unknown') {
    body = (
      <EmptyState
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
  } else if (panel!.message.nothingForCrew) {
    body = <EmptyState title="Nothing for your crew here">This email is not about freight.</EmptyState>;
  } else {
    body = (
      <>
        {quote ? (
          <>
            <div
              className="m-card m-glow"
              style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 4, borderRadius: 16 }}
            >
              <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-2)' }}>{quote.crewLine}</span>
              <span style={{ fontSize: 17, fontWeight: 700 }}>{quote.title}</span>
              <span style={{ fontSize: 12.5, color: 'var(--text-2)' }}>{quote.customerLine}</span>
            </div>
            {quote.fields.length ? (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
                {quote.fields.map((f) => (
                  <div key={f.label} className="m-field" style={{ padding: '10px 12px' }}>
                    <span className="m-field-label">{f.label}</span>
                    <span
                      className="m-field-value"
                      style={{ fontSize: 13.5, color: f.accent ? 'var(--accent-text)' : undefined }}
                    >
                      {f.value}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
            {quote.options.length ? (
              <>
                <h2 style={section}>Options</h2>
                {quote.options.map((o) => (
                  <div
                    key={o.id}
                    className={o.recommended ? 'm-row is-on' : 'm-row'}
                    style={{ padding: '12px 14px' }}
                  >
                    <div className="m-row-main">
                      <span className="m-title" style={{ fontSize: 14 }}>
                        {o.label}
                      </span>
                      <span className="m-desc">{o.margin}</span>
                    </div>
                    <span
                      className="m-num"
                      style={{
                        fontSize: 15,
                        fontWeight: 800,
                        color: o.recommended ? 'var(--accent-text)' : undefined,
                      }}
                    >
                      {o.total}
                    </span>
                  </div>
                ))}
              </>
            ) : null}
            {quote.checks.length ? (
              <div className="m-stack" style={{ gap: 8 }}>
                {quote.checks.map((c) => (
                  <CheckLine key={c.message} status={c.result}>
                    {c.message}
                  </CheckLine>
                ))}
              </div>
            ) : null}
            {quote.draft ? (
              <>
                <h2 style={section}>Draft reply</h2>
                <div
                  className="m-inset"
                  dir="auto"
                  style={{
                    padding: '12px 14px',
                    fontSize: 13,
                    lineHeight: 1.6,
                    color: 'var(--text-2)',
                    whiteSpace: 'pre-line',
                  }}
                >
                  {keepHyphenatedWords(quote.draft)}
                </div>
              </>
            ) : null}
            {quote.approval && !pending ? (
              <Chip tone="muted">This quote was already decided ({quote.approval.status}).</Chip>
            ) : null}
          </>
        ) : null}
        {panel!.shipment ? (
          <div className="m-row">
            <div className="m-row-main">
              <span className="m-title" style={{ fontSize: 14 }}>
                {panel!.shipment.ref}
              </span>
              <span className="m-desc">
                {[panel!.shipment.title, panel!.shipment.stage].filter(Boolean).join(' · ')}
              </span>
            </div>
          </div>
        ) : null}
        {!quote && panel!.documents.length ? (
          <>
            <h2 style={section}>Attachments</h2>
            {panel!.documents.map((d) => (
              <div key={d.filename} className="m-row">
                <div className="m-row-main">
                  <span className="m-title" style={{ fontSize: 13.5 }}>
                    {d.filename}
                  </span>
                  <span className="m-desc">
                    {d.types.length ? d.types.join(', ') : 'Not a shipping document'}
                  </span>
                </div>
              </div>
            ))}
          </>
        ) : null}
        {!quote && panel!.checks.length ? (
          <div className="m-stack" style={{ gap: 8 }}>
            {panel!.checks.map((c) => (
              <CheckLine key={c.message} status={c.result}>
                {c.message}
              </CheckLine>
            ))}
          </div>
        ) : null}
        {!quote && !panel!.shipment && panel!.documents.length === 0 ? (
          <EmptyState>Marsa read this email; there is nothing to decide here.</EmptyState>
        ) : null}
      </>
    );
  }

  return (
    <div
      className="m-page"
      style={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        maxWidth: 480,
        margin: '0 auto',
      }}
    >
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '14px 16px',
          borderBottom: '1px solid var(--line)',
        }}
      >
        <Brand />
        {panel ? (
          <Chip tone={panel.message.nothingForCrew ? 'muted' : 'ok'} dot>
            {panel.message.label}
          </Chip>
        ) : null}
      </header>
      <main style={{ flex: 1, padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <h1 className="m-sr">Marsa for this email</h1>
        {body}
        {note ? (
          <Chip tone={note.tone} role="status" style={{ alignSelf: 'flex-start' }}>
            {note.text}
          </Chip>
        ) : null}
        {confirmChecks ? (
          <div
            className="m-inset"
            role="alert"
            style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}
          >
            <span style={{ fontSize: 13 }}>{confirmChecks.message}</span>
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
            className="m-inset m-stack"
            style={{ padding: 12, gap: 10 }}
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
            <div className="m-cluster" style={{ gap: 8, justifyContent: 'flex-end' }}>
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
        <footer
          style={{
            padding: '12px 16px 16px',
            borderTop: '1px solid var(--line)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <Button
            variant="primary"
            size="lg"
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
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
            <Button loading={busy === 'insert'} onClick={() => void act('insert', pending.id, quote.draft)}>
              Insert into reply
            </Button>
            <Button onClick={() => setEscalating(true)} disabled={panel!.managers.length === 0}>
              Escalate
            </Button>
          </div>
        </footer>
      ) : null}
    </div>
  );
}

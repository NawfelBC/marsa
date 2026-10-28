'use client';

import { Button, Chip, ConfirmButton, Send } from '@marsa/ui/legacy';
import { Mic } from 'lucide-react';
import { CopyButton } from '../../_components/copy-button';
import { useActionState, useEffect, useRef } from 'react';
import {
  createKioskLinkAction,
  revokeKioskLinksAction,
  sendBriefNowAction,
  type KioskState,
  type SimState,
} from './actions';

const initial: SimState = { error: null };

export type InboundAction = (prev: SimState, formData: FormData) => Promise<SimState>;

/**
 * The phone's message bar: what is typed arrives at the tenant's number as if from this contact. The
 * action is the operator's or the kiosk link's; `fields` carry what authorises it.
 */
export function Composer(props: {
  action: InboundAction;
  fields: Record<string, string>;
  placeholder: string;
  voice?: boolean;
}) {
  const [state, action, pending] = useActionState(props.action, initial);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.done) form.current?.reset();
  }, [state]);
  return (
    <form ref={form} action={action} className="wa-composer">
      {Object.entries(props.fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <label className="wa-input">
        <span className="m-sr">Message</span>
        <input
          type="text"
          name="text"
          placeholder={props.placeholder}
          autoComplete="off"
          required
          maxLength={1000}
        />
      </label>
      {props.voice ? (
        // A voice note (09 §1.7): the Customer Service Officer does not listen to it yet.
        <button
          type="submit"
          name="media"
          value="voice"
          formNoValidate
          className="wa-send wa-send--muted"
          aria-label="Send a voice note"
          disabled={pending}
        >
          <Mic size={18} strokeWidth={2.2} aria-hidden="true" />
        </button>
      ) : null}
      <button type="submit" className="wa-send" aria-label="Send" disabled={pending}>
        <Send size={18} strokeWidth={2.2} aria-hidden="true" />
      </button>
      {state.error ? (
        <span className="m-field-error wa-error" role="alert">
          {state.error}
        </span>
      ) : null}
    </form>
  );
}

/** "Send brief now" (09 §3.4): the normal brief pipeline, the once-a-day guard ignored (logged). */
export function SendBriefNow({ tenantId }: { tenantId: string }) {
  const [state, action, pending] = useActionState(sendBriefNowAction, initial);
  return (
    <form action={action} className="m-cluster" style={{ gap: 8 }}>
      <input type="hidden" name="tenantId" value={tenantId} />
      {state.error ? (
        <span className="m-field-error" role="alert">
          {state.error}
        </span>
      ) : state.done ? (
        <Chip tone="ok" role="status">
          {state.done}
        </Chip>
      ) : null}
      <Button type="submit" variant="primary" loading={pending}>
        Send brief now
      </Button>
    </form>
  );
}

/** The kiosk link (09 §3.8): the simulator full screen on the phone handed to the owner, for a demo day. */
export function KioskLink({ tenantId }: { tenantId: string }) {
  const [state, action, pending] = useActionState<KioskState, FormData>(createKioskLinkAction, {
    error: null,
  });
  return (
    <form action={action} className="m-cluster" style={{ gap: 8 }}>
      <input type="hidden" name="tenantId" value={tenantId} />
      {state.error ? (
        <span className="m-field-error" role="alert">
          {state.error}
        </span>
      ) : state.link ? (
        <span className="m-cluster" style={{ gap: 8 }}>
          <a className="m-mono" href={state.link} target="_blank" rel="noreferrer" style={{ fontSize: 12 }}>
            Kiosk link (12 h)
          </a>
          <CopyButton text={state.link} label="Copy link" />
        </span>
      ) : null}
      <Button type="submit" variant="secondary" loading={pending}>
        Kiosk link
      </Button>
    </form>
  );
}

/** Ends every kiosk link made so far (the phone went home with someone). */
export function RevokeKioskLinks({ tenantId }: { tenantId: string }) {
  const [state, action, pending] = useActionState<KioskState, FormData>(revokeKioskLinksAction, {
    error: null,
  });
  return (
    <form action={action} className="m-cluster" style={{ gap: 8 }}>
      <input type="hidden" name="tenantId" value={tenantId} />
      {state.error ? (
        <span className="m-field-error" role="alert">
          {state.error}
        </span>
      ) : state.revoked ? (
        <span className="m-meta" role="status">
          Kiosk links revoked.
        </span>
      ) : null}
      <ConfirmButton
        variant="ghost"
        loading={pending}
        title="Revoke every kiosk link?"
        description="Phones opened on a kiosk link lose access now. Make a new link for the next demo."
        confirmLabel="Revoke"
      >
        Revoke kiosk links
      </ConfirmButton>
    </form>
  );
}

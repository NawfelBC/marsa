'use client';

import { Button, Chip, Send } from '@marsa/ui';
import { Mic } from 'lucide-react';
import { useActionState, useEffect, useRef } from 'react';
import { sendBriefNowAction, simulateInboundAction, type SimState } from './actions';

const initial: SimState = { error: null };

/** The phone's message bar: what is typed arrives at the tenant's number as if from this contact. */
export function Composer(props: { tenantId: string; number: string; placeholder: string; voice?: boolean }) {
  const [state, action, pending] = useActionState(simulateInboundAction, initial);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.done) form.current?.reset();
  }, [state]);
  return (
    <form ref={form} action={action} className="wa-composer">
      <input type="hidden" name="tenantId" value={props.tenantId} />
      <input type="hidden" name="number" value={props.number} />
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

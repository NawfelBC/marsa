'use client';

import { Button, StatusDot, cx } from '@marsa/ui';
import { MessageCircle } from 'lucide-react';
import { useActionState } from 'react';
import { sendReportAction, writeReportAction, type ReportActionState } from './actions';

const initial: ReportActionState = { error: null };

function Hidden({ kind, start, slug }: { kind: string; start: string; slug: string }) {
  return (
    <>
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="start" value={start} />
      <input type="hidden" name="slug" value={slug} />
    </>
  );
}

function Result({ state }: { state: ReportActionState }) {
  if (state.error) {
    return (
      <span className="rp-err" role="alert">
        {state.error}
      </span>
    );
  }
  return state.done ? (
    <span role="status">
      <StatusDot tone="ok">{state.done}</StatusDot>
    </span>
  ) : null;
}

/** "Send to owner": an internal send on the brief's channel, WhatsApp or email (internalNotify, D4). */
export function SendReportButton(props: {
  kind: string;
  start: string;
  slug: string;
  actingAs: string | null;
  /** The phone: full width at the end of the report. */
  block?: boolean;
}) {
  const [state, action, pending] = useActionState(sendReportAction, initial);
  return (
    <form action={action} className={cx('cluster', 'rp-send', props.block && 'block')}>
      <Hidden kind={props.kind} start={props.start} slug={props.slug} />
      {props.actingAs ? (
        <label className="check">
          <input type="checkbox" name="operatorConfirmed" value="true" required />
          As {props.actingAs}
        </label>
      ) : null}
      <Result state={state} />
      <Button type="submit" variant="secondary" loading={pending} block={props.block}>
        <MessageCircle size={14} strokeWidth={1.8} aria-hidden="true" />
        Send to owner
      </Button>
    </form>
  );
}

/** "Write it now": the Chief of Staff composes the period's report at once. */
export function WriteReportButton(props: { kind: string; start: string; slug: string; label: string }) {
  const [state, action, pending] = useActionState(writeReportAction, initial);
  return (
    <form action={action} className="cluster rp-send">
      <Hidden kind={props.kind} start={props.start} slug={props.slug} />
      <Result state={state} />
      <Button type="submit" variant="secondary" loading={pending}>
        {props.label}
      </Button>
    </form>
  );
}

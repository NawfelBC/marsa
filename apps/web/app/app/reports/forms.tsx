'use client';

import { Button, Chip } from '@marsa/ui/legacy';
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
      <span className="m-field-error" role="alert">
        {state.error}
      </span>
    );
  }
  return state.done ? (
    <Chip tone="ok" role="status">
      {state.done}
    </Chip>
  ) : null;
}

/** "Send to owner on WhatsApp": an internal send to the owner (internalNotify, D4). */
export function SendReportButton(props: {
  kind: string;
  start: string;
  slug: string;
  actingAs: string | null;
  block?: boolean;
}) {
  const [state, action, pending] = useActionState(sendReportAction, initial);
  return (
    <form action={action} className="m-cluster" style={{ gap: 8, ...(props.block ? { width: '100%' } : {}) }}>
      <Hidden kind={props.kind} start={props.start} slug={props.slug} />
      {props.actingAs ? (
        <label className="m-cluster" style={{ gap: 6, fontSize: 12.5 }}>
          <input type="checkbox" name="operatorConfirmed" value="true" required />
          As {props.actingAs}
        </label>
      ) : null}
      <Result state={state} />
      <Button type="submit" variant="primary" size="lg" loading={pending} block={props.block}>
        Send to owner on WhatsApp
      </Button>
    </form>
  );
}

/** "Write it now": the Chief of Staff composes the period's report at once. */
export function WriteReportButton(props: { kind: string; start: string; slug: string; label: string }) {
  const [state, action, pending] = useActionState(writeReportAction, initial);
  return (
    <form action={action} className="m-cluster" style={{ gap: 8 }}>
      <Hidden kind={props.kind} start={props.start} slug={props.slug} />
      <Result state={state} />
      <Button type="submit" variant="secondary" loading={pending}>
        {props.label}
      </Button>
    </form>
  );
}

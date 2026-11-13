'use client';

import { Button, Label, Textarea } from '@marsa/ui';
import { useActionState, useState } from 'react';
import type { DemoState } from './actions';
import { closeDemoInboxAction, openDemoInboxAction, saveExtraSendersAction } from './inbox-actions';

// "Live demo inbox" on /ops/demo (B280): open the demo address to guests for two hours, close it, and the
// extra senders that are always allowed. Figures come from the page; the actions answer under each row.

const initial: DemoState = { error: null };

function Answer({ state, pending, busy }: { state: DemoState; pending: boolean; busy?: string }) {
  if (state.error)
    return (
      <span className="err" role="alert">
        {state.error}
      </span>
    );
  if (state.done)
    return (
      <span className="ok-note" role="status">
        {state.done}
      </span>
    );
  return pending && busy ? (
    <span className="ok-note" role="status">
      {busy}
    </span>
  ) : null;
}

export function DemoInboxControls({
  tenantId,
  alias,
  open,
  description,
}: {
  tenantId: string;
  alias: string;
  open: boolean;
  description: string;
}) {
  const [openState, openAction, opening] = useActionState(openDemoInboxAction, initial);
  const [closeState, closeAction, closing] = useActionState(closeDemoInboxAction, initial);
  // The answer of the last action clicked (open → close → open shows the last open's answer).
  const [last, setLast] = useState<'open' | 'close' | null>(null);
  const state = last === 'close' ? closeState : last === 'open' ? openState : initial;
  return (
    <div className="ctl">
      <div>
        <b>{open ? `${alias} is open to guests` : 'Open the demo inbox'}</b>
        <span className="d">{description}</span>
        <Answer
          state={state}
          pending={opening || closing}
          busy={opening ? 'Opening the inbox…' : closing ? 'Closing the inbox…' : undefined}
        />
      </div>
      <div className="ops-btns">
        <form action={openAction} onSubmit={() => setLast('open')}>
          <input type="hidden" name="tenantId" value={tenantId} />
          <Button type="submit" variant={open ? 'secondary' : 'primary'} size="sm" loading={opening}>
            {open ? 'Two more hours' : 'Open the demo inbox'}
          </Button>
        </form>
        {open ? (
          <form action={closeAction} onSubmit={() => setLast('close')}>
            <input type="hidden" name="tenantId" value={tenantId} />
            <Button type="submit" variant="ghost" size="sm" loading={closing}>
              Close now
            </Button>
          </form>
        ) : null}
      </div>
    </div>
  );
}

export function ExtraSendersForm({ tenantId, value }: { tenantId: string; value: string }) {
  const [state, action, pending] = useActionState(saveExtraSendersAction, initial);
  return (
    <form action={action} className="stack" style={{ gap: 8 }}>
      <input type="hidden" name="tenantId" value={tenantId} />
      <Label
        label="Always allowed (kept through Reset demo)"
        help="Addresses or company domains, separated by commas or lines. A free-mail domain such as gmail.com is refused: add those people by address."
      >
        <Textarea name="senders" rows={3} defaultValue={value} placeholder="ali@gulfline.ae, @kanoo.ae" />
      </Label>
      <div className="ops-btns">
        <Button type="submit" variant="secondary" size="sm" loading={pending}>
          Save senders
        </Button>
        <Answer state={state} pending={pending} />
      </div>
    </form>
  );
}

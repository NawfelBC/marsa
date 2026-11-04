'use client';

import { Button, Input, Label, Select, StatusDot, Textarea } from '@marsa/ui';
import { useActionState, useState } from 'react';
import { tryOwnRfqAction, type ScenarioState } from './scenario-actions';

const initial: ScenarioState = { error: null };

/** The WhatsApp answer of scenario 11 to paste into the quote's "Add reply", with a copy button. */
export function WhatsAppToPaste({ supplier, text }: { supplier: string; text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="stack" style={{ gap: 8 }}>
      <span className="meta">
        Scenario 11: {supplier} answers on WhatsApp. Copy it, then on the quote use “Add a reply that came by
        WhatsApp”.
      </span>
      <pre className="next-letter" style={{ whiteSpace: 'pre-wrap', margin: 0 }}>
        {text}
      </pre>
      <div>
        <Button
          size="sm"
          variant="secondary"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text);
              setCopied(true);
            } catch {
              setCopied(false);
            }
          }}
        >
          {copied ? 'Copied' : 'Copy the message'}
        </Button>
      </div>
    </div>
  );
}

/** "Try your own RFQ": the prospect's request, pasted, comes in as an email from a demo customer. */
export function TryOwnRfq({
  tenantId,
  customers,
}: {
  tenantId: string;
  customers: Array<{ id: string; name: string }>;
}) {
  const [state, action, pending] = useActionState(tryOwnRfqAction, initial);
  return (
    <form action={action} className="stack" style={{ gap: 10 }}>
      <input type="hidden" name="tenantId" value={tenantId} />
      <Label label="Comes from">
        <Select name="customerId" options={customers.map((c) => ({ value: c.id, label: c.name }))} />
      </Label>
      <Label label="Subject" help="Optional">
        <Input name="subject" maxLength={200} placeholder="RFQ: 1 x 40HC Jebel Ali to Dammam" />
      </Label>
      <Label
        label="Their request"
        help="Paste it as they wrote it. Live AI reads it; supplier replies are simulated."
      >
        <Textarea name="text" rows={7} required />
      </Label>
      <div>
        <Button type="submit" variant="primary" loading={pending}>
          Send it to the quotes inbox
        </Button>
      </div>
      {state.done ? (
        <span role="status">
          <StatusDot tone="ok">{state.done}</StatusDot>
        </span>
      ) : null}
      {state.error ? (
        <span className="ap-err" role="alert">
          {state.error}
        </span>
      ) : null}
    </form>
  );
}

'use client';

import { Button, useToast } from '@marsa/ui';
import { useTransition } from 'react';
import { sendResultsToOwnerAction } from './actions';

/** "Send this to Mr. Khalid": the owner gets the figures on WhatsApp through internalNotify. */
export function SendToOwner({ kind, name }: { kind: string; name: string }) {
  const [pending, start] = useTransition();
  const { toast } = useToast();
  return (
    <Button
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await sendResultsToOwnerAction(kind);
          toast({ tone: r.ok ? 'ok' : 'crit', title: r.message });
        })
      }
    >
      {pending ? 'Sending…' : `Send this to ${name}`}
    </Button>
  );
}

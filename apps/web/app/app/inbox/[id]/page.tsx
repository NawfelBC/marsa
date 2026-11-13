import type { Metadata } from 'next';
import { LiveRefresh } from '../../_components/live-refresh';
import { notFound } from 'next/navigation';
import { rateMemoryRepo, liveRepo } from '@marsa/db';
import { z } from 'zod';
import { AppScreen } from '../../_shell/screen';
import { InboxDesktop, MessagePane, messageTitle } from '../_components/inbox';
import { inboxHref } from '../_lib/list-query';
import { loadMessage } from '../_lib/load';
import { inboxPage } from '../_lib/page-data';

export const metadata: Metadata = { title: 'Email' };

// One inbound email or WhatsApp message (02 §3.1): what it says, its files, what the crew did with it
// and where it is linked, with link, relink and "not about a shipment". On a desktop the inbox list
// stays beside it, in the view it was opened from.

export default async function MessagePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const search = await searchParams;
  const p = await inboxPage(`/app/inbox/${id}`, search);
  const message = await loadMessage(p.scope, id, p.now, p.timeZone);
  if (!message) notFound();
  // Opened from Rates › Rate memory: the observation's quoted spans are highlighted (M14).
  const observationId = z.uuid().safeParse(search.evidence);
  const observation = observationId.success
    ? await rateMemoryRepo.getObservation(p.scope, observationId.data, p.timeZone)
    : null;
  const evidence =
    observation && observation.sourceMessageId === id
      ? Object.values(observation.evidence.fields)
          .map((f) => f.quote)
          .filter((q): q is string => typeof q === 'string' && q.length >= 3)
      : [];
  const pane = (
    <MessagePane
      data={message}
      query={p.query}
      now={p.now}
      timeZone={p.timeZone}
      refPrefix={p.tenant.refPrefix}
      tenders={p.tenders}
      actingAs={p.actingAs}
      justLinked={search.linked === '1'}
      evidence={evidence}
    />
  );
  // B280: the list follows the live stream.
  const after = await liveRepo.lastEventId(p.scope);
  return (
    <>
      <LiveRefresh after={after} />
      <AppScreen
        active="inbox"
        mainClassName="flush fit"
        desktop={
          <InboxDesktop data={p.data} query={p.query} message={message} now={p.now} timeZone={p.timeZone}>
            {pane}
          </InboxDesktop>
        }
        mobile={{
          title: message.m.channel === 'whatsapp' ? 'WhatsApp' : 'Email',
          subtitle: messageTitle(message.m),
          back: { href: inboxHref(p.query), label: 'Inbox' },
          // The top bar's title is not a heading: the page still needs its h1.
          body: (
            <>
              <h1 className="sr-only">{messageTitle(message.m)}</h1>
              {pane}
            </>
          ),
        }}
      />
    </>
  );
}

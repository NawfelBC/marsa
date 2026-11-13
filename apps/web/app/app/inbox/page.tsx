import { liveRepo } from '@marsa/db';
import { formatNumber } from '@marsa/core/format';
import { IconButton, TOP_ICON_PROPS } from '@marsa/ui';
import { Search } from 'lucide-react';
import type { Metadata } from 'next';
import { LiveRefresh } from '../_components/live-refresh';
import { AppScreen } from '../_shell/screen';
import { InboxDesktop, MessagePane, PhoneInboxList } from './_components/inbox';
import { loadMessage } from './_lib/load';
import { inboxPage } from './_lib/page-data';

export const metadata: Metadata = { title: 'Inbox' };

// The inbox (02 §3.1, design/screens/Inbox, PhoneInbox): every email and WhatsApp message the
// Operations Coordinator read, what the crew did with each, and those it could not place, which a
// person links or sets aside (a manual link becomes a memory example). The desktop opens the newest
// message of the view beside the list; the phone opens a message on its own page.

export default async function InboxPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const p = await inboxPage('/app/inbox', await searchParams);
  const first = p.data.list.rows[0];
  const message = first ? await loadMessage(p.scope, first.id, p.now, p.timeZone) : null;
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
            {message ? (
              <MessagePane
                data={message}
                query={p.query}
                now={p.now}
                timeZone={p.timeZone}
                refPrefix={p.tenant.refPrefix}
                tenders={p.tenders}
                actingAs={p.actingAs}
                justLinked={false}
              />
            ) : (
              <div className="inb-read" />
            )}
          </InboxDesktop>
        }
        mobile={{
          title: 'Inbox',
          subtitle: `${formatNumber(p.data.counts.linkedToday)} linked today`,
          // The inbox opens from More on a phone: back to it, no tab bar (as Quotes and Customers).
          back: { href: '/app/more', label: 'More' },
          actions: (
            <IconButton touch href="/app/search" label="Search" icon={<Search {...TOP_ICON_PROPS} />} />
          ),
          body: <PhoneInboxList data={p.data} query={p.query} now={p.now} timeZone={p.timeZone} />,
        }}
      />
    </>
  );
}

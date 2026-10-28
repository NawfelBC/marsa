import { agoLabel } from '@marsa/core/metrics';
import { inboxRepo, mailSyncRepo } from '@marsa/db';
import {
  Card,
  CardHeader,
  Chip,
  EmptyState,
  MobileCard,
  ListRow,
  MobileList,
  MobileListItem,
  PageHead,
  Stack,
} from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { AppScreen } from '../_shell/screen';

export const metadata: Metadata = { title: 'Emails to sort' };

// Emails the Operations Coordinator could not place (02 §3.1, 06 §8.3): unsure classifications, emails
// about a shipment it could not find, and those still waiting for the AI. A person links or dismisses
// each; a manual link becomes a memory example. Not designed: built from the kit.

type Row = Awaited<ReturnType<typeof inboxRepo.needsReview>>[number];

function reason(m: Row): { tone: 'warn' | 'muted' | 'crit'; text: string } {
  if (m.status === 'new')
    return {
      tone: 'muted',
      text: m.processingError === mailSyncRepo.CREW_OFF_NOTE ? 'Coordinator switched off' : 'Waiting for AI',
    };
  if (m.status === 'failed') return { tone: 'crit', text: 'Could not be read' };
  if (m.classification === 'other' || !m.classification) return { tone: 'warn', text: 'Unsure what it is' };
  return { tone: 'warn', text: 'Which shipment?' };
}

export default async function InboxPage() {
  const { scope } = await requireAppUser('/app/inbox');
  const [rows, now] = await Promise.all([inboxRepo.needsReview(scope, 100), businessNow(scope)]);
  const from = (m: Row) => m.organizationName ?? m.fromName ?? m.fromAddress ?? 'Unknown sender';
  const empty = <EmptyState>Nothing to sort. The Operations Coordinator placed every email.</EmptyState>;
  return (
    <AppScreen
      active={null}
      desktop={
        <>
          <PageHead
            eyebrow="Operations Coordinator"
            title="Emails to sort"
            sub="Emails the crew could not place with confidence. Link each to its shipment, or mark it as not about one; your choice teaches the crew."
          />
          <Card as="section" aria-label="Emails to sort">
            <Stack gap={10}>
              <CardHeader title={`${rows.length} ${rows.length === 1 ? 'email' : 'emails'}`} />
              {rows.length === 0
                ? empty
                : rows.map((m) => {
                    const r = reason(m);
                    return (
                      <ListRow
                        key={m.id}
                        href={`/app/inbox/${m.id}`}
                        meta={`${from(m)} · ${m.receivedAt ? agoLabel(m.receivedAt, now) : ''}`}
                        title={m.subject?.trim() || '(no subject)'}
                        desc={m.summary ?? undefined}
                        actions={
                          <Chip tone={r.tone} dot>
                            {r.text}
                          </Chip>
                        }
                      />
                    );
                  })}
            </Stack>
          </Card>
        </>
      }
      mobile={{
        title: 'Emails to sort',
        subtitle: 'Operations Coordinator',
        back: { href: '/app', label: 'Back' },
        body:
          rows.length === 0 ? (
            <MobileCard>{empty}</MobileCard>
          ) : (
            <MobileList label="Emails to sort">
              {rows.map((m) => {
                const r = reason(m);
                return (
                  <MobileListItem
                    key={m.id}
                    href={`/app/inbox/${m.id}`}
                    meta={`${from(m)} · ${m.receivedAt ? agoLabel(m.receivedAt, now) : ''}`}
                    title={m.subject?.trim() || '(no subject)'}
                    desc={m.summary ?? undefined}
                    badge={<Chip tone={r.tone}>{r.text}</Chip>}
                  />
                );
              })}
            </MobileList>
          ),
      }}
    />
  );
}

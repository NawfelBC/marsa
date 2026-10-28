import { opsConsoleRepo } from '@marsa/db';
import { Button, Card, CardHeader, Chip, Label, PageHead, Select, Textarea } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { opsContext } from '../../_lib/context';
import { ERROR_STATUS_TONE as STATUS_TONE, opsTime, pretty, shortTrace } from '../../_lib/format';
import { setErrorGroupAction } from '../actions';

export const metadata: Metadata = { title: 'Error' };

// One error group (07 §4.5): its latest occurrences with stack and context, and triage.
export default async function ErrorGroupPage({ params }: { params: Promise<{ fingerprint: string }> }) {
  const { fingerprint } = await params;
  if (!/^[\w-]{1,128}$/.test(fingerprint)) notFound();
  const { op, now } = await opsContext();
  const [groups, events] = await Promise.all([
    opsConsoleRepo.listErrorGroups(op, { now, limit: 500 }),
    opsConsoleRepo.errorEventsOf(op, fingerprint, 20),
  ]);
  const group = groups.find((g) => g.fingerprint === fingerprint);
  if (!group || events.length === 0) notFound();
  return (
    <>
      <PageHead
        eyebrow="Error"
        title={<span style={{ overflowWrap: 'anywhere' }}>{group.message.slice(0, 200)}</span>}
        sub={`${group.total} occurrences · ${group.tenants} tenants · first ${opsTime(group.firstSeen)} · last ${opsTime(group.lastSeen)}`}
        actions={<Chip tone={STATUS_TONE[group.status]}>{group.status}</Chip>}
      />
      <Card as="section" aria-label="Triage" style={{ marginBottom: 16 }}>
        <CardHeader title="Triage" />
        <form action={setErrorGroupAction} className="m-stack" style={{ gap: 12, maxWidth: 560 }}>
          <input type="hidden" name="fingerprint" value={fingerprint} />
          <Label label="Status">
            <Select
              name="status"
              defaultValue={group.status}
              options={[
                { value: 'open', label: 'Open' },
                { value: 'resolved', label: 'Resolved' },
                { value: 'ignored', label: 'Ignored' },
              ]}
            />
          </Label>
          <Label label="Note">
            <Textarea name="note" rows={3} defaultValue={group.note ?? ''} maxLength={1000} />
          </Label>
          <span>
            <Button type="submit" variant="primary">
              Save
            </Button>
          </span>
        </form>
      </Card>
      <Card as="section" aria-label="Occurrences">
        <CardHeader title="Latest occurrences" />
        {events.map(({ event, tenantName }) => (
          <div key={event.id} style={{ padding: '10px 0', borderTop: '1px solid var(--line)' }}>
            <div className="m-cluster" style={{ gap: 8 }}>
              <span className="m-mono">{opsTime(event.createdAt)}</span>
              <span>{tenantName ?? 'System'}</span>
              <span className="m-mono">
                {event.service} · {event.kind}
              </span>
              {event.traceId ? (
                <a className="m-mono" href={`/ops/traces/${event.traceId}`}>
                  {shortTrace(event.traceId)}
                </a>
              ) : null}
            </div>
            <p style={{ margin: '6px 0', overflowWrap: 'anywhere' }}>{event.message}</p>
            {event.stack ? <pre className="m-code">{event.stack}</pre> : null}
            {Object.keys(event.context).length > 0 ? (
              <pre className="m-code" style={{ marginTop: 6 }}>
                {pretty(event.context)}
              </pre>
            ) : null}
          </div>
        ))}
      </Card>
    </>
  );
}

import { opsConsoleRepo, type OperatorDb } from '@marsa/db';
import { Button, StatusDot } from '@marsa/ui';
import { CopyButton } from '../../_components/copy-button';
import { ERROR_STATUS_TONE, opsShort, opsTime, pretty, shortTrace } from '../../_lib/format';
import { setErrorGroupAction } from '../actions';

// One error group, opened under the list or on its own page (design/screens/OpsErrors "Selected error
// group"): the latest message, stack and context, where it happened, the traces it happened in, and the
// triage (07 §4.5).

const STATUS_LABEL = { open: 'Open', resolved: 'Resolved', ignored: 'Ignored' } as const;

export async function ErrorGroupPanel({
  op,
  group,
  now,
  level = 'h2',
  back,
}: {
  op: OperatorDb;
  group: opsConsoleRepo.ErrorGroupRow;
  now: Date;
  /** `h1` on the group's own page. */
  level?: 'h1' | 'h2';
  /** Where triage returns to (the list it was opened from); the group's own page otherwise. */
  back?: string;
}) {
  const events = await opsConsoleRepo.errorEventsOf(op, group.fingerprint, 20);
  const latest = events[0]?.event;
  const tenantNames = [...new Set(events.map((e) => e.tenantName ?? 'System'))];
  const traces = events.filter((e) => e.event.traceId);
  const Heading = level;
  const markdown = [
    `# ${group.message}`,
    '',
    `Fingerprint ${group.fingerprint} · ${group.status}`,
    `${group.count24h} in 24 h · ${group.count7d} in 7 d · ${group.total} in all · ${group.tenants} tenants`,
    `First seen ${opsTime(group.firstSeen)} · last seen ${opsTime(group.lastSeen)}`,
    `Where: ${[...group.services, ...group.places].join(', ')}`,
    latest?.stack ? `\n\`\`\`\n${latest.stack}\n\`\`\`` : null,
    ...traces.map(
      (e) => `- ${opsTime(e.event.createdAt)} ${e.tenantName ?? 'System'} trace ${e.event.traceId}`,
    ),
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
  return (
    <section className="panel ops-group" aria-label="Selected error group">
      <form action={setErrorGroupAction} className="ops-group-form">
        <input type="hidden" name="fingerprint" value={group.fingerprint} />
        {back ? <input type="hidden" name="back" value={back} /> : null}
        <div className="ops-group-head">
          <div className="ops-group-title">
            <Heading className="h2">{group.message.slice(0, 200)}</Heading>
            <span className="meta">
              <StatusDot tone={ERROR_STATUS_TONE[group.status]}>{STATUS_LABEL[group.status]}</StatusDot>
              {group.kinds[0] ? (
                <>
                  {' '}
                  · <span className="mono">{group.kinds.join(', ')}</span>
                </>
              ) : null}{' '}
              · fingerprint <span className="mono">{group.fingerprint}</span>
            </span>
          </div>
          <div className="ops-btns">
            {group.status === 'open' ? (
              <Button type="submit" name="status" value="ignored" variant="ghost">
                Ignore
              </Button>
            ) : (
              <Button type="submit" name="status" value="open" variant="ghost">
                Reopen
              </Button>
            )}
            <CopyButton text={markdown} label="Copy as Markdown" />
            {group.status === 'resolved' ? null : (
              <Button type="submit" name="status" value="resolved" variant="primary">
                Mark resolved
              </Button>
            )}
          </div>
        </div>
        <div className="ops-group-body">
          <div className="ops-group-main">
            <div className="ops-job-code">
              <span className="meta">Latest message</span>
              <pre className="code">{latest?.message ?? group.message}</pre>
            </div>
            {latest?.stack ? (
              <div className="ops-job-code">
                <span className="meta">Stack</span>
                <pre className="code">{latest.stack}</pre>
              </div>
            ) : null}
            {latest && Object.keys(latest.context).length > 0 ? (
              <div className="ops-job-code">
                <span className="meta">Context</span>
                <pre className="code">{pretty(latest.context)}</pre>
              </div>
            ) : null}
          </div>
          <div className="ops-group-side">
            <dl className="kv left">
              <dt>Service</dt>
              <dd>{group.services.join(', ') || '—'}</dd>
              <dt>Where</dt>
              <dd className="mono">{group.places.join(', ') || '—'}</dd>
              <dt>Tenants</dt>
              <dd>{tenantNames.join(', ') || '—'}</dd>
              <dt>Count</dt>
              <dd className="num">
                {group.count24h} in 24 h · {group.count7d} in 7 d
              </dd>
              <dt>First seen</dt>
              <dd className="num">{opsTime(group.firstSeen)}</dd>
              <dt>Last seen</dt>
              <dd className="num">{opsTime(group.lastSeen)}</dd>
            </dl>
            <section className="ops-job-code" aria-label="Occurrences">
              <span className="meta">Linked traces</span>
              <div className="panel">
                {traces.length === 0 ? (
                  <span className="trow meta">No trace recorded</span>
                ) : (
                  traces.map(({ event, tenantName }) => (
                    <a key={event.id} href={`/ops/traces/${event.traceId}`} className="trow">
                      <span className="mono">{shortTrace(event.traceId)}</span>
                      <span>
                        {tenantName ?? 'System'} · {event.service}
                      </span>
                      <span className="meta num">{opsShort(event.createdAt, now)}</span>
                    </a>
                  ))
                )}
              </div>
            </section>
            <label className="flbl">
              <span className="meta">Note</span>
              <textarea
                className="inp"
                name="note"
                rows={3}
                maxLength={1000}
                defaultValue={group.note ?? ''}
                placeholder="What caused it and what fixed it, e.g. re-ran pnpm fixtures:record"
              />
            </label>
            <div>
              <Button type="submit" name="status" value={group.status} variant="secondary" size="sm">
                Save note
              </Button>
            </div>
          </div>
        </div>
      </form>
    </section>
  );
}

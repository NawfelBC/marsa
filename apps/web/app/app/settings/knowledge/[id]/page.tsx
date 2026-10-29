import { formatNumber } from '@marsa/core/format';
import { clockTime, shortDate } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import { knowledgeRepo, tenantsRepo } from '@marsa/db';
import { StatusDot } from '@marsa/ui';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requireAppUser } from '@/lib/session';
import { SettingsFrame } from '../../_components/frame';
import { SettingsSection, ValueRow } from '../../_components/rows';
import { KIND, STATUS } from '../_lib/view';
import { SourceActions } from '../forms';

export const metadata: Metadata = { title: 'Knowledge source' };

// One knowledge source: what it is and the parts the Knowledge Officer searches, word for word, so the
// owner can check what an answer can draw on.

const SHOWN = 100;
const LIST = '/app/settings/knowledge';

export default async function KnowledgeSourcePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { user, scope } = await requireAppUser(`${LIST}/${id}`);
  const [detail, chunks, tenant] = await Promise.all([
    knowledgeRepo.sourceDetail(scope, id),
    knowledgeRepo.sourceChunks(scope, id, SHOWN),
    tenantsRepo.getTenant(scope),
  ]);
  if (!detail) notFound();
  const { source, organizationName, filename } = detail;
  const tz = tenant.timezone;
  const when = (d: Date) => `${shortDate(d, tz)}, ${clockTime(d, tz)}`;
  const status = STATUS[source.status] ?? { text: source.status, tone: 'info' as const };
  const canEdit = user.role === 'owner' || user.role === 'manager';
  const kind = KIND[source.kind] ?? source.kind;
  const customer = organizationName ? displayOrganizationName(organizationName) : null;

  return (
    <SettingsFrame
      section="knowledge"
      parent={{ href: LIST, label: 'Knowledge' }}
      title={source.title}
      actions={
        canEdit ? (
          <SourceActions
            sourceId={source.id}
            title={source.title}
            actingAs={user.operator ? user.name : null}
            afterRemove="list"
          />
        ) : null
      }
    >
      <SettingsSection title={source.title} meta={[kind, customer].filter(Boolean).join(' · ')}>
        <ValueRow label="Status">
          <StatusDot tone={status.tone}>{status.text}</StatusDot>
        </ValueRow>
        <ValueRow label="Kind">{kind}</ValueRow>
        <ValueRow label="Customer">{customer ?? '—'}</ValueRow>
        <ValueRow label="From">
          {filename ? (
            <a href={`/api/files/${source.fileId}`} className="lnk">
              {filename}
            </a>
          ) : (
            'Typed text'
          )}
        </ValueRow>
        <ValueRow label="Parts">
          <span className="num">{formatNumber(source.chunkCount)}</span>
        </ValueRow>
        <ValueRow label="Added">{when(source.createdAt)}</ValueRow>
        <ValueRow label="Updated">{when(source.updatedAt)}</ValueRow>
      </SettingsSection>
      <SettingsSection
        title="What the Knowledge Officer reads"
        meta={
          source.chunkCount > chunks.length && chunks.length > 0
            ? `The first ${formatNumber(chunks.length)} of ${formatNumber(source.chunkCount)} parts`
            : 'Each part is searched on its own and cited by number in answers'
        }
      >
        {source.status === 'processing' ? (
          <p className="meta" role="status">
            {chunks.length > 0
              ? 'It is being read again. These are the parts from the last reading.'
              : 'It is being read. The parts show here once it is done.'}
          </p>
        ) : null}
        {source.status === 'failed' ? (
          <p className="err" role="alert">
            The Knowledge Officer could not read this source, so answers do not use it. Check that the file
            has text (or is a clear scan) and read it again.
          </p>
        ) : null}
        {chunks.length === 0 ? (
          source.textContent && source.status !== 'processing' ? (
            <article className="set-part" aria-label="Text as added">
              <p dir="auto">{source.textContent}</p>
            </article>
          ) : source.status === 'ready' ? (
            <p className="meta">No parts.</p>
          ) : null
        ) : (
          <ol className="set-parts">
            {chunks.map((c) => (
              <li key={c.id} className="set-part" aria-label={`Part ${c.ordinal + 1}`}>
                <span className="meta">Part {formatNumber(c.ordinal + 1)}</span>
                <p dir="auto">{c.content}</p>
              </li>
            ))}
          </ol>
        )}
      </SettingsSection>
    </SettingsFrame>
  );
}

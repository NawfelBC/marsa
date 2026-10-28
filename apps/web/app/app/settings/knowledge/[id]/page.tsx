import { formatNumber } from '@marsa/core/format';
import { clockTime, shortDate } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import { knowledgeRepo, tenantsRepo } from '@marsa/db';
import { Card, CardHeader, Chip, EmptyState, Field, FieldGrid } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requireAppUser } from '@/lib/session';
import { SettingsFrame } from '../../_components/frame';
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
      sub={[kind, customer].filter(Boolean).join(' · ')}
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
      <Card as="section" aria-label="About this source" className="m-stack" style={{ gap: 12 }}>
        <CardHeader title="About this source" />
        <FieldGrid>
          <Field label="Status" value={<Chip tone={status.tone}>{status.text}</Chip>} />
          <Field label="Kind" value={kind} />
          <Field label="Customer" value={customer ?? '—'} />
          <Field
            label="From"
            value={filename ? <a href={`/api/files/${source.fileId}`}>{filename}</a> : 'Typed text'}
          />
          <Field label="Parts" value={formatNumber(source.chunkCount)} />
          <Field label="Added" value={when(source.createdAt)} />
          <Field label="Updated" value={when(source.updatedAt)} />
        </FieldGrid>
      </Card>
      <Card
        as="section"
        aria-label="What the Knowledge Officer reads"
        className="m-stack"
        style={{ gap: 12 }}
      >
        <CardHeader
          title="What the Knowledge Officer reads"
          subtitle={
            source.chunkCount > chunks.length && chunks.length > 0
              ? `The first ${formatNumber(chunks.length)} of ${formatNumber(source.chunkCount)} parts`
              : 'Each part is searched on its own and cited by number in answers'
          }
        />
        {source.status === 'processing' ? (
          <p className="m-meta" role="status">
            {chunks.length > 0
              ? 'It is being read again. These are the parts from the last reading.'
              : 'It is being read. The parts show here once it is done.'}
          </p>
        ) : null}
        {source.status === 'failed' ? (
          <p className="m-field-error" role="alert">
            The Knowledge Officer could not read this source, so answers do not use it. Check that the file
            has text (or is a clear scan) and read it again.
          </p>
        ) : null}
        {chunks.length === 0 ? (
          source.textContent && source.status !== 'processing' ? (
            <article className="m-inset qp-card" aria-label="Text as added">
              <p className="qp-line" style={{ margin: 0, whiteSpace: 'pre-wrap' }} dir="auto">
                {source.textContent}
              </p>
            </article>
          ) : source.status === 'ready' ? (
            <EmptyState>No parts.</EmptyState>
          ) : null
        ) : (
          <ol className="m-stack" style={{ gap: 8, listStyle: 'none', padding: 0, margin: 0 }}>
            {chunks.map((c) => (
              <li key={c.id} className="m-inset qp-card" aria-label={`Part ${c.ordinal + 1}`}>
                <span className="m-meta">Part {formatNumber(c.ordinal + 1)}</span>
                <p className="qp-line" style={{ margin: 0, whiteSpace: 'pre-wrap' }} dir="auto">
                  {c.content}
                </p>
              </li>
            ))}
          </ol>
        )}
      </Card>
    </SettingsFrame>
  );
}

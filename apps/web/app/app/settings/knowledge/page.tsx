import { formatNumber } from '@marsa/core/format';
import { displayOrganizationName } from '@marsa/core/names';
import { knowledgeRepo, organizationsRepo } from '@marsa/db';
import { Card, CardHeader, Chip, EmptyState } from '@marsa/ui';
import type { Metadata } from 'next';
import { requireAppUser } from '@/lib/session';
import { SettingsFrame } from '../_components/frame';
import { AddSourceForm, SourceActions } from './forms';

export const metadata: Metadata = { title: 'Knowledge' };

const KIND: Record<string, string> = {
  sop: 'Procedure',
  customer_rule: 'Customer rule',
  faq: 'Questions and answers',
  email_thread: 'Email thread',
  other: 'Other',
};
const STATUS: Record<string, { text: string; tone: 'ok' | 'info' | 'crit' }> = {
  ready: { text: 'Ready', tone: 'ok' },
  processing: { text: 'Reading', tone: 'info' },
  failed: { text: 'Could not read', tone: 'crit' },
};

// Settings › Knowledge (02 §3.13): what the Knowledge Officer answers from, and only from.

export default async function KnowledgeSettingsPage() {
  const { user, scope } = await requireAppUser('/app/settings/knowledge');
  const [sources, customers] = await Promise.all([
    knowledgeRepo.listSources(scope),
    organizationsRepo.listOrganizations(scope, { kind: 'customer' }),
  ]);
  const canEdit = user.role === 'owner' || user.role === 'manager';
  const actingAs = user.operator ? user.name : null;
  return (
    <SettingsFrame
      section="knowledge"
      title="Knowledge"
      sub="Your procedures and customer rules. The Knowledge Officer answers only from these, with the source of every sentence."
    >
      <Card as="section" aria-label="Sources">
        <CardHeader title="Sources" subtitle={`${formatNumber(sources.length)} sources`} />
        {sources.length === 0 ? (
          <EmptyState title="No sources yet">Add a procedure or a customer rule below.</EmptyState>
        ) : (
          <div className="m-tablewrap" tabIndex={0}>
            <table className="m-table st-rows">
              <caption className="m-sr">Knowledge sources</caption>
              <thead>
                <tr>
                  <th scope="col">Title</th>
                  <th scope="col">Kind</th>
                  <th scope="col">Customer</th>
                  <th scope="col">Parts</th>
                  <th scope="col">Status</th>
                  <th scope="col">
                    <span className="m-sr">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {sources.map(({ source, organizationName }) => (
                  <tr key={source.id}>
                    <td className="m-cell-wrap">{source.title}</td>
                    <td>{KIND[source.kind] ?? source.kind}</td>
                    <td>{organizationName ? displayOrganizationName(organizationName) : '—'}</td>
                    <td className="m-num">{formatNumber(source.chunkCount)}</td>
                    <td>
                      <Chip tone={STATUS[source.status]?.tone ?? 'info'}>
                        {STATUS[source.status]?.text ?? source.status}
                      </Chip>
                    </td>
                    <td>
                      {canEdit ? (
                        <SourceActions sourceId={source.id} title={source.title} actingAs={actingAs} />
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {canEdit ? (
        <Card as="section" aria-label="Add a source">
          <CardHeader title="Add a source" />
          <AddSourceForm
            customers={customers.map((c) => ({ id: c.id, name: displayOrganizationName(c.name) }))}
            actingAs={actingAs}
          />
        </Card>
      ) : null}
    </SettingsFrame>
  );
}

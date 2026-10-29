import { formatNumber } from '@marsa/core/format';
import { displayOrganizationName } from '@marsa/core/names';
import { knowledgeRepo, organizationsRepo } from '@marsa/db';
import { Button, StatusDot } from '@marsa/ui';
import type { Metadata } from 'next';
import { requireAppUser } from '@/lib/session';
import { SettingsFrame } from '../_components/frame';
import { SettingsSection } from '../_components/rows';
import { KIND, STATUS } from './_lib/view';
import { AddSourceForm, SourceActions } from './forms';

export const metadata: Metadata = { title: 'Knowledge' };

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
      actions={
        canEdit ? (
          <Button href="/app/settings/knowledge#add" size="sm">
            Add a source
          </Button>
        ) : null
      }
    >
      <SettingsSection
        title="Sources"
        meta={`${formatNumber(sources.length)} sources. Your procedures and customer rules: the Knowledge Officer answers only from these, with the source of every sentence.`}
      >
        {sources.length === 0 ? (
          <p className="meta">No sources yet. Add a procedure or a customer rule below.</p>
        ) : (
          <div className="panel tbl-wrap" tabIndex={0} role="group" aria-label="Sources list">
            <table className="tbl">
              <caption className="sr-only">Knowledge sources</caption>
              <thead>
                <tr>
                  <th scope="col">Title</th>
                  <th scope="col">Kind</th>
                  <th scope="col">Customer</th>
                  <th scope="col">Parts</th>
                  <th scope="col">Status</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {sources.map(({ source, organizationName }) => (
                  <tr key={source.id}>
                    <td className="strong set-cell-wrap">
                      <a href={`/app/settings/knowledge/${source.id}`}>{source.title}</a>
                    </td>
                    <td>{KIND[source.kind] ?? source.kind}</td>
                    <td>{organizationName ? displayOrganizationName(organizationName) : '—'}</td>
                    <td className="num">{formatNumber(source.chunkCount)}</td>
                    <td>
                      <StatusDot tone={STATUS[source.status]?.tone ?? 'info'}>
                        {STATUS[source.status]?.text ?? source.status}
                      </StatusDot>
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
      </SettingsSection>
      {canEdit ? (
        <SettingsSection
          id="add"
          title="Add a source"
          meta="A procedure or a customer rule, typed or uploaded."
        >
          <AddSourceForm
            customers={customers.map((c) => ({ id: c.id, name: displayOrganizationName(c.name) }))}
            actingAs={actingAs}
          />
        </SettingsSection>
      ) : null}
    </SettingsFrame>
  );
}

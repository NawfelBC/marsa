import { DATA_LOCATION_STATEMENT } from '@marsa/core/copy';
import { tenantsRepo } from '@marsa/db';
import { Button } from '@marsa/ui';
import type { Metadata } from 'next';
import { requireAppUser } from '@/lib/session';
import { SettingsFrame } from '../_components/frame';
import { SettingsSection, ValueRow } from '../_components/rows';
import { RetentionForm } from './forms';

export const metadata: Metadata = { title: 'Data and security' };

export default async function DataSettingsPage() {
  const { user, scope } = await requireAppUser('/app/settings/data');
  const rules = await tenantsRepo.getRules(scope);
  const r = rules.dataRetention;
  const isOperator = user.operator !== null;
  // The owner, or the operator viewing as the owner (who confirms, like any change made as a client).
  const canExport = user.role === 'owner';
  const canSeeAudit = user.role === 'owner' || user.role === 'manager' || isOperator;
  return (
    <SettingsFrame section="data">
      <SettingsSection
        title="Your data stays in the UAE"
        meta={`${DATA_LOCATION_STATEMENT} Every action is logged.`}
        action={
          canSeeAudit ? (
            <a href="/app/settings/audit" className="lnk">
              View audit log
            </a>
          ) : null
        }
      />
      {isOperator ? (
        <RetentionForm
          aiCallInputsDays={r.aiCallInputsDays}
          rawEmailDays={r.rawEmailDays}
          actingAs={user.name}
        />
      ) : (
        <SettingsSection title="How long data is kept" meta="Set with your operator.">
          <ValueRow label="Raw emails">
            <span className="num">{r.rawEmailDays} days</span>
          </ValueRow>
          <ValueRow label="What the AI was sent">
            <span className="num">{r.aiCallInputsDays} days</span>
          </ValueRow>
        </SettingsSection>
      )}
      <SettingsSection
        title="Export all data"
        meta="Every table as CSV and JSON with your documents, in one zip. The download is logged."
      >
        {canExport ? (
          <form method="post" action="/app/settings/data/export" className="set-row-actions set-start">
            {isOperator ? (
              <label className="set-as">
                <input type="checkbox" name="operatorConfirmed" value="true" required />
                As {user.name}
              </label>
            ) : null}
            <Button type="submit" variant="secondary">
              Export all data
            </Button>
          </form>
        ) : (
          <p className="meta">Only the owner can export all data.</p>
        )}
      </SettingsSection>
    </SettingsFrame>
  );
}

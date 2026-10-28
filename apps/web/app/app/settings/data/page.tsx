import { DATA_LOCATION_STATEMENT } from '@marsa/core/copy';
import { tenantsRepo } from '@marsa/db';
import { Button, Card, CardHeader, IconTile } from '@marsa/ui/legacy';
import { ShieldCheck } from 'lucide-react';
import type { Metadata } from 'next';
import { requireAppUser } from '@/lib/session';
import { SettingsFrame } from '../_components/frame';
import { RetentionForm } from './forms';

export const metadata: Metadata = { title: 'Data and security' };

const kv = { display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 13.5 } as const;

export default async function DataSettingsPage() {
  const { user, scope } = await requireAppUser('/app/settings/data');
  const rules = await tenantsRepo.getRules(scope);
  const r = rules.dataRetention;
  const isOperator = user.operator !== null;
  // The owner, or the operator viewing as the owner (who confirms, like any change made as a client).
  const canExport = user.role === 'owner';
  const canSeeAudit = user.role === 'owner' || user.role === 'manager' || isOperator;
  return (
    <SettingsFrame
      section="data"
      title="Data and security"
      sub="Where your data lives, how long it is kept, and everything that happened in Marsa."
    >
      <Card
        as="section"
        aria-label="Where your data lives"
        style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}
      >
        <IconTile tone="ok" size="lg">
          <ShieldCheck size={22} strokeWidth={1.8} aria-hidden="true" />
        </IconTile>
        <div className="m-stack" style={{ gap: 4, flex: '1 1 320px', minWidth: 0 }}>
          <h2 className="m-h3">Your data stays in the UAE</h2>
          <p className="m-desc">{DATA_LOCATION_STATEMENT} Every action is logged.</p>
        </div>
        {canSeeAudit ? (
          <Button href="/app/settings/audit" variant="secondary">
            View audit log
          </Button>
        ) : null}
      </Card>
      <Card as="section" aria-label="How long data is kept">
        <CardHeader
          title="How long data is kept"
          subtitle={isOperator ? 'Your operator’s settings' : 'Set with your operator'}
        />
        {isOperator ? (
          <RetentionForm
            aiCallInputsDays={r.aiCallInputsDays}
            rawEmailDays={r.rawEmailDays}
            actingAs={user.name}
          />
        ) : (
          <div className="m-stack" style={{ gap: 10 }}>
            <div style={kv}>
              <span style={{ color: 'var(--muted)' }}>Raw emails</span>
              <span className="m-num" style={{ fontWeight: 700 }}>
                {r.rawEmailDays} days
              </span>
            </div>
            <div style={kv}>
              <span style={{ color: 'var(--muted)' }}>What the AI was sent</span>
              <span className="m-num" style={{ fontWeight: 700 }}>
                {r.aiCallInputsDays} days
              </span>
            </div>
          </div>
        )}
      </Card>
      <Card
        as="section"
        aria-label="Export all data"
        style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
      >
        <CardHeader
          title="Export all data"
          subtitle="Every table as CSV and JSON with your documents, in one zip. The download is logged."
        />
        {canExport ? (
          <form method="post" action="/app/settings/data/export" className="m-cluster" style={{ gap: 10 }}>
            {isOperator ? (
              <label className="m-cluster" style={{ gap: 6, fontSize: 12.5 }}>
                <input type="checkbox" name="operatorConfirmed" value="true" required />
                As {user.name}
              </label>
            ) : null}
            <Button type="submit" variant="secondary">
              Export all data
            </Button>
          </form>
        ) : (
          <p className="m-desc">Only the owner can export all data.</p>
        )}
      </Card>
    </SettingsFrame>
  );
}

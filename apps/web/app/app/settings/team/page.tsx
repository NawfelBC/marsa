import { formatAmount, formatMoney } from '@marsa/core/format';
import { canManageTeam, ROLE_LABELS } from '@marsa/core/roles';
import { usersRepo } from '@marsa/db';
import { Button, DataTable, StatusDot } from '@marsa/ui';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requireAppUser } from '@/lib/session';
import { SettingsFrame } from '../_components/frame';
import { SettingsSection } from '../_components/rows';
import { resendInviteAction } from './actions';
import { ActiveToggleButton, EditMemberButton, InviteForm } from './team-forms';

export const metadata: Metadata = { title: 'Team' };

const DEPARTMENT_LABELS: Record<string, string> = {
  operations: 'Operations',
  sales: 'Sales',
  finance: 'Finance',
  management: 'Management',
};

export default async function TeamPage() {
  const { user, scope } = await requireAppUser('/app/settings/team');
  // Owners only (02 §2.1): other roles get a 404 rather than a hint that the page exists.
  if (!canManageTeam(user)) notFound();
  const members = await usersRepo.listUsers(scope);
  return (
    <SettingsFrame section="team">
      <SettingsSection
        title={`${members.length} ${members.length === 1 ? 'person' : 'people'}`}
        meta="Your staff, their role and approval limits. Changes apply on their next click."
      >
        <div className="panel">
          <DataTable
            caption="Team members"
            density="compact"
            rows={members}
            rowKey={(m) => m.id}
            columns={[
              {
                key: 'name',
                header: 'Name',
                strong: true,
                render: (m) => (
                  <span className="set-code">
                    <span>{m.name}</span>
                    <span className="meta">{m.email}</span>
                  </span>
                ),
              },
              { key: 'role', header: 'Role', render: (m) => ROLE_LABELS[m.role] },
              {
                key: 'department',
                header: 'Department',
                render: (m) => (m.department ? DEPARTMENT_LABELS[m.department] : '—'),
              },
              {
                key: 'limit',
                header: 'Approval limit',
                render: (m) =>
                  m.approvalLimitMinor === null ? 'Role default' : formatMoney(m.approvalLimitMinor, 'AED'),
              },
              {
                key: 'status',
                header: 'Status',
                render: (m) =>
                  !m.isActive ? (
                    <StatusDot tone="muted">Deactivated</StatusDot>
                  ) : m.hasPassword ? (
                    <StatusDot tone="ok">Active</StatusDot>
                  ) : (
                    <StatusDot tone="accent">Invited</StatusDot>
                  ),
              },
              {
                key: 'actions',
                header: '',
                align: 'right',
                render: (m) => (
                  <span className="set-row-actions">
                    {m.isActive && !m.hasPassword ? (
                      <form action={resendInviteAction}>
                        <input type="hidden" name="userId" value={m.id} />
                        <Button type="submit" size="sm" variant="ghost">
                          Resend invite
                        </Button>
                      </form>
                    ) : null}
                    <EditMemberButton
                      member={{
                        id: m.id,
                        name: m.name,
                        role: m.role === 'operator' ? 'staff' : m.role,
                        department: m.department,
                        approvalLimit:
                          m.approvalLimitMinor === null ? '' : formatAmount(m.approvalLimitMinor, 'AED'),
                        whatsappPhone: m.whatsappPhone,
                      }}
                    />
                    {m.id !== user.id ? (
                      <ActiveToggleButton userId={m.id} name={m.name} active={m.isActive} />
                    ) : null}
                  </span>
                ),
              },
            ]}
          />
        </div>
      </SettingsSection>
      <SettingsSection
        title="Invite someone"
        meta="They get an email with a link to choose a password. Links expire after 7 days."
      >
        <InviteForm />
      </SettingsSection>
    </SettingsFrame>
  );
}

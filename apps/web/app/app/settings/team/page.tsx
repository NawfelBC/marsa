import { formatAmount, formatMoney } from '@marsa/core/format';
import { canManageTeam, ROLE_LABELS } from '@marsa/core/roles';
import { usersRepo } from '@marsa/db';
import { Button, Card, CardHeader, Chip, DataTable, PageHead, Stack } from '@marsa/ui';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requireAppUser } from '@/lib/session';
import { AppScreen } from '../../_shell/screen';
import { resendInviteAction } from './actions';
import { ActiveToggleButton, EditMemberButton, InviteForm } from './team-forms';

export const metadata: Metadata = { title: 'Team and access' };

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
    <AppScreen
      active={null}
      mobile={{
        title: 'Team and access',
        subtitle: 'Rules and settings',
        back: { href: '/app/more', label: 'Back' },
      }}
      shared={
        <>
          <PageHead
            eyebrow="Rules and settings"
            title="Team and access"
            sub="Invite your staff, set their role and approval limits. Changes apply on their next click."
          />
          <Card>
            <Stack gap={16}>
              <CardHeader
                title="Invite someone"
                subtitle="They get an email with a link to choose a password. Links expire after 7 days."
              />
              <InviteForm />
            </Stack>
          </Card>
          <Card>
            <Stack gap={12}>
              <CardHeader title={`${members.length} people`} />
              <DataTable
                caption="Team members"
                rows={members}
                rowKey={(m) => m.id}
                columns={[
                  {
                    key: 'name',
                    header: 'Name',
                    render: (m) => (
                      <Stack gap={2}>
                        <span>{m.name}</span>
                        <span className="m-meta">{m.email}</span>
                      </Stack>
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
                      m.approvalLimitMinor === null
                        ? 'Role default'
                        : formatMoney(m.approvalLimitMinor, 'AED'),
                  },
                  {
                    key: 'status',
                    header: 'Status',
                    render: (m) =>
                      !m.isActive ? (
                        <Chip tone="muted">Deactivated</Chip>
                      ) : m.hasPassword ? (
                        <Chip tone="ok" dot>
                          Active
                        </Chip>
                      ) : (
                        <Chip tone="accent" dot>
                          Invited
                        </Chip>
                      ),
                  },
                  {
                    key: 'actions',
                    header: '',
                    align: 'right',
                    render: (m) => (
                      <span className="m-cluster" style={{ gap: 8, justifyContent: 'flex-end' }}>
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
            </Stack>
          </Card>
        </>
      }
    />
  );
}

import { canEditSettings } from '@marsa/core/roles';
import { LIMITED_APPROVAL_KINDS } from '@marsa/core/rules';
import { tenantsRepo, usersRepo } from '@marsa/db';
import { Card, CardHeader } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { requireAppUser } from '@/lib/session';
import { SettingsFrame } from '../_components/frame';
import { ApprovalsForm } from './forms';

export const metadata: Metadata = { title: 'Approvals settings' };

const LIMIT_LABEL: Record<(typeof LIMITED_APPROVAL_KINDS)[number], string> = {
  send_quote: 'Quotes to customers',
  post_supplier_invoice: 'Supplier invoices posted',
  bill_unbilled_cost: 'Costs billed to customers',
};

const names = (people: Array<{ name: string }>, none: string) =>
  people.length ? people.map((p) => p.name).join(', ') : none;

export default async function ApprovalsSettingsPage() {
  const { user, scope } = await requireAppUser('/app/settings/approvals');
  const [rules, tenant, team] = await Promise.all([
    tenantsRepo.getRules(scope),
    tenantsRepo.getTenant(scope),
    usersRepo.listUsers(scope),
  ]);
  const active = team.filter((u) => u.isActive);
  const a = rules.approvals;
  const major = (minor: number) => minor / 100;
  return (
    <SettingsFrame
      section="approvals"
      title="Approvals"
      sub="What needs a person before it leaves Marsa. Every change is logged and applies to the next approval."
    >
      <Card as="section" aria-label="Approvals">
        <CardHeader title="Approvals" subtitle="What needs a person before it leaves Marsa" />
        <ApprovalsForm
          canEdit={canEditSettings(user, 'all') || user.operator !== null}
          isOperator={user.operator !== null}
          actingAs={user.operator ? user.name : null}
          values={{
            currency: tenant.currency,
            belowMinimumMarginRequires: a.belowMinimumMarginRequires,
            managers: names(
              active.filter((u) => u.role === 'manager'),
              'No manager in the team yet',
            ),
            owners: names(
              active.filter((u) => u.role === 'owner'),
              'No owner in the team yet',
            ),
            limits: LIMITED_APPROVAL_KINDS.map((kind) => {
              const limit = a.limits[kind];
              const label = LIMIT_LABEL[kind];
              return {
                kind,
                label,
                staffMax: major(limit.staffMaxMinor),
                managerMax: major(limit.managerMaxMinor),
              };
            }),
            submitTenderRole: a.limits.submit_tender.requiredRole,
            expiryHours: a.expiryHours,
            bulkChases: a.bulkApproveKinds.includes('send_chase'),
            policies: {
              allowPolicyApprovals: a.policies.allowPolicyApprovals,
              autoSendRoutineChases: a.policies.autoSendRoutineChases,
              autoPostCleanInvoices: a.policies.autoPostCleanInvoices,
              autoReplyStatus: a.policies['concierge.autoReplyStatus'],
              instantPrices: a.policies['concierge.instantPrices'],
            },
          }}
        />
      </Card>
    </SettingsFrame>
  );
}

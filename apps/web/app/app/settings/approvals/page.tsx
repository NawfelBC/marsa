import { currencyExponent } from '@marsa/core/format';
import { canEditSettings } from '@marsa/core/roles';
import { LIMITED_APPROVAL_KINDS } from '@marsa/core/rules';
import { tenantsRepo, usersRepo } from '@marsa/db';
import type { Metadata } from 'next';
import { requireAppUser } from '@/lib/session';
import { SettingsFrame } from '../_components/frame';
import { ApprovalsForm } from './forms';

export const metadata: Metadata = { title: 'Approval limits' };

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
  // Typed in the tenant currency, stored in its minor units (3 decimals for KWD, BHD, OMR).
  const major = (minor: number) => minor / 10 ** currencyExponent(tenant.currency);
  return (
    <SettingsFrame section="approvals">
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
    </SettingsFrame>
  );
}

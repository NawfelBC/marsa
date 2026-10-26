import 'server-only';
import { approvalsRepo, tenantsRepo, type TenantDb } from '@marsa/db';
import type { AddinUser } from '@/lib/addin-auth';
import { businessNow } from '@/lib/server';

/** The web app's approve decision for the add-in (same engine, same checks, 02 §2.15). */
export async function decide(
  scope: TenantDb,
  user: AddinUser,
  input: { approvalId: string; checksConfirmed: boolean; asCopy: boolean },
) {
  const [tenant, rules, now] = await Promise.all([
    tenantsRepo.getTenant(scope),
    tenantsRepo.getRules(scope),
    businessNow(scope),
  ]);
  return approvalsRepo.approveApproval(scope, {
    id: input.approvalId,
    user: { id: user.id, name: user.name, role: user.role, approvalLimitMinor: user.approvalLimitMinor },
    rules,
    now,
    timeZone: tenant.timezone,
    checksConfirmed: input.checksConfirmed,
    ...(input.asCopy
      ? { asCopy: true, decisionNote: 'Put into an Outlook reply' }
      : { decisionNote: 'From Outlook' }),
  });
}

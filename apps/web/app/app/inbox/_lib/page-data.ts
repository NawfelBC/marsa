import 'server-only';
import { isRoleInPackage } from '@marsa/core/crew';
import { canWorkTenders } from '@marsa/core/roles';
import { tenantsRepo } from '@marsa/db';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { parseInboxQuery } from './list-query';
import { loadInbox } from './load';

type Params = Record<string, string | string[] | undefined>;

/** What both inbox pages start from: the user, the tenant's clock and zone, the query and the list. */
export async function inboxPage(path: string, params: Params) {
  const query = parseInboxQuery(params);
  const { scope, user } = await requireAppUser(path);
  const [tenant, now] = await Promise.all([tenantsRepo.getTenant(scope), businessNow(scope)]);
  const timeZone = tenant.timezone;
  const data = await loadInbox(scope, query, now, timeZone);
  return {
    scope,
    user,
    tenant,
    now,
    timeZone,
    query,
    data,
    tenders: isRoleInPackage('tender_analyst', tenant.package) && canWorkTenders(user),
    actingAs: user.operator ? user.name : null,
  };
}

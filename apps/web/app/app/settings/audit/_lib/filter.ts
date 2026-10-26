import { CREW_ROLE_KEYS, type CrewRoleKey } from '@marsa/core/crew';
import { AUDIT_ACTOR_TYPES, type AuditActorType } from '@marsa/core/enums';
import { addDays, zonedTime } from '@marsa/core/time';

// The audit view's filters (02 §2.13: date range, actor type, crew role, user, action, subject), read the
// same way from the page's query and from the export form.

export interface AuditQuery {
  from: string;
  to: string;
  who: AuditActorType | '';
  role: CrewRoleKey | '';
  user: string;
  action: string;
  subject: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f-]{36}$/i;
const SLUG = /^[a-z][a-z0-9_.]{1,80}$/;

export function readAuditQuery(get: (key: string) => string | null | undefined): AuditQuery {
  const v = (k: string) => (get(k) ?? '').trim();
  const who = v('who');
  const role = v('role');
  return {
    from: DATE.test(v('from')) ? v('from') : '',
    to: DATE.test(v('to')) ? v('to') : '',
    who: (AUDIT_ACTOR_TYPES as readonly string[]).includes(who) ? (who as AuditActorType) : '',
    role: (CREW_ROLE_KEYS as readonly string[]).includes(role) ? (role as CrewRoleKey) : '',
    user: UUID.test(v('user')) ? v('user') : '',
    action: SLUG.test(v('action')) ? v('action') : '',
    subject: SLUG.test(v('subject')) ? v('subject') : '',
  };
}

/** The repo filter: dates are whole local days in the tenant's time zone ("to" includes that day). */
export function auditFilter(q: AuditQuery, timeZone: string) {
  return {
    ...(q.who ? { actorType: q.who } : {}),
    ...(q.role ? { actorRoleKey: q.role } : {}),
    ...(q.user ? { actorUserId: q.user } : {}),
    ...(q.action ? { action: q.action } : {}),
    ...(q.subject ? { subjectType: q.subject } : {}),
    ...(q.from ? { from: zonedTime(q.from, '00:00', timeZone) } : {}),
    ...(q.to ? { to: new Date(zonedTime(addDays(q.to, 1), '00:00', timeZone).getTime() - 1) } : {}),
  };
}

/** The query string of a filter (links keep it). */
export function auditQueryString(q: AuditQuery, extra: Record<string, string> = {}): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...q, ...extra })) if (v) params.set(k, v);
  const s = params.toString();
  return s ? `?${s}` : '';
}

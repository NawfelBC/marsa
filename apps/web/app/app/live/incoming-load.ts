import 'server-only';
import { startOfLocalDay } from '@marsa/core/time';
import { incomingRepo, type TenantDb } from '@marsa/db';

// "Incoming" on Live (B280): today's emails and WhatsApp messages with their path. Their rows are stamped
// with the real time, so "today" is the real day in the tenant's zone, whatever the demo clock says (an
// earlier meeting's guests do not come back when the demo runs days behind; B282 review).

export const INCOMING_SHOWN = 30;

export function incomingSinceFor(input: { realNow: Date; timeZone: string }): Date {
  return startOfLocalDay(input.realNow, input.timeZone);
}

export async function loadIncoming(
  scope: TenantDb,
  input: { realNow: Date; businessNow: Date; timeZone: string },
) {
  return incomingRepo.incomingSince(scope, {
    since: incomingSinceFor(input),
    limit: INCOMING_SHOWN,
    now: input.realNow,
  });
}

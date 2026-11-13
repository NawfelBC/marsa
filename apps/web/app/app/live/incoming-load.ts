import 'server-only';
import { startOfLocalDay } from '@marsa/core/time';
import { incomingRepo, type TenantDb } from '@marsa/db';

// "Incoming" on Live (B280): today's emails and WhatsApp messages with their path. "Today" is the earlier
// of the real day and the demo's day, so an email sent now is listed whatever the demo clock says.

export const INCOMING_SHOWN = 30;

export function incomingSinceFor(input: { realNow: Date; businessNow: Date; timeZone: string }): Date {
  const real = startOfLocalDay(input.realNow, input.timeZone);
  const demo = startOfLocalDay(input.businessNow, input.timeZone);
  return real < demo ? real : demo;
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

import { senderAllowed, normalizeDomain, type SenderAllowlist } from './forwarding';
import { isFreeMailDomain } from './inbound';

// The live demo inbox (B280): in a meeting, people in the room email the demo address from their phones.
// While the operator keeps it open, a demo company accepts any sender whose domain passes the usual
// authentication check (B120 is unchanged: a guest is checked exactly like an allowed forwarder), up to
// an hourly cap. Never for a real company. Extra addresses and domains the operator adds are always
// allowed on the demo alias and survive "Reset demo". Pure: the worker and the operator page decide here.

/** How long "Open the demo inbox" keeps it open; it then closes by itself. */
export const DEMO_INBOX_OPEN_HOURS = 2;
/** Guest emails a demo inbox takes in a rolling hour; past it they are rejected. */
export const DEMO_GUEST_HOURLY_CAP = 30;
/** Emails one guest may send in a rolling hour (B282 review): one person or script cannot use the whole cap. */
export const DEMO_GUEST_PER_SENDER_HOURLY = 5;
/** While open, the shared mailbox is read this often (the cron's 2 minutes otherwise). */
export const DEMO_INBOX_POLL_SECONDS = 12;
/** Extra senders the operator may list on a demo alias (each list). */
export const MAX_EXTRA_SENDERS = 50;

export interface DemoInboxState {
  openUntil: Date | null;
  extraAddresses: string[];
  extraDomains: string[];
  hourlyCap: number;
  /** When guest emails were accepted (any age; only the last hour counts). */
  guestArrivals: Date[];
}

export type DemoSenderDecision =
  | { kind: 'allowed'; via: 'allowlist' | 'extra' }
  | { kind: 'guest' }
  | { kind: 'refused'; reason: 'sender_not_allowed' | 'guest_limit' };

export function isDemoInboxOpen(inbox: Pick<DemoInboxState, 'openUntil'> | null, now: Date): boolean {
  return !!inbox?.openUntil && inbox.openUntil.getTime() > now.getTime();
}

/** Guest arrivals in the hour before `now` (a clock that went backwards counts nothing in the future). */
export function guestsLastHour(arrivals: readonly Date[], now: Date): Date[] {
  const from = now.getTime() - 3_600_000;
  return arrivals.filter((a) => a.getTime() > from && a.getTime() <= now.getTime());
}

/**
 * Who may send to an alias. The client's allowlist always applies; a demo company also takes the
 * operator's extra senders, and guests while its inbox is open and under the hourly cap. A real company
 * gets the allowlist only, whatever its demo inbox row says.
 */
export function demoSenderDecision(
  address: string | null | undefined,
  input: { allowlist: SenderAllowlist; isDemo: boolean; inbox: DemoInboxState | null; now: Date },
): DemoSenderDecision {
  if (senderAllowed(address, input.allowlist)) return { kind: 'allowed', via: 'allowlist' };
  const { inbox } = input;
  if (!input.isDemo || !inbox || !address?.trim()) return { kind: 'refused', reason: 'sender_not_allowed' };
  if (
    senderAllowed(address, {
      allowedSenderAddresses: inbox.extraAddresses,
      allowedSenderDomains: inbox.extraDomains,
    })
  )
    return { kind: 'allowed', via: 'extra' };
  if (!isDemoInboxOpen(inbox, input.now)) return { kind: 'refused', reason: 'sender_not_allowed' };
  if (guestsLastHour(inbox.guestArrivals, input.now).length >= Math.max(0, inbox.hourlyCap))
    return { kind: 'refused', reason: 'guest_limit' };
  return { kind: 'guest' };
}

const ADDRESS = /^[a-z0-9._%+'-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;
const DOMAIN = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;

export type ParsedSenders =
  { ok: true; addresses: string[]; domains: string[] } | { ok: false; error: string };

/**
 * The operator's "extra senders" box: addresses and domains separated by commas, spaces or lines
 * ("ali@x.ae, @gulfline.ae"). A free-mail domain (gmail.com) is refused: it would let anyone in, so such
 * people are listed by their own address. Lower case, de-duplicated, sorted.
 */
export function parseExtraSenders(text: string): ParsedSenders {
  const addresses = new Set<string>();
  const domains = new Set<string>();
  for (const raw of text.split(/[\s,;]+/)) {
    const entry = raw.trim().toLowerCase();
    if (!entry) continue;
    if (entry.includes('@') && !entry.startsWith('@')) {
      if (!ADDRESS.test(entry)) return { ok: false, error: `“${raw.trim()}” is not an email address.` };
      addresses.add(entry);
      continue;
    }
    const domain = normalizeDomain(entry);
    if (!DOMAIN.test(domain)) return { ok: false, error: `“${raw.trim()}” is not a domain.` };
    if (isFreeMailDomain(domain))
      return {
        ok: false,
        error: `${domain} is a free-mail domain: it would let anyone in. Add those people by their address.`,
      };
    domains.add(domain);
  }
  if (addresses.size > MAX_EXTRA_SENDERS || domains.size > MAX_EXTRA_SENDERS)
    return { ok: false, error: `At most ${MAX_EXTRA_SENDERS} addresses and ${MAX_EXTRA_SENDERS} domains.` };
  return { ok: true, addresses: [...addresses].sort(), domains: [...domains].sort() };
}

import { describe, expect, it } from 'vitest';
import {
  DEMO_GUEST_HOURLY_CAP,
  demoSenderDecision,
  guestsLastHour,
  isDemoInboxOpen,
  parseExtraSenders,
  type DemoInboxState,
} from './demo-inbox';

const now = new Date('2026-11-14T10:00:00Z');
const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000);
const allowlist = { allowedSenderAddresses: ['nawfel@usemarsa.com'], allowedSenderDomains: [] };
const inbox = (over: Partial<DemoInboxState> = {}): DemoInboxState => ({
  openUntil: new Date(now.getTime() + 3_600_000),
  extraAddresses: [],
  extraDomains: [],
  hourlyCap: DEMO_GUEST_HOURLY_CAP,
  guestArrivals: [],
  ...over,
});

describe('demoSenderDecision', () => {
  const cases: {
    name: string;
    address: string | null;
    isDemo: boolean;
    inbox: DemoInboxState | null;
    want: ReturnType<typeof demoSenderDecision>;
  }[] = [
    {
      name: 'the allowlist always applies',
      address: 'Nawfel@UseMarsa.com',
      isDemo: false,
      inbox: null,
      want: { kind: 'allowed', via: 'allowlist' },
    },
    {
      name: 'a real company never takes guests, even with an open row',
      address: 'guest@gmail.com',
      isDemo: false,
      inbox: inbox(),
      want: { kind: 'refused', reason: 'sender_not_allowed' },
    },
    {
      name: 'a real company ignores the demo extras',
      address: 'ali@gulfline.ae',
      isDemo: false,
      inbox: inbox({ extraDomains: ['gulfline.ae'] }),
      want: { kind: 'refused', reason: 'sender_not_allowed' },
    },
    {
      name: 'a demo company with no inbox row: allowlist only',
      address: 'guest@gmail.com',
      isDemo: true,
      inbox: null,
      want: { kind: 'refused', reason: 'sender_not_allowed' },
    },
    {
      name: 'an extra address, inbox closed',
      address: 'Sara@Gmail.com',
      isDemo: true,
      inbox: inbox({ openUntil: null, extraAddresses: ['sara@gmail.com'] }),
      want: { kind: 'allowed', via: 'extra' },
    },
    {
      name: 'an extra domain, inbox closed',
      address: 'ali@gulfline.ae',
      isDemo: true,
      inbox: inbox({ openUntil: null, extraDomains: ['gulfline.ae'] }),
      want: { kind: 'allowed', via: 'extra' },
    },
    {
      name: 'an extra domain does not admit a subdomain',
      address: 'ali@mail.gulfline.ae',
      isDemo: true,
      inbox: inbox({ openUntil: null, extraDomains: ['gulfline.ae'] }),
      want: { kind: 'refused', reason: 'sender_not_allowed' },
    },
    {
      name: 'a guest while open',
      address: 'guest@gmail.com',
      isDemo: true,
      inbox: inbox(),
      want: { kind: 'guest' },
    },
    {
      name: 'a guest once it closed by itself',
      address: 'guest@gmail.com',
      isDemo: true,
      inbox: inbox({ openUntil: minutesAgo(1) }),
      want: { kind: 'refused', reason: 'sender_not_allowed' },
    },
    {
      name: 'closing exactly now counts as closed',
      address: 'guest@gmail.com',
      isDemo: true,
      inbox: inbox({ openUntil: now }),
      want: { kind: 'refused', reason: 'sender_not_allowed' },
    },
    {
      name: 'a guest at the hourly cap',
      address: 'guest@gmail.com',
      isDemo: true,
      inbox: inbox({ hourlyCap: 2, guestArrivals: [minutesAgo(5), minutesAgo(59)] }),
      want: { kind: 'refused', reason: 'guest_limit' },
    },
    {
      name: 'arrivals older than an hour no longer count',
      address: 'guest@gmail.com',
      isDemo: true,
      inbox: inbox({ hourlyCap: 2, guestArrivals: [minutesAgo(5), minutesAgo(61)] }),
      want: { kind: 'guest' },
    },
    {
      name: 'the cap never limits an extra sender',
      address: 'sara@gmail.com',
      isDemo: true,
      inbox: inbox({ hourlyCap: 0, extraAddresses: ['sara@gmail.com'] }),
      want: { kind: 'allowed', via: 'extra' },
    },
    {
      name: 'a cap of 0 refuses every guest',
      address: 'guest@gmail.com',
      isDemo: true,
      inbox: inbox({ hourlyCap: 0 }),
      want: { kind: 'refused', reason: 'guest_limit' },
    },
    {
      name: 'no sender address at all',
      address: null,
      isDemo: true,
      inbox: inbox(),
      want: { kind: 'refused', reason: 'sender_not_allowed' },
    },
    {
      name: 'a blank sender address',
      address: '  ',
      isDemo: true,
      inbox: inbox(),
      want: { kind: 'refused', reason: 'sender_not_allowed' },
    },
  ];
  for (const c of cases)
    it(c.name, () => {
      expect(demoSenderDecision(c.address, { allowlist, isDemo: c.isDemo, inbox: c.inbox, now })).toEqual(
        c.want,
      );
    });
});

describe('isDemoInboxOpen and guestsLastHour', () => {
  it('reads the window', () => {
    expect(isDemoInboxOpen(null, now)).toBe(false);
    expect(isDemoInboxOpen({ openUntil: null }, now)).toBe(false);
    expect(isDemoInboxOpen({ openUntil: new Date(now.getTime() + 1) }, now)).toBe(true);
  });
  it('keeps the last hour only, never the future', () => {
    const future = new Date(now.getTime() + 60_000);
    expect(guestsLastHour([minutesAgo(0), minutesAgo(60), minutesAgo(30), future], now)).toEqual([
      minutesAgo(0),
      minutesAgo(30),
    ]);
  });
});

describe('parseExtraSenders', () => {
  const cases: { text: string; want: ReturnType<typeof parseExtraSenders> }[] = [
    { text: '', want: { ok: true, addresses: [], domains: [] } },
    {
      text: 'Ali@GulfLine.ae, @Kanoo-Demo.ae\nsara@gmail.com; gulfline.ae  ali@gulfline.ae',
      want: {
        ok: true,
        addresses: ['ali@gulfline.ae', 'sara@gmail.com'],
        domains: ['gulfline.ae', 'kanoo-demo.ae'],
      },
    },
    {
      text: 'gmail.com',
      want: {
        ok: false,
        error: 'gmail.com is a free-mail domain: it would let anyone in. Add those people by their address.',
      },
    },
    {
      text: '@hotmail.fr',
      want: {
        ok: false,
        error: 'hotmail.fr is a free-mail domain: it would let anyone in. Add those people by their address.',
      },
    },
    { text: 'ali@', want: { ok: false, error: '“ali@” is not an email address.' } },
    { text: 'not a domain', want: { ok: false, error: '“not” is not a domain.' } },
    { text: 'a@b@c.ae', want: { ok: false, error: '“a@b@c.ae” is not an email address.' } },
  ];
  for (const c of cases)
    it(JSON.stringify(c.text), () => {
      expect(parseExtraSenders(c.text)).toEqual(c.want);
    });
  it('refuses more than the limit', () => {
    const many = Array.from({ length: 51 }, (_, i) => `p${i}@x.ae`).join(' ');
    expect(parseExtraSenders(many).ok).toBe(false);
  });
});

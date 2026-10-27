import { describe, expect, it } from 'vitest';
import { buildDemoDataset } from './build';
import { minutesOf } from './time';

// The customer side of the demo against 09 §1.5–1.6: the quiet customers exactly as the Quotes mockup
// shows them, 38 chats with 4 handed over, the receivables and the memory items.

const data = buildDemoDataset();

describe('customers gone quiet (09 §1.5 Quotes)', () => {
  it('are exactly Al Fajr, Oasis and Pearl, with the mockup values', () => {
    expect(
      data.checkins.map((c) => [
        c.organization,
        c.usually,
        c.daysSinceLast,
        c.lostVolume,
        c.draft.to !== null,
      ]),
    ).toEqual([
      ['al_fajr', '6 containers / month', 58, 'high', true],
      ['oasis', '4 air shipments / month', 41, 'medium', true],
      ['pearl', '2 containers / month', 37, 'medium', true],
    ]);
  });

  it('Al Fajr prefers Arabic, so its check-in is drafted in Arabic', () => {
    const fajr = data.checkins.find((c) => c.organization === 'al_fajr')!;
    expect(fajr.draft.language).toBe('ar');
    expect(fajr.draft.body).toMatch(/[؀-ۿ]/);
  });

  it('none of them has shipped since', () => {
    for (const c of data.checkins) {
      const later = data.shipments.filter(
        (s) => s.customer === c.organization && s.booked && minutesOf(s.booked) > minutesOf(c.lastShipment),
      );
      expect(later).toEqual([]);
    }
  });
});

describe("today's WhatsApp chats (09 §1.5 Crew: 38 chats, 4 handed to staff)", () => {
  it('38 chats from 38 numbers, 4 handed over, each with its executed approval', () => {
    expect(data.chats).toHaveLength(38);
    expect(new Set(data.chats.map((c) => c.phone)).size).toBe(38);
    expect(data.chats.filter((c) => c.handedOver)).toHaveLength(4);
    for (const chat of data.chats) {
      const approval = data.approvals.find((a) => a.key === chat.approvalKey)!;
      expect(approval).toMatchObject({ kind: 'send_whatsapp', status: 'executed' });
      expect(minutesOf(chat.received)).toBeLessThan(minutesOf(approval.created));
    }
  });

  it('a status answer names a shipment of that customer only', () => {
    for (const chat of data.chats.filter((c) => !c.handedOver)) {
      const ref = chat.reply.match(/KCS-\d+/)?.[0];
      if (!ref) continue;
      expect(data.shipments.find((s) => s.ref === ref)?.customer).toBe(chat.organization);
    }
  });
});

describe('receivables (09 §1.6: ~450, ~40 overdue)', () => {
  it('has 40 overdue and 3 disputed invoices, every paid one at zero balance', () => {
    const inv = data.customerInvoices;
    expect(inv.length).toBeGreaterThanOrEqual(440);
    expect(inv.filter((i) => i.status === 'overdue')).toHaveLength(40);
    expect(inv.filter((i) => i.status === 'disputed')).toHaveLength(3);
    for (const i of inv) {
      if (i.status === 'paid') expect(i.balanceMinor).toBe(0);
      else expect(i.balanceMinor).toBeGreaterThan(0);
      const due = minutesOf(i.issued) + i.dueDays * 1440;
      if (i.status === 'overdue') expect(due).toBeLessThan(0);
      if (i.status === 'open') expect(due).toBeGreaterThan(0);
    }
    // Every customer we invoice (Mundra Pipe Traders is a consignee abroad, not invoiced by us).
    expect(new Set(inv.map((i) => i.customer)).size).toBe(29);
  });

  it('the Credit Controller has a history: overdue invoices reminded, some paid after a reminder', () => {
    const inv = data.customerInvoices;
    const due = (i: (typeof inv)[number]) => minutesOf(i.issued) + i.dueDays * 1440;
    const overdue = inv.filter((i) => i.status === 'overdue');
    // Reminded once 3 days overdue, after the due date and before today.
    for (const i of overdue.filter((i) => due(i) < -4 * 1440)) {
      expect(i.reminders?.count).toBeGreaterThanOrEqual(1);
      expect(minutesOf(i.reminders!.last)).toBeGreaterThan(due(i));
      expect(minutesOf(i.reminders!.last)).toBeLessThan(0);
    }
    expect(overdue.some((i) => i.reminders?.count === 3)).toBe(true);
    const late = inv.filter((i) => i.paid);
    expect(late.length).toBeGreaterThan(0);
    for (const i of late) {
      expect(i.status).toBe('paid');
      expect(minutesOf(i.paid!)).toBeGreaterThan(minutesOf(i.reminders!.last));
      expect(minutesOf(i.paid!)).toBeLessThan(0);
    }
    // Open invoices are not due yet: no reminder.
    expect(inv.filter((i) => i.status === 'open').every((i) => !i.reminders)).toBe(true);
  });
});

describe('memory (09 §1.5 Pricing Officer page)', () => {
  it('holds the four Pricing Officer rules, one waiting for confirmation', () => {
    const rules = data.memory.filter((m) => m.crewRoleKey === 'pricing_officer' && m.kind === 'rule');
    expect(rules.map((r) => [r.title, r.confirmedBy ?? null])).toEqual([
      ['Put the cheapest option first for Al Majid Trading', null],
      ["Address Al Majid Trading contacts as 'Mr. Hassan' and sign quotes from Faisal", 'faisal'],
      ["Write 'all-in' next to every price", 'reema'],
      ['Saudi road quotes: mention 1–2 days for Batha border clearance in the reply', 'faisal'],
    ]);
    expect(data.memory.length).toBeGreaterThanOrEqual(25);
  });
});

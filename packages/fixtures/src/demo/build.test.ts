import { TASK_ACTIONS } from '@marsa/core/rules';
import { at, CANONICAL_ANCHOR, type AnchorOffset } from '@marsa/core/anchor';
import { flagCategory, moneyAtStake } from '@marsa/core/invoices';
import { agrees, invoiceChecks } from './invoice-checks';
import { describe, expect, it } from 'vitest';
import {
  allDocuments,
  arrivalsAndDepartures,
  buildDemoDataset,
  DEMO_CANONICAL,
  documentsComplete,
} from './build';
import { containerCheckDigit } from '@marsa/core/refs';
import { minutesOf, wallClock } from './time';

const data = buildDemoDataset(43);
const engine = invoiceChecks(data, (o: AnchorOffset) => at(CANONICAL_ANCHOR, o).toISOString().slice(0, 10));
const today = (o: Parameters<typeof wallClock>[0]) => wallClock(o).day === 0 && minutesOf(o) <= 0;
const sinceWorkday = (o: Parameters<typeof wallClock>[0]) => today(o) && wallClock(o).minuteOfDay >= 7 * 60;
const isTask = (action: string) => (TASK_ACTIONS as readonly string[]).includes(action);

describe('demo dataset (09 §1.5–1.6)', () => {
  it('is deterministic for a seed', () => {
    expect(JSON.stringify(buildDemoDataset(43))).toBe(JSON.stringify(data));
  });

  it('has 142 active and 60 closed shipments with unique refs and valid container numbers', () => {
    const active = data.shipments.filter((s) => s.stage !== 'closed' && s.stage !== 'cancelled');
    expect(active).toHaveLength(142);
    expect(data.shipments.filter((s) => s.stage === 'closed')).toHaveLength(60);
    expect(new Set(data.shipments.map((s) => s.ref)).size).toBe(data.shipments.length);
    for (const c of data.shipments.flatMap((s) => s.containers)) {
      expect(Number(c.number[10]), c.number).toBe(containerCheckDigit(c.number.slice(0, 10)));
    }
    // Only the four fixed points carry a status flag.
    expect(
      data.shipments
        .filter((s) => s.statusFlag !== 'ok')
        .map((s) => s.ref)
        .sort(),
    ).toEqual(['KCS-10291', 'KCS-10318', 'KCS-10342', 'KCS-10349']);
  });

  it('hits the Shipments KPIs', () => {
    expect(arrivalsAndDepartures(data.shipments)).toEqual({
      arriving: { sea: 21, air: 14, road: 3 },
      departing: 29,
    });
    expect(documentsComplete(data.shipments).percent).toBe(91);
  });

  it('never leaves an overdue document missing on an unflagged shipment', () => {
    for (const s of data.shipments.filter((x) => x.statusFlag === 'ok')) {
      for (const r of s.requirements) {
        if (r.status === 'missing' && r.due)
          expect(minutesOf(r.due), `${s.ref} ${r.docType}`).toBeGreaterThan(0);
      }
    }
  });

  it('reads 186 documents and checks 41 invoices today', () => {
    const docsToday = allDocuments(data.shipments).filter(
      (d) => d.document.extracted && today(d.document.extracted),
    );
    expect(docsToday).toHaveLength(186);
    expect(docsToday.filter((d) => !sinceWorkday(d.document.extracted!))).toHaveLength(14);
    expect(data.invoices.filter((i) => today(i.checked))).toHaveLength(41);
  });

  it('counts 571 crew tasks since 07:00 today and 510 in the same window last Tuesday', () => {
    const tasks = data.tasks.filter((t) => isTask(t.action));
    expect(tasks.filter((t) => sinceWorkday(t.at))).toHaveLength(571);
    const lastTuesday = tasks.filter((t) => {
      const { day, minuteOfDay } = wallClock(t.at);
      return day === -7 && minuteOfDay >= 7 * 60 && minuteOfDay < 9 * 60 + 46;
    });
    expect(lastTuesday).toHaveLength(510);
    const week43 = tasks.filter((t) => wallClock(t.at).day >= -8 && wallClock(t.at).day <= -2);
    expect(week43).toHaveLength(3412);
    const perDay = [-8, -7, -6, -5, -4, -3, -2].map(
      (d) => week43.filter((t) => wallClock(t.at).day === d).length,
    );
    expect(perDay).toEqual([612, 571, 598, 640, 452, 389, 150]);
    const oc = week43.filter((t) => t.role === 'operations_coordinator').length;
    expect(oc).toBe(1840);
    // About 25,000 audit rows in all (09 §1.6).
    expect(data.tasks.length).toBeGreaterThan(22_000);
    expect(data.tasks.length).toBeLessThan(32_000);
  });

  it('has 8 of 9 hired crew members working in the last hour', () => {
    const lastHour = data.tasks.filter(
      (t) => isTask(t.action) && minutesOf(t.at) >= -60 && minutesOf(t.at) <= 0,
    );
    expect(new Set(lastHour.map((t) => t.role)).size).toBe(8);
    expect(lastHour.some((t) => t.role === 'chief_of_staff')).toBe(false);
  });

  it('decides 72 approvals today, 62 without edits (86 %), and keeps exactly 7 pending', () => {
    const decided = data.approvals.filter(
      (a) =>
        a.decided &&
        today(a.decided) &&
        ['executed', 'copied', 'rejected', 'approved', 'failed', 'executing'].includes(a.status),
    );
    expect(decided).toHaveLength(72);
    const unedited = decided.filter((a) => (a.status === 'executed' || a.status === 'copied') && !a.edited);
    expect(unedited).toHaveLength(62);
    expect(Math.round((unedited.length / decided.length) * 100)).toBe(86);
    expect(data.approvals.filter((a) => a.status === 'pending')).toHaveLength(7);
  });

  it('has 23 quote requests today: median first reply 12 min, 17 answered within 30 min', () => {
    const todays = data.quotes.filter((q) => today(q.requestReceived));
    expect(todays).toHaveLength(23);
    const sent = todays
      .filter((q) => q.sent)
      .map((q) => q.firstReplySeconds!)
      .sort((a, b) => a - b);
    expect(sent).toHaveLength(21);
    expect(sent[10]).toBe(720);
    expect(todays.filter((q) => q.sent && q.firstReplySeconds! <= 1800)).toHaveLength(17);
    for (const q of todays) if (q.sent) expect(minutesOf(q.sent)).toBeLessThanOrEqual(0);
    expect(new Set(data.quotes.map((q) => q.number)).size).toBe(data.quotes.length);
  });

  it('flags AED 3,120 on two invoices received today', () => {
    const money = data.invoices
      .filter((i) => today(i.checked))
      .flatMap((i) => engine.get(i)?.checks ?? [])
      .filter((c) => c.result === 'fail' && typeof c.details.amountAtStakeMinor === 'number')
      .reduce((sum, c) => sum + (c.details.amountAtStakeMinor as number), 0);
    expect(money).toBe(DEMO_CANONICAL.missionControl.moneyFlaggedMinor);
    const ready = data.invoices.filter((i) => i.status === 'ready_to_post');
    expect(ready).toHaveLength(14);
    expect(ready.reduce((a, i) => a + i.totalMinor, 0)).toBe(6_120_400);
  });

  it('gives every seeded invoice the status its checks give', () => {
    for (const [i, result] of engine) {
      expect([i.invoiceNumber, agrees(i.status, result.status)]).toEqual([i.invoiceNumber, true]);
    }
    const numbers = data.invoices.map((i) => `${i.supplier}|${i.invoiceNumber}`);
    expect(new Set(numbers).size).toBe(numbers.length);
  });

  it("reproduces October's invoice figures (09 §1.5)", () => {
    const october = (o: AnchorOffset | undefined) => {
      if (!o) return false;
      const { day } = wallClock(o);
      return day >= -26 && day <= 0;
    };
    const checked = data.invoices.filter((i) => october(i.checked));
    const c = DEMO_CANONICAL.invoices.month;
    expect(checked).toHaveLength(c.checked);
    expect(new Set(checked.map((i) => i.supplier)).size).toBe(c.suppliers);
    expect(data.invoices.filter((i) => october(i.posted))).toHaveLength(c.posted);
    const flagged = checked.filter((i) => flagCategory(engine.get(i)?.checks ?? []) !== null);
    const by = (k: string) => flagged.filter((i) => flagCategory(engine.get(i)!.checks) === k).length;
    expect({
      totals: by('totals'),
      vat: by('vat'),
      duplicate: by('duplicate'),
      above_quote: by('above_quote'),
    }).toEqual(c.flaggedByCategory);
    const money = moneyAtStake(flagged.flatMap((i) => engine.get(i)!.checks));
    expect(money).toEqual({ flaggedMinor: c.moneyFlaggedMinor, vatAtRiskMinor: c.vatAtRiskMinor });
    const september = data.invoices.filter((i) => {
      const { day } = wallClock(i.checked);
      return day >= -56 && day < -26;
    });
    expect(september).toHaveLength(DEMO_CANONICAL.invoices.previousMonthChecked);
  });

  it('keeps the six on-track rows as the latest activity among unflagged shipments', () => {
    const last = (refs: string[]) =>
      data.shipments
        .filter((s) => refs.includes(s.ref))
        .map((s) => Math.max(...s.events.map((e) => minutesOf(e.at))));
    const six = DEMO_CANONICAL.shipments.firstPage.slice(4);
    const sixLatest = Math.min(...last([...six]));
    const others = data.shipments
      .filter((s) => !DEMO_CANONICAL.shipments.firstPage.includes(s.ref as never) && s.stage !== 'closed')
      .map((s) => Math.max(...s.events.map((e) => minutesOf(e.at))));
    expect(Math.max(...others)).toBeLessThan(sixLatest);
  });
});

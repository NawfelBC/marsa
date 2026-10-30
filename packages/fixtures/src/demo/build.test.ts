import { TASK_ACTIONS } from '@marsa/core/rules';
import { at, CANONICAL_ANCHOR, type AnchorOffset } from '@marsa/core/anchor';
import { flagCategory, moneyAtStake } from '@marsa/core/invoices';
import { agrees, invoiceChecks } from './invoice-checks';
import { describe, expect, it } from 'vitest';
import {
  allDocuments,
  arrivalsAndDepartures,
  buildDemoDataset,
  closedWithin90,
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
    expect(data.shipments.filter(closedWithin90)).toHaveLength(60);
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

  it('has a task today from each of the 8 continuously working crew members (B107)', () => {
    const roles = new Set(data.tasks.filter((t) => isTask(t.action) && today(t.at)).map((t) => t.role));
    roles.delete('chief_of_staff');
    expect(roles.size).toBe(8);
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

describe('quote history (09 §1.5 Quotes, Reports)', () => {
  const day = (o: AnchorOffset) => wallClock(o).day;
  const oct = (o: AnchorOffset | undefined) => o !== undefined && day(o) >= -26 && day(o) <= 0;
  const sep = (o: AnchorOffset | undefined) => o !== undefined && day(o) >= -56 && day(o) < -26;
  const w43 = (o: AnchorOffset | undefined) => o !== undefined && day(o) >= -8 && day(o) <= -2;
  const median = (v: number[]) => {
    const s = [...v].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
  };
  const q = data.quotes;

  it('October: 386 requests, 34 handed to a person, median first reply 14 min; September 354', () => {
    expect(q.filter((x) => oct(x.requestReceived))).toHaveLength(386);
    expect(q.filter((x) => sep(x.requestReceived))).toHaveLength(354);
    expect(q.filter((x) => oct(x.requestReceived) && x.handedToPerson)).toHaveLength(34);
    expect(
      median(
        q.filter((x) => oct(x.sent) && x.firstReplySeconds !== undefined).map((x) => x.firstReplySeconds!),
      ),
    ).toBe(840);
    const numbers = q.map((x) => x.number);
    expect(new Set(numbers).size).toBe(numbers.length);
  });

  it('October decisions: 104 won, 41 lost (24 price, 9 transit time, 8 others), 27%; 34/22/11 by speed; 17 won after a follow-up', () => {
    const decided = q.filter((x) => ['won', 'lost', 'expired'].includes(x.status) && oct(x.outcomeAt));
    const won = decided.filter((x) => x.status === 'won');
    const lost = decided.filter((x) => x.status === 'lost');
    expect(won).toHaveLength(104);
    expect(lost).toHaveLength(41);
    expect(Math.round((won.length / decided.length) * 100)).toBe(27);
    const reasons = (r: string) => lost.filter((x) => x.outcomeReason === r).length;
    expect([reasons('price'), reasons('transit_time'), reasons('other')]).toEqual([24, 9, 8]);
    const rate = (lo: number, hi: number) => {
      const set = decided.filter((x) => (x.firstReplySeconds ?? 0) >= lo && (x.firstReplySeconds ?? 0) < hi);
      return Math.round((set.filter((x) => x.status === 'won').length / set.length) * 100);
    };
    expect([rate(0, 1800), rate(1800, 7200), rate(7200, Infinity)]).toEqual([34, 22, 11]);
    expect(won.filter((x) => (x.followupCount ?? 0) >= 1)).toHaveLength(17);
    const sepDecided = q.filter((x) => ['won', 'lost', 'expired'].includes(x.status) && sep(x.outcomeAt));
    expect(Math.round((sepDecided.filter((x) => x.status === 'won').length / sepDecided.length) * 100)).toBe(
      21,
    );
  });

  it('week 43: median 14 min, 97% answered the same day, every lingering quote followed up', () => {
    const sentIn = q.filter((x) => w43(x.sent) && x.firstReplySeconds !== undefined);
    expect(median(sentIn.map((x) => x.firstReplySeconds!))).toBe(840);
    const requests = q.filter((x) => w43(x.requestReceived));
    const sameDay = requests.filter((x) => x.sent && day(x.sent) === day(x.requestReceived)).length;
    expect(Math.round((sameDay / requests.length) * 100)).toBe(97);
    // Business days after one offset's day up to another's, as the Sales Coordinator counts them.
    const businessDays = (from: number, to: number) => {
      let n = 0;
      for (let d = from + 1; d <= to; d++) if (![0, 6].includes((((2 + d) % 7) + 7) % 7)) n++;
      return n;
    };
    const eligible = q.filter(
      (x) =>
        w43(x.sent) &&
        businessDays(day(x.sent!), -2) >= 2 &&
        (x.outcomeAt === undefined || businessDays(day(x.sent!), day(x.outcomeAt)) > 2),
    );
    expect(eligible.length).toBeGreaterThan(0);
    expect(eligible.every((x) => (x.followupCount ?? 0) >= 1)).toBe(true);
  });

  it('customers answer on working days: wins and losses before today land Monday to Friday', () => {
    const answered = q.filter(
      (x) => ['won', 'lost'].includes(x.status) && x.outcomeAt !== undefined && day(x.outcomeAt) < 0,
    );
    const weekdays = new Set(answered.map((x) => (((2 + day(x.outcomeAt!)) % 7) + 7) % 7));
    expect(weekdays.has(0) || weekdays.has(6)).toBe(false);
    // Yesterday (the seeded 07:30 brief's day) has wins.
    expect(answered.some((x) => x.status === 'won' && day(x.outcomeAt!) === -1)).toBe(true);
  });
});

describe('the brief and the weekly report (09 §1.5 Owner brief, Reports)', () => {
  it('today so far: 41 shipments moved, 3 delivered, 6 quotes won worth AED 18,400', () => {
    const moved = (stage?: string) =>
      data.shipments.filter((s) =>
        s.events.some(
          (e) => e.kind === 'stage_changed' && today(e.at) && (stage === undefined || e.toStage === stage),
        ),
      ).length;
    const t = DEMO_CANONICAL.briefToday;
    expect(moved()).toBe(t.shipmentsMoved);
    expect(moved('delivered')).toBe(t.delivered);
    const won = data.quotes.filter((q) => q.status === 'won' && q.outcomeAt && today(q.outcomeAt));
    expect(won).toHaveLength(t.quotesWon);
    expect(won.reduce((sum, q) => sum + Number(q.options[q.selectedOptionIndex ?? 0]!.totalMinor), 0)).toBe(
      t.wonValueMinor,
    );
  });

  it('week 43: 3,412 crew tasks', () => {
    const w43 = (o: AnchorOffset) => wallClock(o).day >= -8 && wallClock(o).day <= -2;
    const byAction = new Map<string, number>();
    for (const task of data.tasks.filter((x) => w43(x.at) && isTask(x.action)))
      byAction.set(task.action, (byAction.get(task.action) ?? 0) + 1);
    expect([...byAction.values()].reduce((a, b) => a + b, 0)).toBe(3412);
  });

  it('gives every email its text, and says "attached" only when a document came with it', () => {
    const emails = [
      ...data.shipments.flatMap((s) => s.messages.map((m) => ({ s, m }))),
      ...data.quotes.flatMap((q) => [q.request, ...(q.replies ?? [])].map((m) => ({ s: null, m }))),
    ];
    expect(emails.filter(({ m }) => !m.bodyText?.trim()).map(({ m }) => m.subject)).toEqual([]);
    const carried = new Set(
      data.shipments.flatMap((s) =>
        allDocuments([s]).flatMap(({ document: d }) => (d.message ? [`${s.ref}/${d.message}`] : [])),
      ),
    );
    const claims = emails.filter(({ m }) => /\battach/i.test(m.bodyText ?? ''));
    expect(claims.length).toBeGreaterThan(0);
    expect(
      claims.filter(({ s, m }) => !s || !carried.has(`${s.ref}/${m.key}`)).map(({ m }) => m.subject),
    ).toEqual([]);
  });
});

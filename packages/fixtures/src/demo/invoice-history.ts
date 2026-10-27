import type { AnchorOffset } from '@marsa/core/anchor';
import type { DemoOrganization } from './identity';
import { ALL_DEMO_ORGANIZATIONS, INVOICING_SUPPLIER_KEYS } from './organizations';
import type { Rng } from './rng';
import { minutesOf, wallClock, when } from './time';
import type { SeedInvoice, SeedInvoiceLine } from './types';

// The supplier invoices behind the Invoices screen's month figures (09 §1.5, §1.6), added to the ones
// the demo story needs (today's, the open flags, yesterday's batch):
//
// - October: 412 checked from all 63 suppliers, 389 posted (38 of them checked in late September),
//   23 flagged = 5 story invoices + 18 resolved ones built here, so that the engine's own checks give
//   9 totals · 6 VAT · 5 duplicates · 3 above quote, AED 18,640 money flagged and AED 1,412 VAT at risk.
// - September: about 380 checked and posted.
//
// Clean invoices are checked on working days and posted with the next working day's batch. Totals are
// unique per supplier, so no clean invoice looks like a duplicate of another.

export const INVOICE_HISTORY = {
  octoberChecked: 412,
  octoberPosted: 389,
  postedFromSeptember: 38,
  septemberOnly: 342,
  /** The 18 resolved October flags: arithmetic gaps, VAT at risk, duplicate totals, overcharges (AED minor). */
  totalsGapsMinor: [15_000, 30_000, 22_500, 40_000, 17_500, 35_000, 25_000],
  missingTrnSubtotalsMinor: [420_000, 520_000, 360_000],
  duplicateTotalsMinor: [125_000, 218_000, 98_000, 341_610],
  overchargesMinor: [35_000, 30_000],
} as const;

const orgs = new Map(ALL_DEMO_ORGANIZATIONS.map((o) => [o.key, o]));
/** Day of the week of a day offset at the canonical anchor (Tuesday 27 October): 0 = Sunday. */
const weekday = (day: number) => (((2 + day) % 7) + 7) % 7;
const isWorkday = (day: number) => weekday(day) !== 0 && weekday(day) !== 6;
const nextWorkday = (day: number) => {
  let d = day + 1;
  while (!isWorkday(d)) d++;
  return d;
};
const workdays = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i).filter(isWorkday);

// Day offsets at the canonical anchor (27 October): 1 October is -26, 1 September is -56.
const OCT_1 = -26;
const SEP_1 = -56;

const LINES: Record<string, Array<[string, string]>> = {
  trucking: [
    ['Haulage Jebel Ali → Al Quoz', 'TRANSPORT_LOCAL'],
    ['Container delivery to customer warehouse', 'TRANSPORT_LOCAL'],
    ['Waiting time at port', 'WAITING'],
  ],
  customs: [
    ['Customs clearance', 'CUSTOMS_CLEARANCE'],
    ['Inspection attendance', 'INSPECTION'],
  ],
  warehouse: [
    ['Warehouse handling', 'WAREHOUSE'],
    ['Storage', 'STORAGE'],
  ],
  handling: [
    ['Port gate pass', 'PORT_FEES'],
    ['Cargo handling', 'WAREHOUSE'],
  ],
  services: [
    ['Port gate pass', 'PORT_FEES'],
    ['Inspection attendance', 'INSPECTION'],
    ['Storage', 'STORAGE'],
  ],
  overseas: [
    ['Origin handling', 'ORIGIN_HANDLING'],
    ['Documentation', 'DOC'],
  ],
};

function linesFor(org: DemoOrganization): Array<[string, string]> {
  if (org.country !== 'AE') return LINES.overseas!;
  const tag = org.tags?.find((t) => LINES[t]);
  return tag ? LINES[tag]! : LINES.services!;
}

const initials = (name: string) =>
  name
    .replace(/[^A-Za-z ]/g, '')
    .split(' ')
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase())
    .join('')
    .slice(0, 3);

/** Seconds-free time on a working day between 07:30 and 17:30. */
const timeOn = (rng: Rng, day: number): AnchorOffset =>
  when(day, `${String(rng.int(7, 16)).padStart(2, '0')}:${String(rng.int(30, 59)).padStart(2, '0')}`);

/** A subtotal whose 5% VAT (rounded) brings the invoice to exactly `total`. */
function subtotalFor(total: number): number {
  const guess = Math.round(total / 1.05);
  for (const s of [guess, guess - 1, guess + 1, guess - 2, guess + 2]) {
    if (s + Math.round(s * 0.05) === total) return s;
  }
  throw new Error(`No subtotal gives ${total} with 5% VAT`);
}

export function invoiceHistory(rng: Rng, fixed: SeedInvoice[], shipmentRefs: string[]): SeedInvoice[] {
  const out: SeedInvoice[] = [];
  const totals = new Set(fixed.map((i) => `${i.supplier}|${i.totalMinor}`));
  const sequence = new Map<string, number>();
  const numberFor = (supplier: string) => {
    const n = (sequence.get(supplier) ?? rng.int(200, 800)) + 1;
    sequence.set(supplier, n);
    return `${initials(orgs.get(supplier)!.name)}-26${String(n).padStart(4, '0')}`;
  };
  const uniqueTotal = (supplier: string, make: () => number) => {
    for (;;) {
      const total = make();
      if (!totals.has(`${supplier}|${total}`)) {
        totals.add(`${supplier}|${total}`);
        return total;
      }
    }
  };

  /** One invoice, its lines from the supplier's usual charges; VAT on UAE suppliers' lines. */
  const invoice = (
    supplier: string,
    checked: AnchorOffset,
    status: SeedInvoice['status'],
    lines: SeedInvoiceLine[],
    extra: Partial<SeedInvoice> = {},
  ): SeedInvoice => {
    const org = orgs.get(supplier)!;
    const subtotal = lines.reduce((s, l) => s + l.amountMinor, 0);
    const vat = lines.reduce(
      (s, l) => s + (l.vatRate ? Math.round((l.amountMinor * l.vatRate) / 100) : 0),
      0,
    );
    const { day } = wallClock(checked);
    return {
      invoiceNumber: numberFor(supplier),
      supplier,
      currency: 'AED',
      subtotalMinor: subtotal,
      vatMinor: vat,
      totalMinor: subtotal + vat,
      lines,
      supplierTrn: org.trn ?? null,
      shipment: rng.pick(shipmentRefs),
      status,
      received: { minutes: minutesOf(checked) - 2 },
      checked,
      invoiceDate: when(day - rng.int(1, 4), '12:00'),
      dueDays: 30,
      ...extra,
    };
  };
  const line = (
    description: string,
    chargeCode: string | null,
    amountMinor: number,
    vatRate: number | null,
  ) => ({
    description,
    quantity: 1,
    unitPriceMinor: amountMinor,
    amountMinor,
    vatRate,
    chargeCode,
  });
  const usualLine = (org: DemoOrganization, amountMinor: number) => {
    const [description, code] = rng.pick(linesFor(org));
    return line(description, code, amountMinor, org.country === 'AE' ? 5 : null);
  };

  /** A clean invoice checked on `day` and posted with the next working day's batch (or on `postedDay`). */
  const clean = (supplier: string, day: number, postedDay = nextWorkday(day)) => {
    const org = orgs.get(supplier)!;
    const checked = timeOn(rng, day);
    // One or two lines; the total (with VAT) unique for the supplier.
    let lines: SeedInvoiceLine[] = [];
    uniqueTotal(supplier, () => {
      const count = rng.chance(0.4) ? 2 : 1;
      lines = Array.from({ length: count }, () =>
        usualLine(org, rng.int(25, 900) * 1000 + rng.pick([0, 500])),
      );
      return lines.reduce(
        (s, l) => s + l.amountMinor + (l.vatRate ? Math.round((l.amountMinor * l.vatRate) / 100) : 0),
        0,
      );
    });
    return invoice(supplier, checked, 'posted', lines, { posted: when(postedDay, '09:20') });
  };

  // Clean October suppliers: every supplier able to issue a clean invoice appears at least once.
  const canIssueClean = INVOICING_SUPPLIER_KEYS.filter((k) => {
    const o = orgs.get(k)!;
    return o.country !== 'AE' || Boolean(o.trn);
  });
  const local = canIssueClean.filter((k) => orgs.get(k)!.country === 'AE');
  const overseas = canIssueClean.filter((k) => orgs.get(k)!.country !== 'AE');
  const pickSupplier = () => (rng.chance(0.8) ? rng.pick(local) : rng.pick(overseas));

  // ---- October: the 18 resolved flags (checked on working days 1–20 October) ----
  const flagDays = workdays(OCT_1, OCT_1 + 19);
  const flagged = (supplier: string, lines: SeedInvoiceLine[], extra: Partial<SeedInvoice>, reason: string) =>
    invoice(supplier, timeOn(rng, rng.pick(flagDays)), 'rejected', lines, {
      rejectedReason: reason,
      ...extra,
    });
  const truckers = local.filter((k) => orgs.get(k)!.tags?.includes('trucking'));

  // Totals: printed total = lines + VAT + the gap.
  for (const gap of INVOICE_HISTORY.totalsGapsMinor) {
    const supplier = rng.pick(truckers);
    const lines = [line('Haulage Jebel Ali → Al Quoz', 'TRANSPORT_LOCAL', rng.int(20, 60) * 10_000, 5)];
    const total = uniqueTotal(
      supplier,
      () => lines[0]!.amountMinor + Math.round(lines[0]!.amountMinor / 20) + gap,
    );
    out.push(
      flagged(
        supplier,
        lines,
        { totalMinor: total },
        'Total did not match the lines: corrected invoice requested',
      ),
    );
  }
  // VAT: three tax invoices without the supplier's TRN (two from suppliers with none on file).
  const missingTrn = ['al_sahra', 'desert_logistics', rng.pick(local)];
  INVOICE_HISTORY.missingTrnSubtotalsMinor.forEach((amount, i) => {
    const supplier = missingTrn[i]!;
    uniqueTotal(supplier, () => amount + Math.round(amount * 0.05));
    out.push(
      flagged(
        supplier,
        [line('Container delivery to customer warehouse', 'TRANSPORT_LOCAL', amount, 5)],
        { supplierTrn: null },
        'Tax invoice without a TRN: asked for a valid tax invoice',
      ),
    );
  });
  // VAT 5% on a zero-rated delivery order fee (AED 300 at risk).
  uniqueTotal('emirates_port', () => 630_000);
  out.push(
    flagged(
      'emirates_port',
      [line('Delivery order fee', 'DO', 600_000, 5)],
      {},
      'VAT charged on a zero-rated fee: credit note requested',
    ),
  );
  // VAT printed only in the total, AED 532 instead of AED 300 (AED 232 at risk).
  {
    const supplier = rng.pick(truckers);
    const lines = [line('Haulage Jebel Ali → Al Quoz', 'TRANSPORT_LOCAL', 600_000, null)];
    const total = uniqueTotal(supplier, () => 653_200);
    out.push(
      flagged(
        supplier,
        lines,
        { vatMinor: 53_200, totalMinor: total },
        'VAT should be AED 300: corrected invoice requested',
      ),
    );
  }
  // Duplicates: a re-issued copy of an invoice posted a few days earlier (new number, same total).
  INVOICE_HISTORY.duplicateTotalsMinor.forEach((total) => {
    const supplier = rng.pick(local);
    if (totals.has(`${supplier}|${total}`)) throw new Error('Duplicate total already used');
    totals.add(`${supplier}|${total}`);
    // The AED 3,416.10 copy arrives yesterday (Monday) and is closed the same day: the seeded 07:30 brief's
    // "flagged" line, outside week 43's money caught. The draw stays so the other amounts don't move.
    const drawn = rng.pick(workdays(OCT_1, OCT_1 + 14));
    const day = total === 341_610 ? -5 : drawn;
    const subtotal = subtotalFor(total);
    const [description, code] = linesFor(orgs.get(supplier)!)[0]!;
    const lines = [line(description, code, subtotal, 5)];
    const twin = invoice(supplier, timeOn(rng, day), 'posted', lines, {
      posted: when(nextWorkday(day), '09:20'),
    });
    const copyDay = nextWorkday(nextWorkday(day));
    out.push(twin);
    out.push(
      invoice(supplier, timeOn(rng, copyDay), 'rejected', lines, {
        // Sent again as a "new" invoice: the same total, a number one character away.
        invoiceNumber: `${twin.invoiceNumber}A`,
        invoiceDate: { minutes: minutesOf(twin.invoiceDate) + 1440 * rng.int(1, 2) },
        rejectedReason: `Already posted as ${twin.invoiceNumber}`,
      }),
    );
  });
  // Above the quote: the quoted cost given with the invoice (local haulage AED 350 over; origin handling AED 300 over).
  {
    const supplier = rng.pick(truckers);
    uniqueTotal(supplier, () => 246_750);
    out.push(
      flagged(
        supplier,
        [line('Haulage Jebel Ali → Al Quoz', 'TRANSPORT_LOCAL', 235_000, 5)],
        {
          expected: [
            {
              chargeCode: 'TRANSPORT_LOCAL',
              description: 'Haulage Jebel Ali → Al Quoz',
              amountMinor: 200_000,
              currency: 'AED',
            },
          ],
        },
        'AED 350 above the quoted cost: credit note received',
      ),
    );
    const agent = rng.pick(overseas);
    uniqueTotal(agent, () => 430_000);
    out.push(
      flagged(
        agent,
        [line('Origin handling', 'ORIGIN_HANDLING', 430_000, null)],
        {
          expected: [
            {
              chargeCode: 'ORIGIN_HANDLING',
              description: 'Origin handling',
              amountMinor: 400_000,
              currency: 'AED',
            },
          ],
        },
        'AED 300 above the agreed rate: partner asked to re-issue',
      ),
    );
  }

  // The resolved flags were settled in week 43 (the report's AED 6,910 caught before payment), except the
  // AED 3,416.10 duplicate, checked and closed yesterday, after its last check of the day.
  const settledDays = workdays(-8, -4);
  out
    .filter((i) => i.status === 'rejected')
    .forEach((inv, n) => {
      if (inv.totalMinor === 341_610) {
        inv.resolved = when(wallClock(inv.checked).day, '17:30');
        return;
      }
      const day = settledDays[n % settledDays.length]!;
      inv.resolved = when(Math.max(day, wallClock(inv.checked).day), '15:00');
    });

  // ---- October: clean invoices checked 1–23 October, posted by the 26th ----
  const octoberChecked = (list: SeedInvoice[]) =>
    list.filter((i) => {
      const { day } = wallClock(i.checked);
      return day >= OCT_1 && day <= 0;
    }).length;
  const cleanOctober = INVOICE_HISTORY.octoberChecked - octoberChecked(fixed) - octoberChecked(out);
  const octDays = workdays(OCT_1, -4);
  const shuffled = rng.shuffle(canIssueClean);
  for (let i = 0; i < cleanOctober; i++) {
    const supplier = i < shuffled.length ? shuffled[i]! : pickSupplier();
    out.push(clean(supplier, octDays[i % octDays.length]!));
  }

  // ---- September: checked and posted in September, then 38 checked on the 29th and 30th and posted
  // on 1 October, after the September close ----
  const lateSeptember = workdays(OCT_1 - 2, OCT_1 - 1);
  for (let i = 0; i < INVOICE_HISTORY.postedFromSeptember; i++) {
    out.push(clean(pickSupplier(), lateSeptember[i % lateSeptember.length]!, OCT_1));
  }
  const septDays = workdays(SEP_1, OCT_1 - 3);
  for (let i = 0; i < INVOICE_HISTORY.septemberOnly; i++) {
    out.push(clean(pickSupplier(), septDays[i % septDays.length]!));
  }
  return out;
}

import { rng } from './data';
import type { Expectation } from './expected';

// Synthetic supplier invoices (09-demo §2): the demo set with its exact numbers, and generated others
// (UAE tax invoices with TRN, foreign partners in USD/EUR without VAT, Arabic tax invoices, a credit
// note, a proforma), each with known expected values. Amounts are in major units here; the seed turns
// them into minor units.

export interface InvoiceSupplier {
  name: string;
  address: string;
  country: string;
  trn: string | null;
  email: string;
}

export interface SupplierInvoiceLine {
  description: string;
  quantity: number;
  /** "h" for hours; null for plain counts. */
  unit: string | null;
  unitPrice: number;
  amount: number;
  /** Percent as printed (5 means 5%); null when the invoice shows no VAT per line. */
  vatRate: number | null;
  vatAmount: number | null;
}

export interface SupplierInvoiceDoc {
  kind: 'supplier_invoice';
  id: string;
  layout: 0 | 1 | 2;
  language: 'en' | 'ar';
  degraded?: 'skew' | 'noise';
  documentKind: 'invoice' | 'credit_note' | 'proforma';
  supplier: InvoiceSupplier;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate: string | null;
  currency: string;
  lines: SupplierInvoiceLine[];
  subtotal: number;
  vatTotal: number;
  /** As printed: INV-20931 prints a total AED 2,150 above its lines and VAT. */
  total: number;
  /** Shipment references printed on the invoice (job ref, container, B/L). */
  references: Array<{ kind: 'job_ref' | 'container' | 'mbl' | 'awb'; value: string }>;
  bankDetails: boolean;
}

export const BILL_TO = {
  name: 'Khaleej Cargo Services LLC',
  address: 'Office 1204, Al Quoz Business Centre, Dubai',
  trn: '100398765400003',
};

export const DEMO_SUPPLIERS = {
  gulf_line: {
    name: 'Gulf Line Haulage',
    address: 'Warehouse 7, Al Quoz Industrial Area 3, Dubai',
    country: 'AE',
    trn: '100234567800003',
    email: 'billing@gulflinehaulage.ae',
  },
  desert_logistics: {
    name: 'Desert Logistics',
    address: 'Plot 42, Dubai Investments Park, Dubai',
    country: 'AE',
    trn: null,
    email: 'accounts@desertlogistics.ae',
  },
  emirates_port: {
    name: 'Emirates Port Services',
    address: 'Gate 5, Jebel Ali Port, Dubai',
    country: 'AE',
    trn: '100456789100003',
    email: 'invoices@emiratesportservices.ae',
  },
  sino_bridge: {
    name: 'Sino Bridge Logistics',
    address: '18F Ocean Tower, 550 Yan An East Road, Shanghai',
    country: 'CN',
    trn: null,
    email: 'ops@sinobridge.cn',
  },
  msc_gulf: {
    name: 'MSC Gulf',
    address: 'Jebel Ali Free Zone, LOB 15, Dubai',
    country: 'AE',
    trn: '100567891200003',
    email: 'ar@mscgulf.example',
  },
} satisfies Record<string, InvoiceSupplier>;

const round2 = (n: number) => Math.round(n * 100) / 100;

function line(
  description: string,
  quantity: number,
  unitPrice: number,
  vatRate: number | null,
  unit: string | null = null,
): SupplierInvoiceLine {
  const amount = round2(quantity * unitPrice);
  return {
    description,
    quantity,
    unit,
    unitPrice,
    amount,
    vatRate,
    vatAmount: vatRate === null ? null : round2((amount * vatRate) / 100),
  };
}

function totals(lines: SupplierInvoiceLine[]) {
  const subtotal = round2(lines.reduce((s, l) => s + l.amount, 0));
  const vatTotal = round2(lines.reduce((s, l) => s + (l.vatAmount ?? 0), 0));
  return { subtotal, vatTotal, total: round2(subtotal + vatTotal) };
}

function invoice(
  over: Omit<SupplierInvoiceDoc, 'kind' | 'subtotal' | 'vatTotal' | 'total'> &
    Partial<Pick<SupplierInvoiceDoc, 'total'>>,
): SupplierInvoiceDoc {
  const t = totals(over.lines);
  return { kind: 'supplier_invoice', ...t, ...over, total: over.total ?? t.total };
}

/** The demo's invoices with the numbers 09-demo §1.6 and §2 give. */
export const DEMO_INVOICES = {
  inv20931: invoice({
    id: 'inv-20931',
    layout: 0,
    language: 'en',
    documentKind: 'invoice',
    supplier: DEMO_SUPPLIERS.gulf_line,
    invoiceNumber: 'INV-20931',
    invoiceDate: '2026-10-26',
    dueDate: '2026-11-26',
    currency: 'AED',
    lines: [
      line('Haulage Jebel Ali → Al Quoz', 2, 1_200, 5),
      line('Waiting time at port', 4, 150, 5, 'h'),
      line('Port gate pass', 2, 85, 5),
    ],
    // Printed total: lines 3,170.00 + VAT 158.50 = 3,328.50, but the invoice says 5,478.50.
    total: 5_478.5,
    references: [{ kind: 'job_ref', value: 'KCS-10305' }],
    bankDetails: true,
  }),
  inv5521: invoice({
    id: 'inv-5521',
    layout: 1,
    language: 'en',
    documentKind: 'invoice',
    supplier: DEMO_SUPPLIERS.desert_logistics,
    invoiceNumber: 'INV-5521',
    invoiceDate: '2026-10-25',
    dueDate: '2026-12-09',
    currency: 'AED',
    lines: [line('Warehouse handling', 1, 4_600, 5)],
    references: [],
    bankDetails: true,
  }),
  inv3307: invoice({
    id: 'inv-3307',
    layout: 0,
    language: 'en',
    documentKind: 'invoice',
    supplier: DEMO_SUPPLIERS.emirates_port,
    invoiceNumber: 'INV-3307',
    invoiceDate: '2026-10-26',
    dueDate: '2026-11-25',
    currency: 'AED',
    lines: [
      line('Delivery order fee', 1, 450, 0),
      line('Delivery order extension', 1, 970, 0),
      line('Delivery order extension', 1, 970, 0),
      line('Documentation fee', 1, 200, 0),
    ],
    references: [],
    bankDetails: true,
  }),
  inv77310: invoice({
    id: 'inv-77310',
    layout: 2,
    language: 'en',
    documentKind: 'invoice',
    supplier: DEMO_SUPPLIERS.sino_bridge,
    invoiceNumber: 'INV-77310',
    invoiceDate: '2026-10-14',
    dueDate: '2026-11-13',
    currency: 'USD',
    lines: [
      line('Origin handling and export customs, Shanghai', 1, 860, null),
      line('Documentation and telex release', 1, 380, null),
    ],
    references: [],
    bankDetails: true,
  }),
  inv77318: invoice({
    id: 'inv-77318',
    layout: 2,
    language: 'en',
    documentKind: 'invoice',
    supplier: DEMO_SUPPLIERS.sino_bridge,
    invoiceNumber: 'INV-77318',
    invoiceDate: '2026-10-15',
    dueDate: '2026-11-14',
    currency: 'USD',
    lines: [
      line('Origin handling and export customs, Shanghai', 1, 860, null),
      line('Documentation and telex release', 1, 380, null),
    ],
    references: [],
    bankDetails: true,
  }),
  aejea55120: invoice({
    id: 'aejea-55120',
    layout: 1,
    language: 'en',
    documentKind: 'invoice',
    supplier: DEMO_SUPPLIERS.msc_gulf,
    invoiceNumber: 'AEJEA-55120',
    invoiceDate: '2026-10-22',
    dueDate: '2026-11-21',
    currency: 'AED',
    lines: [
      line('Ocean freight', 1, 7_270, 0),
      line('Terminal handling charge 40ft', 2, 950, 0),
      line('Delivery order fee', 1, 450, 0),
      line('Documentation fee', 1, 200, 0),
    ],
    references: [],
    bankDetails: false,
  }),
};

// ---------- Generated others ----------

const AE_SUPPLIERS: InvoiceSupplier[] = [
  {
    name: 'Al Sahraa Transport LLC',
    address: 'Ras Al Khor Industrial 2, Dubai',
    country: 'AE',
    trn: '100345678900003',
    email: 'billing@alsahraa.ae',
  },
  {
    name: 'Jebel Ali Customs Brokers',
    address: 'Office 12, Customs Building, Jebel Ali',
    country: 'AE',
    trn: '100112233400003',
    email: 'accounts@jacb.ae',
  },
  {
    name: 'Blue Wave Container Services',
    address: 'Plot 9, Mina Rashid, Dubai',
    country: 'AE',
    trn: '100778899000003',
    email: 'ar@bluewave.ae',
  },
  {
    name: 'Falcon Air Handling FZE',
    address: 'Dubai World Central, Logistics District',
    country: 'AE',
    trn: '100665544300003',
    email: 'invoices@falconair.ae',
  },
];
const FOREIGN_SUPPLIERS: Array<InvoiceSupplier & { currency: string }> = [
  {
    name: 'Hanseatic Forwarding GmbH',
    address: 'Am Sandtorkai 41, Hamburg',
    country: 'DE',
    trn: null,
    email: 'billing@hanseatic.example',
    currency: 'EUR',
  },
  {
    name: 'Mumbai Cargo Movers Pvt Ltd',
    address: 'Andheri East, Mumbai',
    country: 'IN',
    trn: null,
    email: 'accounts@mcm.example',
    currency: 'USD',
  },
  {
    name: 'Ningbo Ocean Link Co., Ltd.',
    address: '66 Zhongshan West Road, Ningbo',
    country: 'CN',
    trn: null,
    email: 'ar@oceanlink.example',
    currency: 'USD',
  },
];
const AE_SERVICES: Array<[string, number, number, string | null]> = [
  ['Local delivery Jebel Ali → Dubai', 600, 5, null],
  ['Terminal handling charge 20ft', 650, 0, null],
  ['Customs clearance service', 350, 5, null],
  ['Customs declaration fee', 120, 0, null],
  ['Container inspection handling', 300, 5, null],
  ['Airport handling', 0.35, 0, 'kg'],
  ['Storage after free time', 85, 5, 'day'],
  ['Forklift and labour', 180, 5, 'h'],
];
const FOREIGN_SERVICES: Array<[string, number]> = [
  ['Origin handling', 420],
  ['Export customs clearance', 180],
  ['Pick-up from factory', 260],
  ['Documentation fee', 75],
  ['Ocean freight Hamburg → Jebel Ali', 1_850],
];

function generated(
  seed: number,
  kind: 'ae' | 'foreign' | 'ar' | 'credit' | 'proforma',
  degraded?: 'skew' | 'noise',
): SupplierInvoiceDoc {
  const r = rng(seed);
  const month = 9 + r.int(0, 1);
  const day = r.int(1, 28);
  const date = `2026-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const due = `2026-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const lineCount = r.int(1, 4);
  if (kind === 'foreign') {
    const s = r.pick(FOREIGN_SUPPLIERS);
    const lines = Array.from({ length: lineCount }, () => {
      const [d, p] = r.pick(FOREIGN_SERVICES);
      return line(d, r.int(1, 3), p, null);
    });
    return invoice({
      id: `inv-f-${seed}`,
      layout: 2,
      language: 'en',
      degraded,
      documentKind: 'invoice',
      supplier: s,
      invoiceNumber: `${s.name.slice(0, 2).toUpperCase()}/${r.int(2026, 2026)}/${r.int(1000, 9999)}`,
      invoiceDate: date,
      dueDate: due,
      currency: s.currency,
      lines,
      references: [{ kind: 'job_ref', value: `KCS-${r.int(10200, 10399)}` }],
      bankDetails: true,
    });
  }
  const s = r.pick(AE_SUPPLIERS);
  const lines = Array.from({ length: lineCount }, () => {
    const [d, p, vat, unit] = r.pick(AE_SERVICES);
    const qty = unit === 'kg' ? r.int(80, 900) : r.int(1, 6);
    return line(d, qty, p, vat, unit);
  });
  const sign = kind === 'credit' ? -1 : 1;
  const signed = lines.map((l) => ({
    ...l,
    unitPrice: l.unitPrice,
    amount: round2(sign * l.amount),
    vatAmount: l.vatAmount === null ? null : round2(sign * l.vatAmount),
  }));
  return invoice({
    id: `inv-${kind}-${seed}`,
    layout: kind === 'ar' ? 0 : ((seed % 2) as 0 | 1),
    language: kind === 'ar' ? 'ar' : 'en',
    degraded,
    documentKind: kind === 'credit' ? 'credit_note' : kind === 'proforma' ? 'proforma' : 'invoice',
    supplier: s,
    invoiceNumber:
      kind === 'credit' ? `CN-${r.int(100, 999)}` : `${r.pick(['INV', 'TI', 'SI'])}-${r.int(10000, 99999)}`,
    invoiceDate: date,
    dueDate: kind === 'proforma' ? null : due,
    currency: 'AED',
    lines: signed,
    references: r.next() < 0.6 ? [{ kind: 'job_ref', value: `KCS-${r.int(10200, 10399)}` }] : [],
    bankDetails: true,
  });
}

/** The `invoice.extract` golden set: 30 cases (10-testing §4.1). */
export function invoiceGoldenSet(): SupplierInvoiceDoc[] {
  return [
    ...Object.values(DEMO_INVOICES),
    ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((i) =>
      generated(800 + i, 'ae', i === 4 ? 'skew' : i === 9 ? 'noise' : undefined),
    ),
    ...[1, 2, 3, 4, 5, 6].map((i) => generated(850 + i, 'foreign', i === 3 ? 'noise' : undefined)),
    ...[1, 2, 3].map((i) => generated(870 + i, 'ar')),
    generated(880, 'credit'),
    generated(881, 'proforma'),
    generated(882, 'ae'),
  ];
}

// ---------- Rendering ----------

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const money = (n: number) =>
  n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const ar = (s: string) => s.replace(/\d/g, (d) => ARABIC_DIGITS[Number(d)]!);
const dmy = (iso: string) => iso.split('-').reverse().join('/');

const CSS = `
  * { box-sizing: border-box; }
  body { font-family: Helvetica, Arial, sans-serif; font-size: 10.5px; color: #111; margin: 0; padding: 28px 32px; }
  h1 { font-size: 20px; margin: 0; letter-spacing: 0.05em; }
  table { border-collapse: collapse; width: 100%; margin-top: 12px; }
  td, th { border: 1px solid #444; padding: 5px 6px; text-align: left; vertical-align: top; }
  th { background: #eee; font-size: 9.5px; text-transform: uppercase; }
  .r { text-align: right; }
  .muted { color: #555; }
  .head { display: flex; justify-content: space-between; gap: 24px; }
  .box { border: 1px solid #444; padding: 8px; margin-top: 12px; }
`;

const qty = (l: SupplierInvoiceLine) => `${l.quantity}${l.unit ? ` ${l.unit}` : ''}`;

export function renderInvoiceHtml(d: SupplierInvoiceDoc): string {
  const title =
    d.documentKind === 'credit_note'
      ? 'CREDIT NOTE'
      : d.documentKind === 'proforma'
        ? 'PROFORMA INVOICE'
        : d.supplier.trn || d.supplier.country === 'AE'
          ? 'TAX INVOICE'
          : 'INVOICE';
  const refs = d.references
    .map((r) => `${r.kind === 'job_ref' ? 'Your ref' : r.kind.toUpperCase()}: ${esc(r.value)}`)
    .join(' · ');
  const bank = d.bankDetails
    ? `<div class="box muted">Bank: Emirates NBD · IBAN AE07 0331 2345 6789 0123 456 · Account name: ${esc(d.supplier.name)}</div>`
    : '';
  if (d.language === 'ar') {
    const rows = d.lines
      .map(
        (l) =>
          `<tr><td>${esc(l.description)}</td><td>${ar(qty(l))}</td><td>${ar(money(l.unitPrice))}</td><td>${ar(money(l.amount))}</td><td>${ar(String(l.vatRate ?? 0))}٪</td><td>${ar(money(l.vatAmount ?? 0))}</td></tr>`,
      )
      .join('');
    return `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><style>${CSS} body { font-family: "Geeza Pro", "Noto Naskh Arabic", Arial, sans-serif; font-size: 12px; } th, td { text-align: right; }</style></head><body>
      <div class="head"><div><h1>فاتورة ضريبية</h1><div class="muted">TAX INVOICE</div></div><div><strong>${esc(d.supplier.name)}</strong><br>${esc(d.supplier.address)}<br>الرقم الضريبي: ${ar(d.supplier.trn ?? '')}</div></div>
      <div class="box">رقم الفاتورة: ${esc(d.invoiceNumber)} · التاريخ: ${ar(dmy(d.invoiceDate))}${d.dueDate ? ` · تاريخ الاستحقاق: ${ar(dmy(d.dueDate))}` : ''} · العملة: ${d.currency}<br>إلى: ${esc(BILL_TO.name)} · الرقم الضريبي: ${ar(BILL_TO.trn)}${refs ? `<br>${esc(refs)}` : ''}</div>
      <table><tr><th>الوصف</th><th>الكمية</th><th>سعر الوحدة</th><th>المبلغ</th><th>الضريبة</th><th>قيمة الضريبة</th></tr>${rows}
      <tr><td colspan="3">المجموع الفرعي</td><td colspan="3">${ar(money(d.subtotal))}</td></tr>
      <tr><td colspan="3">ضريبة القيمة المضافة</td><td colspan="3">${ar(money(d.vatTotal))}</td></tr>
      <tr><td colspan="3"><strong>الإجمالي</strong></td><td colspan="3"><strong>${ar(money(d.total))} ${d.currency}</strong></td></tr></table>${bank}</body></html>`;
  }
  const head = `<div class="head"><div><h1>${title}</h1><div class="muted">${esc(d.supplier.name)}<br>${esc(d.supplier.address)}${d.supplier.trn ? `<br>TRN ${d.supplier.trn}` : ''}<br>${esc(d.supplier.email)}</div></div>
    <div class="r">Invoice no. <strong>${esc(d.invoiceNumber)}</strong><br>Date ${d.layout === 2 ? d.invoiceDate : dmy(d.invoiceDate)}${d.dueDate ? `<br>Due ${d.layout === 2 ? d.dueDate : dmy(d.dueDate)}` : ''}<br>Currency ${d.currency}</div></div>
    <div class="box"><strong>Bill to:</strong> ${esc(BILL_TO.name)}, ${esc(BILL_TO.address)}${d.supplier.country === 'AE' ? ` · TRN ${BILL_TO.trn}` : ''}${refs ? `<br>${esc(refs)}` : ''}</div>`;
  const perLineVat = d.layout === 0;
  const rows = d.lines
    .map(
      (l) =>
        `<tr><td>${esc(l.description)}</td><td class="r">${qty(l)}</td><td class="r">${money(l.unitPrice)}</td><td class="r">${money(l.amount)}</td>${perLineVat ? `<td class="r">${l.vatRate ?? 0}%</td><td class="r">${money(l.vatAmount ?? 0)}</td>` : ''}</tr>`,
    )
    .join('');
  const span = perLineVat ? 5 : 3;
  const vatRow =
    d.layout === 2 && d.vatTotal === 0
      ? ''
      : `<tr><td colspan="${span}" class="r">VAT${perLineVat ? '' : ' 5%'}</td><td class="r">${money(d.vatTotal)}</td></tr>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>${CSS}</style></head><body>${head}
    <table><tr><th>Description</th><th class="r">Qty</th><th class="r">Unit price</th><th class="r">Amount</th>${perLineVat ? '<th class="r">VAT %</th><th class="r">VAT</th>' : ''}</tr>${rows}
    <tr><td colspan="${span}" class="r">Subtotal</td><td class="r">${money(d.subtotal)}</td></tr>${vatRow}
    <tr><td colspan="${span}" class="r"><strong>TOTAL ${d.currency}</strong></td><td class="r"><strong>${money(d.total)}</strong></td></tr></table>
    ${bank}<p class="muted">${d.documentKind === 'proforma' ? 'This is a proforma invoice and not a demand for payment.' : 'Payment within the due date. Thank you for your business.'}</p></body></html>`;
}

// ---------- Expectations and extraction ----------

const crit = (
  value: unknown,
  scorer: Expectation['scorer'],
  tolerance?: Expectation['tolerance'],
): Expectation => ({ value, scorer, critical: true, ...(tolerance ? { tolerance } : {}) });
const field = (value: unknown, scorer: Expectation['scorer']): Expectation => ({ value, scorer });
const cents = { absolute: 0.01 };

export function expectedInvoiceFields(d: SupplierInvoiceDoc): Record<string, Expectation> {
  return {
    'invoiceNumber.value': crit(d.invoiceNumber, 'normalizedId'),
    'supplierTrn.value': crit(d.supplier.trn, 'normalizedId'),
    'currency.value': crit(d.currency, 'exact'),
    'total.value': crit(d.total, 'numeric', cents),
    // A foreign partner's invoice prints no VAT line at all: nothing to read (null), not 0.
    'vatTotal.value': crit(d.layout === 2 && d.vatTotal === 0 ? null : d.vatTotal, 'numeric', cents),
    'subtotal.value': crit(d.subtotal, 'numeric', cents),
    'lines.*.amount.value': crit(
      d.lines.map((l) => l.amount),
      'setMatch',
    ),
    'invoiceDate.value': crit(d.invoiceDate, 'exact'),
    'supplierName.value': field(d.supplier.name, 'fuzzyText'),
    'documentKind.value': field(d.documentKind, 'exact'),
  };
}

type F = { value: unknown; confidence: number; source: { quote: string | null; page: number | null } };

/** What a careful reader returns, with quotes from the PDF's own text (the demo seed uses it). */
export function invoiceExtractionOf(d: SupplierInvoiceDoc, pageText: string) {
  const pieces = pageText
    .split(/\n|\s{3,}/)
    .map((t) => t.trim())
    .filter(Boolean);
  const f = (value: unknown, ...hints: string[]): F => {
    if (value === null || value === undefined)
      return { value: null, confidence: 1, source: { quote: null, page: null } };
    const forms = typeof value === 'number' ? [money(Math.abs(value)), String(value)] : [String(value)];
    const hit =
      pieces.find(
        (p) => forms.some((x) => p.includes(x)) && hints.some((h) => p.toUpperCase().includes(h)),
      ) ?? pieces.find((p) => forms.some((x) => p.includes(x)));
    return { value, confidence: 0.97, source: { quote: hit ?? null, page: 1 } };
  };
  return {
    supplierName: f(d.supplier.name),
    supplierTrn: f(d.supplier.trn, 'TRN'),
    supplierAddress: f(d.supplier.address),
    matchedSupplierId: null,
    isTaxInvoice: {
      value: Boolean(d.supplier.trn),
      confidence: 0.97,
      source: { quote: d.supplier.trn ? 'TAX INVOICE' : null, page: 1 },
    },
    documentKind: f(d.documentKind),
    invoiceNumber: f(d.invoiceNumber),
    invoiceDate: f(d.invoiceDate),
    dueDate: f(d.dueDate),
    currency: f(d.currency, 'CURRENCY'),
    lines: d.lines.map((l) => ({
      description: f(l.description),
      quantity: f(l.quantity),
      unitPrice: f(l.unitPrice),
      amount: f(l.amount),
      vatRate: f(l.vatRate),
      vatAmount: f(l.vatAmount),
      shipmentRefs: [],
    })),
    subtotal: f(d.subtotal, 'SUBTOTAL'),
    vatTotal: f(d.vatTotal, 'VAT'),
    total: f(d.total, 'TOTAL'),
    shipmentReferences: d.references.map((r) => ({ kind: r.kind, value: f(r.value) })),
    bankDetailsPresent: {
      value: d.bankDetails,
      confidence: 0.97,
      source: { quote: d.bankDetails ? 'IBAN' : null, page: 1 },
    },
    notes: null,
  };
}

/** Demo scenario 2 (09 §3.3): Gulf Line Haulage's next invoice, printed AED 450 above its lines and VAT. */
export const SCENARIO_INVOICES = {
  inv20977: invoice({
    id: 'inv-20977',
    layout: 0,
    language: 'en',
    documentKind: 'invoice',
    supplier: DEMO_SUPPLIERS.gulf_line,
    invoiceNumber: 'INV-20977',
    invoiceDate: '2026-10-27',
    dueDate: '2026-11-27',
    currency: 'AED',
    lines: [
      line('Haulage Jebel Ali → Dubai Investments Park', 1, 1_350, 5),
      line('Waiting time at port', 3, 150, 5, 'h'),
      line('Port gate pass', 1, 85, 5),
    ],
    // Lines 1,885.00 + VAT 94.25 = 1,979.25, but the invoice says 2,429.25.
    total: 2_429.25,
    references: [{ kind: 'job_ref', value: 'KCS-10291' }],
    bankDetails: true,
  }),
};

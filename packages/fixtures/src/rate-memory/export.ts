import { rng } from '../documents/data';
import { quotationPdf, rateSheetXlsx } from './attachments';
import { KANZARA } from './cases';
import type { MimeAttachment, MimeEmail } from './mime';

// The fake Outlook export (M14 §6): 30 days of Kanzara Cargo's mailbox as a forwarder would hand it over for
// a shadow run, Inbox and Sent Items, threaded like real mail, and the answer key the extractor is scored
// on. Deterministic: a seeded random and the demo clock. Every company, person and address is fictional.

/** The demo clock (Tue 27 Oct 2026, 09:46 Dubai): the export ends the day before. */
export const EXPORT_ANCHOR = new Date('2026-10-27T05:46:00Z');
const START = new Date('2026-09-27T00:00:00Z');
const DAY = 86_400_000;

type Mode = 'air' | 'sea_fcl' | 'sea_lcl' | 'road';
type Unit = 'per_kg' | 'per_wm' | 'per_20' | 'per_40' | 'per_40hc' | 'per_shipment';
type SourceKind =
  'sent_quote_email' | 'sent_quote_attachment' | 'partner_reply' | 'carrier_offer' | 'rate_sheet_attachment';

export interface ExportEntry {
  folder: 'Inbox' | 'Sent Items';
  file: string;
  email: MimeEmail;
}

export interface AnswerObservation {
  kind: 'sold' | 'bought';
  mode: Mode;
  originCode: string;
  destinationCode: string;
  equipment: string | null;
  unit: Unit;
  /** Major units as written. */
  price: number;
  currency: string;
  validTo: string | null;
  /** The Message-ID of the email it is in. */
  sourceMessageId: string;
  sourceKind: SourceKind;
}

export interface AnswerRequest {
  messageId: string;
  date: string;
  customer: string;
  lanes: Array<{ mode: Mode; originCode: string; destinationCode: string }>;
  reply: 'priced' | 'asked' | 'declined' | 'none';
  /** What Kanzara actually sent back (the first price of its reply). */
  sent: { messageId: string; price: number; currency: string; unit: Unit; equipment: string | null } | null;
}

export interface AnswerKey {
  company: string;
  from: string;
  to: string;
  emails: number;
  observations: AnswerObservation[];
  requests: AnswerRequest[];
}

interface Place {
  code: string;
  name: string;
}
const P = {
  DXB: { code: 'AEDXB', name: 'Dubai (DXB)' },
  FRA: { code: 'DEFRA', name: 'Frankfurt (FRA)' },
  LHR: { code: 'GBLHR', name: 'London Heathrow (LHR)' },
  BOM: { code: 'INBOM', name: 'Mumbai (BOM)' },
  NBO: { code: 'KENBO', name: 'Nairobi (NBO)' },
  JED: { code: 'SAJED', name: 'Jeddah (JED)' },
  SHA: { code: 'CNSHA', name: 'Shanghai' },
  NGB: { code: 'CNNGB', name: 'Ningbo' },
  JEA: { code: 'AEJEA', name: 'Jebel Ali' },
  NSA: { code: 'INNSA', name: 'Nhava Sheva' },
  MUN: { code: 'INMUN', name: 'Mundra' },
  MBA: { code: 'KEMBA', name: 'Mombasa' },
  MER: { code: 'TRMER', name: 'Mersin' },
  KHI: { code: 'PKKHI', name: 'Karachi' },
  KLF: { code: 'AEKLF', name: 'Khor Fakkan' },
  DMM: { code: 'SADMM', name: 'Dammam' },
  RUH: { code: 'SARUH', name: 'Riyadh' },
  SOH: { code: 'OMSOH', name: 'Sohar' },
} as const satisfies Record<string, Place>;

interface Lane {
  id: string;
  mode: Mode;
  from: Place;
  to: Place;
  unit: Unit;
  equipment: string | null;
  /** Kanzara's usual selling price and its currency. */
  sell: number;
  sellCur: string;
  /** Words for the cargo in a request. */
  cargo: string;
}

const L: Lane[] = [
  {
    id: 'A1',
    mode: 'air',
    from: P.DXB,
    to: P.FRA,
    unit: 'per_kg',
    equipment: null,
    sell: 9.5,
    sellCur: 'AED',
    cargo: '3 pallets, 120x80x100 cm, 410 kg',
  },
  {
    id: 'A2',
    mode: 'air',
    from: P.DXB,
    to: P.LHR,
    unit: 'per_kg',
    equipment: null,
    sell: 8.75,
    sellCur: 'AED',
    cargo: '2 cartons of spare parts, 85 kg',
  },
  {
    id: 'A3',
    mode: 'air',
    from: P.FRA,
    to: P.DXB,
    unit: 'per_kg',
    equipment: null,
    sell: 11.2,
    sellCur: 'AED',
    cargo: '1 pallet of machine parts, 260 kg, 120x100x110 cm',
  },
  {
    id: 'A4',
    mode: 'air',
    from: P.BOM,
    to: P.DXB,
    unit: 'per_kg',
    equipment: null,
    sell: 6.4,
    sellCur: 'AED',
    cargo: '14 cartons of garments, 320 kg',
  },
  {
    id: 'A5',
    mode: 'air',
    from: P.DXB,
    to: P.NBO,
    unit: 'per_kg',
    equipment: null,
    sell: 7.9,
    sellCur: 'AED',
    cargo: '6 boxes of medical supplies, 140 kg',
  },
  {
    id: 'A6',
    mode: 'air',
    from: P.DXB,
    to: P.JED,
    unit: 'per_kg',
    equipment: null,
    sell: 5.25,
    sellCur: 'AED',
    cargo: '4 pallets of cosmetics, 520 kg',
  },
  {
    id: 'S1',
    mode: 'sea_fcl',
    from: P.SHA,
    to: P.JEA,
    unit: 'per_40hc',
    equipment: '40HC',
    sell: 3250,
    sellCur: 'USD',
    cargo: '1 x 40HC of furniture',
  },
  {
    id: 'S2',
    mode: 'sea_fcl',
    from: P.NGB,
    to: P.JEA,
    unit: 'per_40hc',
    equipment: '40HC',
    sell: 3180,
    sellCur: 'USD',
    cargo: '1 x 40HC of household goods',
  },
  {
    id: 'S3',
    mode: 'sea_fcl',
    from: P.JEA,
    to: P.NSA,
    unit: 'per_20',
    equipment: '20GP',
    sell: 690,
    sellCur: 'USD',
    cargo: '1 x 20GP of steel coils',
  },
  {
    id: 'S4',
    mode: 'sea_fcl',
    from: P.JEA,
    to: P.MBA,
    unit: 'per_20',
    equipment: '20GP',
    sell: 1480,
    sellCur: 'USD',
    cargo: '1 x 20GP of electronics',
  },
  {
    id: 'S5',
    mode: 'sea_fcl',
    from: P.MER,
    to: P.JEA,
    unit: 'per_40',
    equipment: '40GP',
    sell: 2450,
    sellCur: 'USD',
    cargo: '1 x 40GP of ceramic tiles',
  },
  {
    id: 'S6',
    mode: 'sea_fcl',
    from: P.KHI,
    to: P.JEA,
    unit: 'per_20',
    equipment: '20GP',
    sell: 560,
    sellCur: 'USD',
    cargo: '1 x 20GP of rice',
  },
  {
    id: 'S7',
    mode: 'sea_fcl',
    from: P.SHA,
    to: P.KLF,
    unit: 'per_40hc',
    equipment: '40HC',
    sell: 3450,
    sellCur: 'USD',
    cargo: '1 x 40HC of solar panels',
  },
  {
    id: 'S8',
    mode: 'sea_fcl',
    from: P.NSA,
    to: P.KLF,
    unit: 'per_20',
    equipment: '20GP',
    sell: 720,
    sellCur: 'USD',
    cargo: '1 x 20GP of spices',
  },
  {
    id: 'L1',
    mode: 'sea_lcl',
    from: P.JEA,
    to: P.DMM,
    unit: 'per_wm',
    equipment: null,
    sell: 65,
    sellCur: 'USD',
    cargo: '6 pallets, 7.2 cbm, 2,400 kg',
  },
  {
    id: 'L2',
    mode: 'sea_lcl',
    from: P.SHA,
    to: P.JEA,
    unit: 'per_wm',
    equipment: null,
    sell: 72,
    sellCur: 'USD',
    cargo: '4.5 cbm of lighting fixtures, 1,100 kg',
  },
  {
    id: 'R1',
    mode: 'road',
    from: P.JEA,
    to: P.RUH,
    unit: 'per_shipment',
    equipment: null,
    sell: 4800,
    sellCur: 'AED',
    cargo: '1 x 40ft flatbed of building materials',
  },
  {
    id: 'R2',
    mode: 'road',
    from: P.JEA,
    to: P.SOH,
    unit: 'per_shipment',
    equipment: null,
    sell: 2350,
    sellCur: 'AED',
    cargo: '1 x 3-ton truck of food products',
  },
];
const lane = (id: string) => L.find((l) => l.id === id)!;

interface Party {
  name: string;
  contact: string;
  address: string;
  arabic?: boolean;
}
const CUSTOMERS: Party[] = [
  { name: 'Al Noor Trading', contact: 'Fatima', address: 'fatima@alnoor-trading.example' },
  { name: 'Horizon Foods', contact: 'Daniel', address: 'procurement@horizonfoods.example' },
  { name: 'Desert Rose Electronics', contact: 'Omar', address: 'logistics@desertrose.example' },
  { name: 'Oasis Home Furnishing', contact: 'Priya', address: 'priya@oasishome.example' },
  { name: 'Blue Dune Textiles', contact: 'Ravi', address: 'ravi@bluedune.example' },
  { name: 'Falcon Spare Parts', contact: 'Khalid', address: 'khalid@falconspares.example' },
  { name: 'Marina Medical Supplies', contact: 'Sara', address: 'sara@marinamedical.example' },
  { name: 'Zenith Auto Parts', contact: 'Hassan', address: 'hassan@zenithauto.example' },
  { name: 'Coral Beverages', contact: 'Lina', address: 'lina@coralbev.example' },
  { name: 'شركة الرواد للتجارة', contact: 'أحمد', address: 'info@alrowad-trading.example', arabic: true },
  { name: 'مؤسسة النخبة للتجارة', contact: 'محمد', address: 'mohammed@alnukhba.example', arabic: true },
  { name: 'Gulf Lighting Co', contact: 'Ana', address: 'ana@gulflighting.example' },
];
const PARTNERS = {
  sino: {
    name: 'Sino Bridge Logistics',
    contact: 'Wendy Zhao',
    address: 'rates@sinobridge-logistics.example',
  },
  euro: { name: 'Euro Air Partners', contact: 'Klaus Weber', address: 'quotes@euroairpartners.example' },
  bombay: { name: 'Bombay Freight Links', contact: 'Anil Rao', address: 'pricing@bombayfreight.example' },
  anatolia: { name: 'Anatolia Forwarding', contact: 'Elif Kaya', address: 'export@anatolia-fwd.example' },
  savanna: { name: 'Savanna Freight', contact: 'Otieno', address: 'otieno@savannafreight.example' },
  consol: { name: 'Gulf Consol LCL', contact: 'Rashid', address: 'offers@gulfconsol.example' },
};
const CARRIERS = {
  orient: { name: 'Orient Line', contact: 'Pricing desk', address: 'pricing@orientline.example' },
  meridian: { name: 'Meridian Shipping', contact: 'Rates team', address: 'rates@meridianship.example' },
  falcon: { name: 'Falcon Air Cargo', contact: 'Sales', address: 'sales@falconaircargo.example' },
};
const IMRAN = { address: 'imran@kanzara-cargo.example', name: 'Imran Qureshi' };
const ME = KANZARA.sales;

const fmt = (n: number) =>
  n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
const iso = (d: Date) => d.toISOString().slice(0, 10);
const long = (dateIso: string) =>
  new Date(`${dateIso}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
const unitWords: Record<Unit, string> = {
  per_kg: 'per kg',
  per_wm: 'per W/M',
  per_20: 'per 20GP',
  per_40: 'per 40GP',
  per_40hc: 'per 40HC',
  per_shipment: 'per truck',
};
const modeWords: Record<Mode, string> = {
  air: 'Air freight',
  sea_fcl: 'Sea freight FCL',
  sea_lcl: 'Sea freight LCL',
  road: 'Road freight',
};

export async function buildKanzaraExport(): Promise<{ entries: ExportEntry[]; key: AnswerKey }> {
  const r = rng(20261027);
  const entries: ExportEntry[] = [];
  const observations: AnswerObservation[] = [];
  const requests: AnswerRequest[] = [];
  let n = 0;
  const id = (who: string) =>
    `<${(++n).toString().padStart(4, '0')}.${r.int(100000, 999999)}@${who.split('@')[1]}>`;
  /** A time on a working day: `day` days after the start, at `hour` Dubai time (+/- minutes). */
  const at = (day: number, hour: number) =>
    new Date(START.getTime() + day * DAY + (hour - 4) * 3_600_000 + r.int(0, 50) * 60_000);
  const add = (folder: ExportEntry['folder'], email: MimeEmail) => {
    entries.push({
      folder,
      file: `${folder}/${String(entries.length + 1).padStart(3, '0')}-${email.subject.replace(/[^A-Za-z0-9]+/g, '-').slice(0, 40)}.eml`,
      email,
    });
    return email;
  };
  const reply = (
    folder: ExportEntry['folder'],
    to: MimeEmail,
    input: {
      from: { address: string; name: string };
      date: Date;
      text: string;
      attachments?: MimeAttachment[];
      subject?: string;
    },
  ) =>
    add(folder, {
      from: input.from,
      to: [{ address: to.from.address, name: to.from.name }],
      subject: input.subject ?? (to.subject.startsWith('RE: ') ? to.subject : `RE: ${to.subject}`),
      date: input.date,
      messageId: id(input.from.address),
      inReplyTo: to.messageId,
      references: [...(to.references ?? []), to.messageId],
      text: `${input.text}\n\n-----Original Message-----\nFrom: ${to.from.name} <${to.from.address}>\nSubject: ${to.subject}\n\n${to.text.split('\n').slice(0, 6).join('\n')}`,
      ...(input.attachments ? { attachments: input.attachments } : {}),
    });
  const sold = (msg: MimeEmail, l: Lane, price: number, validTo: string, kind: SourceKind, unit?: Unit) =>
    observations.push({
      kind: 'sold',
      mode: l.mode,
      originCode: l.from.code,
      destinationCode: l.to.code,
      equipment: l.equipment,
      unit: unit ?? l.unit,
      price,
      currency: l.sellCur,
      validTo,
      sourceMessageId: msg.messageId,
      sourceKind: kind,
    });
  const bought = (
    msg: MimeEmail,
    l: Pick<Lane, 'mode' | 'from' | 'to' | 'equipment' | 'unit'>,
    price: number,
    currency: string,
    validTo: string | null,
    kind: SourceKind,
  ) =>
    observations.push({
      kind: 'bought',
      mode: l.mode,
      originCode: l.from.code,
      destinationCode: l.to.code,
      equipment: l.equipment,
      unit: l.unit,
      price,
      currency,
      validTo,
      sourceMessageId: msg.messageId,
      sourceKind: kind,
    });

  // ---------- Quote requests and Kanzara's replies ----------
  type Plan = {
    lanes: string[];
    customer: number;
    day: number;
    style: 'en' | 'ar' | 'mixed' | 'whatsapp' | 'no_weight' | 'no_port' | 'metres' | 'inches';
    answer: 'body' | 'pdf' | 'xlsx' | 'ask' | 'decline' | 'none';
    price?: number[];
    follow?: 'accept' | 'better' | 'better_revised';
  };
  const plans: Plan[] = [
    // A recurring lane: Shanghai to Jebel Ali, four times in the month.
    { lanes: ['S1'], customer: 0, day: 1, style: 'en', answer: 'body', price: [3250], follow: 'accept' },
    { lanes: ['S1'], customer: 0, day: 12, style: 'en', answer: 'pdf', price: [3220] },
    {
      lanes: ['S1'],
      customer: 8,
      day: 19,
      style: 'mixed',
      answer: 'body',
      price: [3180],
      follow: 'better_revised',
    },
    { lanes: ['S1'], customer: 0, day: 26, style: 'en', answer: 'body', price: [3150] },
    // Dubai to Frankfurt by air, three times.
    { lanes: ['A1'], customer: 1, day: 2, style: 'en', answer: 'body', price: [9.5] },
    { lanes: ['A1'], customer: 1, day: 9, style: 'en', answer: 'pdf', price: [4560] },
    { lanes: ['A1'], customer: 6, day: 16, style: 'metres', answer: 'body', price: [9.75], follow: 'accept' },
    // Jebel Ali to Dammam LCL, three times; Jebel Ali to Nhava Sheva, three times.
    { lanes: ['L1'], customer: 4, day: 3, style: 'en', answer: 'body', price: [65] },
    { lanes: ['L1'], customer: 11, day: 13, style: 'en', answer: 'body', price: [64] },
    { lanes: ['L1'], customer: 4, day: 24, style: 'en', answer: 'body', price: [62], follow: 'better' },
    { lanes: ['S3'], customer: 5, day: 4, style: 'en', answer: 'body', price: [690] },
    { lanes: ['S3'], customer: 5, day: 14, style: 'en', answer: 'body', price: [700] },
    { lanes: ['S3'], customer: 2, day: 22, style: 'en', answer: 'xlsx', price: [680] },
    // After Hormuz: two lanes quoted to Khor Fakkan.
    { lanes: ['S7'], customer: 3, day: 18, style: 'en', answer: 'body', price: [3450] },
    { lanes: ['S8'], customer: 9, day: 20, style: 'ar', answer: 'body', price: [720] },
    // Arabic and mixed requests.
    { lanes: ['A6'], customer: 9, day: 5, style: 'ar', answer: 'body', price: [5.25] },
    { lanes: ['R1'], customer: 10, day: 8, style: 'ar', answer: 'body', price: [4800], follow: 'accept' },
    { lanes: ['R2'], customer: 10, day: 17, style: 'mixed', answer: 'body', price: [2350] },
    // Several routes in one email.
    { lanes: ['A1', 'A2'], customer: 7, day: 7, style: 'en', answer: 'body', price: [9.6, 8.75] },
    { lanes: ['S3', 'S4'], customer: 2, day: 11, style: 'en', answer: 'body', price: [695, 1480] },
    { lanes: ['A5', 'A6', 'A2'], customer: 6, day: 21, style: 'en', answer: 'body', price: [7.9, 5.3, 8.8] },
    // The rest of the month's priced replies.
    { lanes: ['S5'], customer: 11, day: 15, style: 'en', answer: 'pdf', price: [2450] },
    // WhatsApp one-liners forwarded by Imran.
    { lanes: ['A3'], customer: 7, day: 6, style: 'whatsapp', answer: 'body', price: [11.2] },
    { lanes: ['S1'], customer: 5, day: 9, style: 'whatsapp', answer: 'none' },
    { lanes: ['R1'], customer: 8, day: 15, style: 'whatsapp', answer: 'ask' },
    { lanes: ['A5'], customer: 6, day: 20, style: 'whatsapp', answer: 'body', price: [7.95] },
    { lanes: ['S6'], customer: 2, day: 26, style: 'whatsapp', answer: 'none' },
    // Incomplete requests: Kanzara asks; some lanes it does not serve; some get no answer.
    { lanes: ['A2'], customer: 5, day: 3, style: 'no_weight', answer: 'ask' },
    { lanes: ['S2'], customer: 6, day: 8, style: 'no_port', answer: 'ask' },
    { lanes: ['A3'], customer: 3, day: 16, style: 'inches', answer: 'ask' },
    { lanes: ['S4'], customer: 0, day: 12, style: 'en', answer: 'decline' },
    { lanes: ['S5'], customer: 7, day: 19, style: 'en', answer: 'decline' },
  ];

  for (const p of plans) {
    const c = CUSTOMERS[p.customer]!;
    const lanes = p.lanes.map(lane);
    const first = lanes[0]!;
    const sentAt = at(p.day, 9 + r.int(0, 3));
    const routeText = lanes
      .map((l) => `${l.from.name} to ${l.to.name}`)
      .join(lanes.length > 2 ? ', ' : ' and ');
    const subjectBase = `Rate request ${lanes.map((l) => `${l.from.name.replace(/ \(.*\)/, '')}-${l.to.name.replace(/ \(.*\)/, '')}`).join(' / ')}`;
    let body: string;
    let subject = subjectBase;
    let from = { address: c.address, name: c.name };
    switch (p.style) {
      case 'ar':
        subject = `طلب عرض سعر ${first.from.name.replace(/ \(.*\)/, '')} - ${first.to.name.replace(/ \(.*\)/, '')}`;
        body = `السلام عليكم،\n\nنرجو تزويدنا بعرض سعر ${first.mode === 'road' ? 'للشحن البري' : first.mode === 'air' ? 'للشحن الجوي' : 'للشحن البحري'} من ${first.from.name} إلى ${first.to.name}.\nالبضاعة: ${first.cargo}.\nجاهزة الأسبوع القادم.\n\nشكراً،\n${c.contact}\n${c.name}`;
        break;
      case 'mixed':
        body = `Hi team,\n\nنحتاج سعر please for ${routeText}: ${first.cargo}. Ready next week.\n\nشكراً\n${c.contact}`;
        break;
      case 'whatsapp':
        from = IMRAN;
        subject = `Fwd: WhatsApp from ${c.contact} (${c.name})`;
        body = `Please quote this one.\n\n---------- Forwarded message ---------\nFrom: ${c.contact} <${c.address}>\nDate: ${long(iso(sentAt))}\nSubject: WhatsApp\nTo: ${IMRAN.name} <${IMRAN.address}>\n\n${c.contact}: hi bro price ${first.from.name.replace(/ \(.*\)/, '')} to ${first.to.name.replace(/ \(.*\)/, '')} ${first.cargo.split(',')[0]} pls, urgent`;
        break;
      case 'no_weight':
        body = `Dear Kanzara team,\n\nPlease quote air freight ${first.from.name} to ${first.to.name} for some spare parts, 3 cartons. Weight to follow.\n\nRegards,\n${c.contact}`;
        break;
      case 'no_port':
        body = `Hello,\n\nWe need a price for a container from ${first.from.name} to Dubai. Please advise.\n\nThanks,\n${c.contact}`;
        break;
      case 'metres':
        body = `Dear team,\n\nPlease quote ${modeWords[first.mode].toLowerCase()} ${routeText}: 3 pallets, 1.2 x 0.8 x 1.0 m each, 410 kg total. Ready Thursday.\n\nBest regards,\n${c.contact}\n${c.name}`;
        break;
      case 'inches':
        body = `Hi,\n\nCan you quote ${first.from.name} to ${first.to.name} by air: 2 crates 48 x 40 x 36 inches.\n\nThanks\n${c.contact}`;
        break;
      default:
        body = `Dear Kanzara team,\n\nPlease send your best rate for ${modeWords[first.mode].toLowerCase()} ${routeText}.\nCargo: ${first.cargo}.\nReady date: next week.\n\nBest regards,\n${c.contact}\n${c.name}`;
    }
    const request = add('Inbox', {
      from,
      to: [ME],
      subject,
      date: sentAt,
      messageId: id(from.address),
      text: body,
    });
    const answer: AnswerRequest = {
      messageId: request.messageId,
      date: iso(sentAt),
      customer: c.name,
      lanes: lanes.map((l) => ({ mode: l.mode, originCode: l.from.code, destinationCode: l.to.code })),
      reply:
        p.answer === 'ask'
          ? 'asked'
          : p.answer === 'decline'
            ? 'declined'
            : p.answer === 'none'
              ? 'none'
              : 'priced',
      sent: null,
    };
    requests.push(answer);
    const replyAt = new Date(sentAt.getTime() + (40 + r.int(0, 260)) * 60_000);
    const validTo = iso(new Date(sentAt.getTime() + (7 + r.int(0, 7)) * DAY));
    const to = { address: c.address, name: c.name };
    const greeting = c.arabic ? `السادة ${c.name} المحترمين،` : `Dear ${c.contact},`;
    if (p.answer === 'none') continue;
    if (p.answer === 'ask' || p.answer === 'decline') {
      reply(
        'Sent Items',
        { ...request, from: to },
        {
          from: ME,
          date: replyAt,
          text:
            p.answer === 'ask'
              ? `${greeting}\n\nThank you for your enquiry. To quote, could you please send the dimensions, the gross weight and the exact port or airport?\n\nRegards,\nKanzara Cargo Sales`
              : `${greeting}\n\nThank you for thinking of us. Unfortunately we have no service on this lane at the moment and cannot quote.\n\nRegards,\nKanzara Cargo Sales`,
        },
      );
      continue;
    }
    const prices = p.price!;
    const ref = `Q-${1100 + requests.length}`;
    let sentMsg: MimeEmail;
    if (p.answer === 'body') {
      const lines = lanes.map((l, i) =>
        c.arabic
          ? `${l.from.name} إلى ${l.to.name}: ${l.sellCur} ${fmt(prices[i]!)} ${l.mode === 'road' ? 'للشاحنة' : l.mode === 'air' ? 'للكيلوغرام' : `لكل حاوية ${l.equipment ?? ''}`}`
          : `${modeWords[l.mode]} ${l.from.name} to ${l.to.name}${l.to.code === 'AEKLF' ? ' (routed to Khor Fakkan, outside the Strait of Hormuz)' : ''}: ${l.sellCur} ${fmt(prices[i]!)} ${unitWords[l.unit]}`,
      );
      sentMsg = reply(
        'Sent Items',
        { ...request, from: to },
        {
          from: ME,
          date: replyAt,
          subject: `RE: ${request.subject} | ${ref}`,
          text: c.arabic
            ? `${greeting}\n\nيسعدنا تقديم عرض السعر ${ref}:\n${lines.join('\n')}\nالعرض ساري حتى ${validTo}.\n\nمع التحية،\nكنزارا كارغو`
            : `${greeting}\n\nThank you for your enquiry. Please find our offer ${ref}:\n\n${lines.join('\n')}\n\nValid until ${long(validTo)}. Excluding duties and customs inspection.\n\nBest regards,\nKanzara Cargo Sales`,
        },
      );
      lanes.forEach((l, i) => sold(sentMsg, l, prices[i]!, validTo, 'sent_quote_email'));
    } else if (p.answer === 'pdf') {
      const pdf = await quotationPdf(`Quotation ${ref}`, [
        `Customer: ${c.name}`,
        `Service: ${modeWords[first.mode]}, ${first.from.name} to ${first.to.name}`,
        `Cargo: ${first.cargo}`,
        first.unit === 'per_kg'
          ? `Total all-in: ${first.sellCur} ${fmt(prices[0]!)}`
          : `Ocean freight all-in: ${first.sellCur} ${fmt(prices[0]!)} ${unitWords[first.unit]}`,
        `Valid until: ${long(validTo)}`,
      ]);
      sentMsg = reply(
        'Sent Items',
        { ...request, from: to },
        {
          from: ME,
          date: replyAt,
          subject: `RE: ${request.subject} | ${ref}`,
          text: `${greeting}\n\nPlease find attached our quotation ${ref} as requested.\n\nKind regards,\nKanzara Cargo Sales`,
          attachments: [{ filename: `${ref}.pdf`, contentType: 'application/pdf', bytes: pdf }],
        },
      );
      sold(
        sentMsg,
        first,
        prices[0]!,
        validTo,
        'sent_quote_attachment',
        first.unit === 'per_kg' ? 'per_shipment' : first.unit,
      );
    } else {
      const xlsx = await rateSheetXlsx({
        sheetName: 'Quotation',
        preamble: [`Kanzara Cargo quotation ${ref}`, `Customer: ${c.name}`, `Valid until ${validTo}`],
        header: ['Origin', 'Destination', 'Equipment', 'Rate (USD)'],
        rows: [[first.from.name, first.to.name, first.equipment ?? '', prices[0]!]],
      });
      sentMsg = reply(
        'Sent Items',
        { ...request, from: to },
        {
          from: ME,
          date: replyAt,
          subject: `RE: ${request.subject} | ${ref}`,
          text: `${greeting}\n\nOur rate is in the attached sheet (${ref}).\n\nRegards,\nKanzara Cargo Sales`,
          attachments: [
            {
              filename: `${ref}.xlsx`,
              contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              bytes: xlsx,
            },
          ],
        },
      );
      sold(sentMsg, first, prices[0]!, validTo, 'sent_quote_attachment');
    }
    const firstSold = observations.filter((o) => o.sourceMessageId === sentMsg.messageId)[0]!;
    answer.sent = {
      messageId: sentMsg.messageId,
      price: firstSold.price,
      currency: firstSold.currency,
      unit: firstSold.unit,
      equipment: firstSold.equipment,
    };
    // The customer's answer.
    if (p.follow) {
      const back = reply('Inbox', sentMsg, {
        from: to,
        date: new Date(replyAt.getTime() + (90 + r.int(0, 600)) * 60_000),
        text:
          p.follow === 'accept'
            ? `Hi,\n\nThe price is fine, please go ahead and book.\n\n${c.contact}`
            : `Hi,\n\nCan you do better on this one? We have another offer.\n\n${c.contact}`,
      });
      if (p.follow === 'better_revised') {
        const revised = prices[0]! - 70;
        const m = reply('Sent Items', back, {
          from: ME,
          date: new Date(back.date.getTime() + 120 * 60_000),
          text: `${greeting}\n\nWe checked with the line: our best for ${first.from.name} to ${first.to.name} is ${first.sellCur} ${fmt(revised)} ${unitWords[first.unit]}, valid until ${long(validTo)}.\n\nRegards,\nKanzara Cargo Sales`,
        });
        sold(m, first, revised, validTo, 'sent_quote_email');
      }
    }
  }

  // ---------- Partners: rate requests from Kanzara and their replies ----------
  type Rfq = {
    partner: keyof typeof PARTNERS;
    lane: Lane | { mode: Mode; from: Place; to: Place; unit: Unit; equipment: string | null; cargo: string };
    day: number;
    reply: 'rate' | 'revert' | 'decline' | 'revised';
    price?: number;
    currency?: string;
    revisedTo?: number;
  };
  const rfqs: Rfq[] = [
    { partner: 'sino', lane: lane('S1'), day: 1, reply: 'rate', price: 2880, currency: 'USD' },
    {
      partner: 'sino',
      lane: lane('S1'),
      day: 11,
      reply: 'revised',
      price: 2840,
      currency: 'USD',
      revisedTo: 2690,
    },
    { partner: 'sino', lane: lane('S2'), day: 9, reply: 'rate', price: 2790, currency: 'USD' },
    { partner: 'sino', lane: lane('S7'), day: 17, reply: 'rate', price: 3050, currency: 'USD' },
    { partner: 'sino', lane: lane('L2'), day: 27, reply: 'revert' },
    { partner: 'euro', lane: lane('A3'), day: 5, reply: 'rate', price: 2.1, currency: 'EUR' },
    { partner: 'euro', lane: lane('A3'), day: 20, reply: 'rate', price: 2.05, currency: 'EUR' },
    { partner: 'bombay', lane: lane('A4'), day: 4, reply: 'rate', price: 1.35, currency: 'USD' },
    { partner: 'bombay', lane: lane('A4'), day: 26, reply: 'rate', price: 1.3, currency: 'USD' },
    { partner: 'bombay', lane: lane('S8'), day: 19, reply: 'rate', price: 520, currency: 'USD' },
    { partner: 'bombay', lane: lane('S6'), day: 24, reply: 'revert' },
    { partner: 'anatolia', lane: lane('S5'), day: 14, reply: 'rate', price: 1950, currency: 'EUR' },
    { partner: 'anatolia', lane: lane('S5'), day: 25, reply: 'rate', price: 1890, currency: 'EUR' },
    { partner: 'savanna', lane: lane('S4'), day: 10, reply: 'rate', price: 1150, currency: 'USD' },
    {
      partner: 'savanna',
      lane: {
        mode: 'sea_fcl',
        from: P.JEA,
        to: P.MBA,
        unit: 'per_40hc',
        equipment: '40HC',
        cargo: '1 x 40HC',
      },
      day: 22,
      reply: 'rate',
      price: 1890,
      currency: 'USD',
    },
    { partner: 'savanna', lane: lane('A5'), day: 18, reply: 'decline' },
    { partner: 'anatolia', lane: lane('S1'), day: 7, reply: 'decline' },
  ];
  for (const q of rfqs) {
    const partner = PARTNERS[q.partner];
    const l = q.lane;
    const askedAt = at(q.day, 10);
    const rfq = add('Sent Items', {
      from: KANZARA.ops,
      to: [{ address: partner.address, name: partner.name }],
      subject:
        `Rate request ${l.from.name.replace(/ \(.*\)/, '')} - ${l.to.name.replace(/ \(.*\)/, '')} ${l.equipment ?? ''}`.trim(),
      date: askedAt,
      messageId: id(KANZARA.ops.address),
      text: `Dear ${partner.contact.split(' ')[0]},\n\nPlease quote ${modeWords[l.mode].toLowerCase()} ${l.from.name} to ${l.to.name}, ${l.cargo}. Please reply by tomorrow with your validity and transit time.\n\nThanks,\nImran\nKanzara Cargo`,
    });
    const answerAt = new Date(askedAt.getTime() + (60 + r.int(0, 900)) * 60_000);
    const validTo = iso(new Date(askedAt.getTime() + (14 + r.int(0, 10)) * DAY));
    const from = { address: partner.address, name: partner.name };
    if (q.reply === 'revert') {
      reply(
        'Inbox',
        { ...rfq, from: { address: KANZARA.ops.address, name: 'Imran' } },
        {
          from,
          date: answerAt,
          text: `Dear Imran,\n\nNoted with thanks. We are checking with the carrier and will revert with rates by tomorrow.\n\nBest regards,\n${partner.contact}`,
        },
      );
      continue;
    }
    if (q.reply === 'decline') {
      reply(
        'Inbox',
        { ...rfq, from: { address: KANZARA.ops.address, name: 'Imran' } },
        {
          from,
          date: answerAt,
          text: `Hi Imran,\n\nSorry, we have no service on this route at the moment and cannot quote.\n\nRegards,\n${partner.contact}`,
        },
      );
      continue;
    }
    const m = reply(
      'Inbox',
      { ...rfq, from: { address: KANZARA.ops.address, name: 'Imran' } },
      {
        from,
        date: answerAt,
        text: `Dear Imran,\n\nOur rate ${l.from.name} to ${l.to.name}: ${q.currency} ${fmt(q.price!)} ${unitWords[l.unit]}, valid until ${long(validTo)}. Transit about ${l.mode === 'air' ? 2 : 18} days.\n\nBest regards,\n${partner.contact}\n${partner.name}`,
      },
    );
    bought(m, l, q.price!, q.currency!, validTo, 'partner_reply');
    if (q.reply === 'revised') {
      const later = reply('Inbox', m, {
        from,
        date: new Date(answerAt.getTime() + 2 * DAY),
        text: `Dear Imran,\n\nGood news: the carrier has reduced the rate. Revised offer ${l.from.name} to ${l.to.name}: ${q.currency} ${fmt(q.revisedTo!)} ${unitWords[l.unit]}, valid until ${long(validTo)}.\n\n${partner.contact}`,
      });
      bought(later, l, q.revisedTo!, q.currency!, validTo, 'partner_reply');
    }
  }

  // Co-loader offers nobody asked for.
  const consol = PARTNERS.consol;
  for (const [day, l, price] of [
    [2, lane('L1'), 38],
    [9, lane('L2'), 45],
    [16, lane('L1'), 36],
    [23, lane('L2'), 44],
  ] as const) {
    const validTo = iso(new Date(START.getTime() + (day + 21) * DAY));
    const m = add('Inbox', {
      from: { address: consol.address, name: consol.name },
      to: [KANZARA.ops],
      subject: `Weekly LCL service ${l.from.name} - ${l.to.name}`,
      date: at(day, 8),
      messageId: id(consol.address),
      text: `Dear Kanzara team,\n\nOur weekly LCL consolidation ${l.from.name} to ${l.to.name} sails every Sunday.\nRate: USD ${price} per W/M, minimum 1 W/M\nValid until ${long(validTo)}.\n\nRegards,\n${consol.contact}\n${consol.name}`,
    });
    bought(m, l, price, 'USD', validTo, 'carrier_offer');
  }

  // Carrier rate bulletins with an Excel sheet.
  const bulletins: Array<{
    who: keyof typeof CARRIERS;
    day: number;
    mode: Mode;
    currency: string;
    header: string[];
    rows: Array<[Place, Place, ...number[]]>;
    units: Array<[Unit, string | null]>;
  }> = [
    {
      who: 'orient',
      day: 5,
      mode: 'sea_fcl',
      currency: 'USD',
      header: ['POL', 'POD', '20GP', '40HC'],
      rows: [
        [P.JEA, P.NSA, 450, 780],
        [P.JEA, P.MUN, 470, 810],
      ],
      units: [
        ['per_20', '20GP'],
        ['per_40hc', '40HC'],
      ],
    },
    {
      who: 'meridian',
      day: 13,
      mode: 'sea_fcl',
      currency: 'USD',
      header: ['POL', 'POD', '20GP', '40HC'],
      rows: [
        [P.KHI, P.JEA, 380, 690],
        [P.NSA, P.JEA, 410, 720],
      ],
      units: [
        ['per_20', '20GP'],
        ['per_40hc', '40HC'],
      ],
    },
    {
      who: 'falcon',
      day: 20,
      mode: 'air',
      currency: 'AED',
      header: ['Origin', 'Destination', 'Rate per kg (AED)'],
      rows: [
        [P.DXB, P.FRA, 6.8],
        [P.DXB, P.LHR, 6.2],
        [P.DXB, P.NBO, 5.4],
      ],
      units: [['per_kg', null]],
    },
  ];
  for (const b of bulletins) {
    const carrier = CARRIERS[b.who];
    const validFrom = iso(new Date(START.getTime() + (b.day + 3) * DAY));
    const validTo = iso(new Date(START.getTime() + (b.day + 33) * DAY));
    const xlsx = await rateSheetXlsx({
      sheetName: 'Rates',
      preamble: [
        `${carrier.name} rate bulletin`,
        `Currency: ${b.currency}`,
        `Valid ${long(validFrom)} to ${long(validTo)}`,
      ],
      header: b.header,
      rows: b.rows.map(([o, d, ...nums]) => [o.name, d.name, ...nums]),
    });
    const m = add('Inbox', {
      from: { address: carrier.address, name: carrier.name },
      to: [KANZARA.ops],
      subject: `${carrier.name} rate bulletin, valid from ${long(validFrom)}`,
      date: at(b.day, 7),
      messageId: id(carrier.address),
      text: `Dear valued customer,\n\nPlease find attached our rates valid ${long(validFrom)} to ${long(validTo)}. Surcharges as per tariff.\n\n${carrier.contact}\n${carrier.name}`,
      attachments: [
        {
          filename: `${carrier.name.replace(/ /g, '_')}_rates.xlsx`,
          contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          bytes: xlsx,
        },
      ],
    });
    for (const [o, d, ...nums] of b.rows)
      nums.forEach((price, i) => {
        const [unit, equipment] = b.units[i]!;
        bought(
          m,
          { mode: b.mode, from: o, to: d, unit, equipment },
          price,
          b.currency,
          validTo,
          'rate_sheet_attachment',
        );
      });
  }

  // ---------- Noise ----------
  const noise: Array<{
    day: number;
    from: { address: string; name: string };
    subject: string;
    text: string;
    headers?: Record<string, string>;
  }> = [];
  for (let w = 0; w < 4; w++) {
    noise.push({
      day: 1 + w * 7,
      from: { address: 'news@freightweekly.example', name: 'Freight Weekly' },
      subject: `Freight Weekly: week ${40 + w} market update`,
      text: 'Spot rates from Asia to the Gulf eased this week, while air capacity out of Dubai stayed tight. Read more on our website.\n\nUnsubscribe',
      headers: { 'List-Unsubscribe': '<mailto:unsubscribe@freightweekly.example>' },
    });
    noise.push({
      day: 3 + w * 7,
      from: { address: 'events@gulflogisticsforum.example', name: 'Gulf Logistics Forum' },
      subject: `Register now: logistics breakfast ${w + 1}`,
      text: 'Join industry leaders for our monthly breakfast. Seats are limited.',
      headers: { 'List-Unsubscribe': '<https://gulflogisticsforum.example/unsub>' },
    });
  }
  for (const [day, subject, text] of [
    [
      2,
      'Office closed on Friday afternoon',
      'Dear all, the office closes at 1 pm on Friday for maintenance. HR',
    ],
    [8, 'Payslips for September', 'Your payslip for September is available in the HR portal. HR'],
    [15, 'Team lunch on Thursday', 'Lunch is at 1 pm in the meeting room. Please confirm. HR'],
    [22, 'Annual leave planning', 'Please send your leave plans for December by the end of the month. HR'],
    [28, 'New parking arrangements', 'From next week the basement parking is reserved for visitors. Admin'],
  ] as const)
    noise.push({ day, from: { address: 'hr@kanzara-cargo.example', name: 'Kanzara HR' }, subject, text });
  for (const [day, inv, amount] of [
    [4, 'INV-77120', '1,250.00'],
    [12, 'INV-77188', '860.00'],
    [19, 'INV-77241', '2,315.50'],
    [26, 'INV-77302', '1,480.00'],
  ] as const)
    noise.push({
      day,
      from: { address: 'accounts@cityofficesupplies.example', name: 'City Office Supplies' },
      subject: `Invoice ${inv}`,
      text: `Dear customer,\n\nPlease find our invoice ${inv} for office supplies, amount due AED ${amount}, payable within 30 days.\n\nAccounts\nCity Office Supplies`,
    });
  for (let i = 0; i < 6; i++)
    noise.push({
      day: 2 + i * 5,
      from: { address: 'tracking@swiftcourier.example', name: 'Swift Courier' },
      subject: `Your shipment SW${880100 + i * 37} is out for delivery`,
      text: `Your parcel SW${880100 + i * 37} is out for delivery today between 10:00 and 14:00.`,
    });
  noise.push({
    day: 14,
    from: { address: 'it-helpdesk@kanzara-cargo-mail.example', name: 'IT Helpdesk' },
    subject: 'Your mailbox is almost full: verify your account',
    text: 'Your mailbox will be closed in 24 hours. Click the link below to verify your password now.',
  });
  for (const [day, subject] of [
    [6, 'Meeting notes: weekly sales review'],
    [13, 'Visa renewal reminder'],
    [20, 'Printer on the 2nd floor is fixed'],
    [27, 'Customer visit next Tuesday'],
  ] as const)
    noise.push({
      day,
      from: { address: 'reema@kanzara-cargo.example', name: 'Reema Haddad' },
      subject,
      text: `Hi all,\n\n${subject}. Details in the shared folder.\n\nReema`,
    });
  noise.push({
    day: 17,
    from: { address: 'noreply@onlinebank.example', name: 'Online Banking' },
    subject: 'Your statement is ready',
    text: 'Your monthly statement is ready to view in online banking.',
  });
  for (const x of noise)
    add('Inbox', {
      from: x.from,
      to: [KANZARA.ops],
      subject: x.subject,
      date: at(x.day, 8 + r.int(0, 6)),
      messageId: id(x.from.address),
      text: x.text,
      ...(x.headers ? { headers: x.headers } : {}),
    });

  entries.sort((a, b) => a.email.date.getTime() - b.email.date.getTime() || a.file.localeCompare(b.file));
  // Files numbered in date order, the way a dragged folder lists them.
  const numbered = entries.map((e, i) => ({
    ...e,
    file: `${e.folder}/${String(i + 1).padStart(3, '0')}-${
      e.email.subject
        .replace(/[^A-Za-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40) || 'email'
    }.eml`,
  }));
  const dates = numbered.map((e) => iso(e.email.date)).sort();
  return {
    entries: numbered,
    key: {
      company: KANZARA.name,
      from: dates[0]!,
      to: dates.at(-1)!,
      emails: numbered.length,
      observations,
      requests,
    },
  };
}

import { containerCheckDigit } from '@marsa/core/refs';

// Synthetic shipping documents (09-demo §2): structured data first, so every rendered PDF has known
// expected values. Deterministic: the same seed always gives the same documents. Container numbers pass
// ISO 6346 and air waybill numbers pass mod 7 by construction.

export interface Party {
  name: string;
  address: string;
  country: string;
}

export interface Container {
  number: string;
  seal: string;
  type: string;
  packages: number;
  grossWeightKg: number;
  volumeCbm: number;
}

interface Base {
  id: string;
  layout: number;
  /** Rendered as an image-only scan (skewed, rotated or noisy). */
  degraded?: 'skew' | 'rotate90' | 'noise';
  language: 'en' | 'ar';
}

export interface BillOfLading extends Base {
  kind: 'bill_of_lading';
  title: 'BILL OF LADING' | 'SEA WAYBILL';
  isDraft: boolean;
  blKind: 'master' | 'house' | 'sea_waybill';
  blNumber: string;
  carrier: string;
  shipper: Party;
  consignee: Party;
  notify: Party;
  vessel: string;
  voyage: string;
  portOfLoading: string;
  portOfDischarge: string;
  containers: Container[];
  packagesTotal: number;
  packageType: string;
  grossWeightKgTotal: number;
  volumeCbmTotal: number;
  goodsDescription: string;
  hsCodes: string[];
  freightTerms: 'prepaid' | 'collect';
  issueDate: string;
  onBoardDate: string;
  originals: number;
}

export interface AirWaybill extends Base {
  kind: 'air_waybill';
  awbNumber: string;
  hawbNumber: string | null;
  airline: string;
  shipper: Party;
  consignee: Party;
  airportOfDeparture: string;
  airportOfDestination: string;
  flights: Array<{ flight: string; date: string }>;
  pieces: number;
  grossWeightKg: number;
  chargeableWeightKg: number;
  natureOfGoods: string;
  chargesTerms: 'prepaid' | 'collect';
  issueDate: string;
}

export interface InvoiceLine {
  description: string;
  hsCode: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  amount: number;
  countryOfOrigin: string;
}

export interface CommercialInvoice extends Base {
  kind: 'commercial_invoice';
  invoiceNumber: string;
  invoiceDate: string;
  seller: Party;
  buyer: Party;
  currency: string;
  incoterm: string;
  lines: InvoiceLine[];
  subtotal: number;
  freight: number;
  insurance: number;
  total: number;
  packagesTotal: number;
  grossWeightKg: number;
  /** Not every invoice shows it (the KCS-10342 one does not). */
  netWeightKg: number | null;
  /** Export invoices often carry the shipping details too; some do not. */
  shipping?: { notify: Party; vessel: string; portOfLoading: string; portOfDischarge: string } | null;
}

export interface PackingList extends Base {
  kind: 'packing_list';
  reference: string;
  date: string;
  shipper: Party;
  consignee: Party;
  packages: Array<{ marks: string; type: string; count: number; netWeightKg: number; grossWeightKg: number }>;
  totals: { packages: number; netWeightKg: number; grossWeightKg: number; volumeCbm: number | null };
  containerNumbers: string[];
  sealNumbers: string[];
  goodsDescription: string;
  ports?: { portOfLoading: string; portOfDischarge: string } | null;
}

export interface CertificateOfOrigin extends Base {
  kind: 'certificate_of_origin';
  certificateNumber: string;
  issuingBody: string;
  exporter: Party;
  consignee: Party;
  countryOfOrigin: string;
  transportDetails: string;
  goods: Array<{ description: string; hsCode: string; quantity: string; grossWeightKg: number }>;
  invoiceReference: string;
  issueDate: string;
}

export interface ArrivalNotice extends Base {
  kind: 'arrival_notice';
  carrier: string;
  blNumber: string;
  vessel: string;
  voyage: string;
  eta: string;
  portOfDischarge: string;
  consignee: Party;
  containers: Container[];
  freeTimeDays: number;
  charges: Array<{ description: string; amount: number; currency: string }>;
}

export interface DeliveryOrder extends Base {
  kind: 'delivery_order';
  doNumber: string;
  blNumber: string;
  containers: string[];
  validUntil: string;
  issuedTo: string;
  releasingParty: string;
}

export type ShippingDocument =
  | BillOfLading
  | AirWaybill
  | CommercialInvoice
  | PackingList
  | CertificateOfOrigin
  | ArrivalNotice
  | DeliveryOrder;

export type DocKind = ShippingDocument['kind'];

// ---------- Deterministic randomness ----------

export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
    pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!,
  };
}
type Rng = ReturnType<typeof rng>;

// ---------- Pools ----------

export const SHIPPERS: Party[] = [
  { name: 'Gulf Steel Works LLC', address: 'Plot S30219, JAFZA South, Dubai', country: 'AE' },
  { name: 'Ningbo Hengda Export Co., Ltd.', address: 'No. 88 Jiangnan Road, Beilun, Ningbo', country: 'CN' },
  {
    name: 'Sunrise Textiles Pvt Ltd',
    address: '14 MIDC Industrial Area, Bhiwandi, Maharashtra',
    country: 'IN',
  },
  {
    name: 'Qingdao Fine Furniture Co., Ltd.',
    address: '201 Huangdao Industrial Park, Qingdao',
    country: 'CN',
  },
  { name: 'Hamburg Maschinenbau GmbH', address: 'Billstrasse 118, 20539 Hamburg', country: 'DE' },
  { name: 'Al Watania Plastics Factory', address: 'Second Industrial City, Riyadh', country: 'SA' },
  { name: 'Cairo Cotton Company', address: '12 El Nasr Road, Nasr City, Cairo', country: 'EG' },
  { name: 'Chennai Fresh Exports', address: '45 Ennore High Road, Chennai', country: 'IN' },
  { name: 'Shenzhen Brightway Electronics Co., Ltd.', address: 'Bao An District, Shenzhen', country: 'CN' },
  { name: 'Istanbul Ceramic Tiles A.S.', address: 'Organize Sanayi Bolgesi, Gebze, Kocaeli', country: 'TR' },
];

export const CONSIGNEES: Party[] = [
  { name: 'Mundra Pipe Traders Pvt Ltd', address: 'Survey 141, Mundra, Kutch, Gujarat', country: 'IN' },
  { name: 'Al Majid Trading LLC', address: 'Warehouse 7, Al Quoz Industrial 3, Dubai', country: 'AE' },
  { name: 'Bluewave Textiles FZE', address: 'Unit 12, Dubai Textile City, Dubai', country: 'AE' },
  { name: 'Orient Furniture Trading LLC', address: 'Showroom 3, Sheikh Zayed Road, Dubai', country: 'AE' },
  { name: 'Al Noor Trading Co.', address: 'Industrial Area 2, Sharjah', country: 'AE' },
  { name: 'City Electronics LLC', address: 'Shop 18, Naif Road, Deira, Dubai', country: 'AE' },
  { name: 'Gulf Homeware Trading LLC', address: 'Plot 598-102, Dubai Investment Park', country: 'AE' },
  { name: 'Zenith Spices Trading', address: 'Ras Al Khor Industrial 2, Dubai', country: 'AE' },
];

const CARRIERS = [
  {
    name: 'MSC Mediterranean Shipping Company',
    bl: 'MEDU',
    owner: 'MSKU',
    vessels: ['MSC ARINA', 'MSC NOA', 'MSC TESSA'],
  },
  { name: 'Maersk A/S', bl: 'MAEU', owner: 'MRKU', vessels: ['MAERSK ESSEN', 'MAERSK ELBA'] },
  { name: 'CMA CGM', bl: 'CMDU', owner: 'CMAU', vessels: ['CMA CGM TIGRIS', 'CMA CGM AMBER'] },
  { name: 'Hapag-Lloyd AG', bl: 'HLCU', owner: 'HLXU', vessels: ['BERLIN EXPRESS', 'AL ZUBARA'] },
  { name: 'Ocean Network Express', bl: 'ONEY', owner: 'TCNU', vessels: ['ONE HARMONY', 'ONE OLYMPUS'] },
] as const;

const PORTS = [
  'Jebel Ali, United Arab Emirates',
  'Mundra, India',
  'Nhava Sheva, India',
  'Chennai, India',
  'Ningbo, China',
  'Qingdao, China',
  'Shanghai, China',
  'Hamburg, Germany',
  'Jeddah, Saudi Arabia',
  'Dammam, Saudi Arabia',
  'Port Said, Egypt',
  'Ambarli, Turkey',
];

const AIRPORTS = ['DXB', 'DWC', 'FRA', 'LHR', 'CDG', 'BOM', 'MAA', 'PVG', 'NBO', 'RUH', 'CAI', 'IST'];
const AIRLINES = [
  { name: 'Emirates SkyCargo', prefix: '176', code: 'EK' },
  { name: 'Lufthansa Cargo', prefix: '020', code: 'LH' },
  { name: 'Qatar Airways Cargo', prefix: '157', code: 'QR' },
  { name: 'Etihad Cargo', prefix: '607', code: 'EY' },
] as const;

const GOODS = [
  { description: 'Welded steel pipes', hs: '7306.30', unit: 'bundles', packaging: 'BUNDLES', kgPer: 430 },
  { description: 'Cotton fabric rolls', hs: '5208.12', unit: 'rolls', packaging: 'ROLLS', kgPer: 48 },
  { description: 'Wooden dining tables', hs: '9403.60', unit: 'cartons', packaging: 'CARTONS', kgPer: 62 },
  { description: 'Ceramic floor tiles', hs: '6907.21', unit: 'pallets', packaging: 'PALLETS', kgPer: 980 },
  {
    description: 'Mobile phone accessories',
    hs: '8517.79',
    unit: 'cartons',
    packaging: 'CARTONS',
    kgPer: 14,
  },
  {
    description: 'Plastic pipes and fittings',
    hs: '3917.23',
    unit: 'bundles',
    packaging: 'BUNDLES',
    kgPer: 120,
  },
  { description: 'Industrial pumps', hs: '8413.70', unit: 'crates', packaging: 'CRATES', kgPer: 640 },
  { description: 'Dried spices (cumin seeds)', hs: '0909.31', unit: 'bags', packaging: 'BAGS', kgPer: 50 },
] as const;

const pad = (n: number, width: number) => String(n).padStart(width, '0');

export function containerNumber(owner: string, serial: number): string {
  const base = `${owner}${pad(serial % 1_000_000, 6)}`;
  return `${base}${containerCheckDigit(base)}`;
}

export function awbNumber(prefix: string, serial7: number): string {
  const s = pad(serial7 % 10_000_000, 7);
  return `${prefix}-${s}${Number(s) % 7}`;
}

const isoDate = (r: Rng, month = 10) => `2026-${pad(month, 2)}-${pad(r.int(1, 28), 2)}`;
const round = (n: number, d = 0) => Math.round(n * 10 ** d) / 10 ** d;

// ---------- Builders ----------

function containers(r: Rng, owner: string, count: number, packages: number, totalKg: number): Container[] {
  const out: Container[] = [];
  let leftPackages = packages;
  let leftKg = totalKg;
  for (let i = 0; i < count; i++) {
    const last = i === count - 1;
    const p = last ? leftPackages : Math.floor(packages / count);
    const kg = last ? round(leftKg, 1) : round(totalKg / count, 1);
    leftPackages -= p;
    leftKg -= kg;
    out.push({
      number: containerNumber(owner, r.int(100_000, 999_999)),
      seal: pad(r.int(1_000_000, 9_999_999), 7),
      type: r.pick(['20GP', '40GP', '40HC']),
      packages: p,
      grossWeightKg: kg,
      volumeCbm: round(r.int(180, 680) / 10, 1),
    });
  }
  return out;
}

export function billOfLading(seed: number, over: Partial<BillOfLading> = {}): BillOfLading {
  const r = rng(seed);
  const carrier = r.pick(CARRIERS);
  const goods = r.pick(GOODS);
  const packagesTotal = r.int(8, 1200);
  const gross = round(packagesTotal * goods.kgPer * (0.9 + r.next() * 0.2), 1);
  const count = r.int(1, seed % 7 === 0 ? 6 : 2);
  const cs = containers(r, carrier.owner, count, packagesTotal, gross);
  const sea = seed % 9 === 0;
  return {
    kind: 'bill_of_lading',
    id: `bl-${pad(seed, 3)}`,
    layout: seed % 4,
    language: 'en',
    title: sea ? 'SEA WAYBILL' : 'BILL OF LADING',
    isDraft: seed % 3 === 0,
    blKind: sea ? 'sea_waybill' : seed % 5 === 0 ? 'house' : 'master',
    blNumber: `${carrier.bl}${r.int(1_000_000, 9_999_999)}`,
    carrier: carrier.name,
    shipper: r.pick(SHIPPERS),
    consignee: r.pick(CONSIGNEES),
    notify: { name: 'Same as consignee', address: '', country: '' },
    vessel: r.pick(carrier.vessels),
    voyage: `${r.int(400, 499)}${r.pick(['W', 'E', 'N', 'S'])}`,
    portOfLoading: r.pick(PORTS.slice(2)),
    portOfDischarge: r.pick(PORTS.slice(0, 2)),
    containers: cs,
    packagesTotal,
    packageType: goods.packaging,
    grossWeightKgTotal: round(
      cs.reduce((s, c) => s + c.grossWeightKg, 0),
      1,
    ),
    volumeCbmTotal: round(
      cs.reduce((s, c) => s + c.volumeCbm, 0),
      1,
    ),
    goodsDescription: goods.description,
    hsCodes: [goods.hs],
    freightTerms: r.pick(['prepaid', 'collect'] as const),
    issueDate: isoDate(r),
    onBoardDate: isoDate(r),
    originals: r.pick([0, 3]),
    ...over,
  };
}

export function airWaybill(seed: number, over: Partial<AirWaybill> = {}): AirWaybill {
  const r = rng(seed);
  const airline = r.pick(AIRLINES);
  const from = r.pick(AIRPORTS);
  const to = r.pick(AIRPORTS.filter((a) => a !== from));
  const pieces = r.int(1, 40);
  const gross = round(pieces * r.int(8, 120) * 1.0, 1);
  const date = isoDate(r);
  const house = seed % 2 === 0;
  return {
    kind: 'air_waybill',
    id: `awb-${pad(seed, 3)}`,
    layout: seed % 2,
    language: 'en',
    awbNumber: awbNumber(airline.prefix, r.int(1_000_000, 9_999_999)),
    hawbNumber: house ? `KCS${r.int(100_000, 999_999)}` : null,
    airline: airline.name,
    shipper: r.pick(SHIPPERS),
    consignee: r.pick(CONSIGNEES),
    airportOfDeparture: from,
    airportOfDestination: to,
    flights: [{ flight: `${airline.code}${r.int(10, 999)}`, date }],
    pieces,
    grossWeightKg: gross,
    chargeableWeightKg: round(Math.max(gross, gross * (1 + r.next() * 0.4)), 1),
    natureOfGoods: r.pick(GOODS).description,
    chargesTerms: r.pick(['prepaid', 'collect'] as const),
    issueDate: date,
    ...over,
  };
}

export function commercialInvoice(seed: number, over: Partial<CommercialInvoice> = {}): CommercialInvoice {
  const r = rng(seed);
  const n = r.int(1, 5);
  const lines: InvoiceLine[] = [];
  for (let i = 0; i < n; i++) {
    const g = r.pick(GOODS);
    const quantity = r.int(5, 500);
    const unitPrice = round(r.int(150, 98_000) / 100, 2);
    lines.push({
      description: g.description,
      hsCode: g.hs,
      quantity,
      unit: g.unit,
      unitPrice,
      amount: round(quantity * unitPrice, 2),
      countryOfOrigin: r.pick(['CN', 'IN', 'AE', 'DE', 'TR', 'EG', 'SA']),
    });
  }
  const subtotal = round(
    lines.reduce((s, l) => s + l.amount, 0),
    2,
  );
  const incoterm = r.pick(['FOB', 'CFR', 'CIF', 'EXW', 'DAP']);
  const freight = incoterm === 'CFR' || incoterm === 'CIF' ? round(r.int(40_000, 400_000) / 100, 2) : 0;
  const insurance = incoterm === 'CIF' ? round(subtotal * 0.003, 2) : 0;
  const packages = r.int(4, 900);
  const net = round(packages * r.int(10, 400), 1);
  return {
    kind: 'commercial_invoice',
    id: `ci-${pad(seed, 3)}`,
    layout: seed % 3,
    language: 'en',
    invoiceNumber: `${r.pick(['INV', 'CI', 'EXP'])}-${r.int(2026, 2026)}-${r.int(100, 9999)}`,
    invoiceDate: isoDate(r),
    seller: r.pick(SHIPPERS),
    buyer: r.pick(CONSIGNEES),
    currency: r.pick(['USD', 'USD', 'EUR', 'AED']),
    incoterm,
    lines,
    subtotal,
    freight,
    insurance,
    total: round(subtotal + freight + insurance, 2),
    packagesTotal: packages,
    grossWeightKg: round(net * 1.04, 1),
    netWeightKg: net,
    shipping: shippingDetails(seed),
    ...over,
  };
}

/** Drawn from their own generator, so adding them left the other invoice values unchanged. */
function shippingDetails(seed: number): CommercialInvoice['shipping'] {
  const r = rng(seed + 50_000);
  if (r.next() < 0.35) return null;
  const carrier = r.pick(CARRIERS);
  return {
    notify: r.pick(CONSIGNEES),
    vessel: `${r.pick(carrier.vessels)} V.${r.int(100, 999)}${r.pick(['E', 'W', 'N', 'S'])}`,
    portOfLoading: r.pick(PORTS.slice(2)),
    portOfDischarge: r.pick(PORTS.slice(0, 2)),
  };
}

export function packingList(seed: number, over: Partial<PackingList> = {}): PackingList {
  const r = rng(seed);
  const g = r.pick(GOODS);
  const groups = r.int(1, 4);
  const packages: PackingList['packages'] = [];
  for (let i = 0; i < groups; i++) {
    const count = r.int(4, 300);
    const net = round(count * g.kgPer * 0.95, 1);
    packages.push({
      marks: `${r.pick(['KCS', 'GSW', 'BW', 'OF'])}/${pad(i + 1, 2)}`,
      type: g.packaging,
      count,
      netWeightKg: net,
      grossWeightKg: round(net * 1.03, 1),
    });
  }
  const carrier = r.pick(CARRIERS);
  const containerCount = r.int(1, 2);
  return {
    kind: 'packing_list',
    id: `pl-${pad(seed, 3)}`,
    layout: seed % 2,
    language: 'en',
    reference: `PL-${r.int(1000, 9999)}`,
    date: isoDate(r),
    shipper: r.pick(SHIPPERS),
    consignee: r.pick(CONSIGNEES),
    packages,
    totals: {
      packages: packages.reduce((s, p) => s + p.count, 0),
      netWeightKg: round(
        packages.reduce((s, p) => s + p.netWeightKg, 0),
        1,
      ),
      grossWeightKg: round(
        packages.reduce((s, p) => s + p.grossWeightKg, 0),
        1,
      ),
      volumeCbm: round(r.int(80, 670) / 10, 1),
    },
    containerNumbers: Array.from({ length: containerCount }, () =>
      containerNumber(carrier.owner, r.int(100_000, 999_999)),
    ),
    sealNumbers: Array.from({ length: containerCount }, () => pad(r.int(1_000_000, 9_999_999), 7)),
    goodsDescription: g.description,
    ports: (() => {
      const p = rng(seed + 50_000);
      return p.next() < 0.5
        ? null
        : { portOfLoading: p.pick(PORTS.slice(2)), portOfDischarge: p.pick(PORTS.slice(0, 2)) };
    })(),
    ...over,
  };
}

export function certificateOfOrigin(
  seed: number,
  over: Partial<CertificateOfOrigin> = {},
): CertificateOfOrigin {
  const r = rng(seed);
  const exporter = r.pick(SHIPPERS);
  const g = r.pick(GOODS);
  return {
    kind: 'certificate_of_origin',
    id: `coo-${pad(seed, 3)}`,
    layout: 0,
    language: 'en',
    certificateNumber: `COO/${r.int(2026, 2026)}/${r.int(10_000, 99_999)}`,
    issuingBody: r.pick([
      'Dubai Chamber',
      'China Council for the Promotion of International Trade',
      'Indian Chamber of Commerce',
      'Riyadh Chamber',
    ]),
    exporter,
    consignee: r.pick(CONSIGNEES),
    countryOfOrigin: exporter.country,
    transportDetails: `By sea from ${r.pick(PORTS.slice(2))} to ${r.pick(PORTS.slice(0, 2))}`,
    goods: [
      {
        description: g.description,
        hsCode: g.hs,
        quantity: `${r.int(10, 900)} ${g.unit}`,
        grossWeightKg: round(r.int(800, 24_000), 0),
      },
    ],
    invoiceReference: `INV-2026-${r.int(100, 9999)}`,
    issueDate: isoDate(r),
    ...over,
  };
}

export function arrivalNotice(seed: number, over: Partial<ArrivalNotice> = {}): ArrivalNotice {
  const r = rng(seed);
  const carrier = r.pick(CARRIERS);
  const packages = r.int(10, 900);
  return {
    kind: 'arrival_notice',
    id: `an-${pad(seed, 3)}`,
    layout: 0,
    language: 'en',
    carrier: carrier.name,
    blNumber: `${carrier.bl}${r.int(1_000_000, 9_999_999)}`,
    vessel: r.pick(carrier.vessels),
    voyage: `${r.int(400, 499)}W`,
    eta: isoDate(r, 11),
    portOfDischarge: 'Jebel Ali, United Arab Emirates',
    consignee: r.pick(CONSIGNEES),
    containers: containers(r, carrier.owner, r.int(1, 3), packages, round(packages * 20.5, 1)),
    freeTimeDays: r.pick([4, 7, 10, 14]),
    charges: [
      { description: 'Terminal handling charges', amount: r.int(600, 1200), currency: 'AED' },
      { description: 'Delivery order fee', amount: r.int(250, 600), currency: 'AED' },
    ],
    ...over,
  };
}

export function deliveryOrder(seed: number, over: Partial<DeliveryOrder> = {}): DeliveryOrder {
  const r = rng(seed);
  const carrier = r.pick(CARRIERS);
  return {
    kind: 'delivery_order',
    id: `do-${pad(seed, 3)}`,
    layout: 0,
    language: 'en',
    doNumber: `DO-${r.int(100_000, 999_999)}`,
    blNumber: `${carrier.bl}${r.int(1_000_000, 9_999_999)}`,
    containers: Array.from({ length: r.int(1, 3) }, () =>
      containerNumber(carrier.owner, r.int(100_000, 999_999)),
    ),
    validUntil: isoDate(r, 11),
    issuedTo: r.pick(CONSIGNEES).name,
    releasingParty: `${carrier.name}, Jebel Ali`,
    ...over,
  };
}

// ---------- The KCS-10342 set (09-demo §1.5: one fail, "Digits swapped on B/L", and 11 matches) ----------

const GSW = SHIPPERS[0]!;
const MUNDRA = CONSIGNEES[0]!;
const KCS_CONTAINER: Container = {
  number: 'MSKU4821930',
  seal: '0094412',
  type: '40GP',
  packages: 42,
  grossWeightKg: 18_400,
  volumeCbm: 38.5,
};

export const KCS_10342 = {
  bl: billOfLading(10342, {
    id: 'kcs-10342-draft-bl',
    layout: 2,
    isDraft: true,
    blKind: 'master',
    title: 'BILL OF LADING',
    blNumber: 'MEDU7724519',
    carrier: 'MSC Mediterranean Shipping Company',
    shipper: GSW,
    consignee: MUNDRA,
    notify: MUNDRA,
    vessel: 'MSC TESSA',
    voyage: '446E',
    portOfLoading: 'Jebel Ali, United Arab Emirates',
    portOfDischarge: 'Mundra, India',
    containers: [KCS_CONTAINER],
    packagesTotal: 42,
    packageType: 'BUNDLES',
    grossWeightKgTotal: 18_400,
    volumeCbmTotal: 38.5,
    goodsDescription: 'Welded steel pipes',
    hsCodes: ['7306.30'],
    freightTerms: 'prepaid',
    issueDate: '2026-10-26',
    onBoardDate: '2026-10-30',
    originals: 3,
  }),
  packingList: packingList(10342, {
    id: 'kcs-10342-packing-list',
    layout: 1,
    reference: 'GSW-PL-2210',
    date: '2026-10-24',
    shipper: GSW,
    consignee: MUNDRA,
    packages: [
      { marks: 'GSW/MUN/01-42', type: 'BUNDLES', count: 42, netWeightKg: 17_860, grossWeightKg: 18_040 },
    ],
    totals: { packages: 42, netWeightKg: 17_860, grossWeightKg: 18_040, volumeCbm: null },
    containerNumbers: ['MSKU4821930'],
    sealNumbers: ['0094412'],
    goodsDescription: 'Welded steel pipes, 6 m lengths',
    ports: { portOfLoading: 'Jebel Ali, United Arab Emirates', portOfDischarge: 'Mundra, India' },
  }),
  invoice: commercialInvoice(10342, {
    id: 'kcs-10342-commercial-invoice',
    layout: 0,
    invoiceNumber: 'GSW-INV-2210',
    invoiceDate: '2026-10-24',
    seller: GSW,
    buyer: MUNDRA,
    currency: 'USD',
    incoterm: 'CFR',
    lines: [
      {
        description: 'Welded steel pipes, galvanised',
        hsCode: '7306.30',
        quantity: 42,
        unit: 'bundles',
        unitPrice: 612.5,
        amount: 25_725,
        countryOfOrigin: 'AE',
      },
    ],
    subtotal: 25_725,
    freight: 1_850,
    insurance: 0,
    total: 27_575,
    packagesTotal: 42,
    grossWeightKg: 18_040,
    netWeightKg: null,
    shipping: {
      notify: MUNDRA,
      vessel: 'MSC TESSA 446E',
      portOfLoading: 'Jebel Ali, United Arab Emirates',
      portOfDischarge: 'Mundra, India',
    },
  }),
};

/** The carrier's corrected draft (02 §3.2 edge case 4): the weight fixed to 18,040 kg. */
export const KCS_10342_CORRECTED_BL = billOfLading(10342, {
  ...KCS_10342.bl,
  id: 'kcs-10342-draft-bl-v2',
  containers: [{ ...KCS_CONTAINER, grossWeightKg: 18_040 }],
  grossWeightKgTotal: 18_040,
});

// ---------- Arabic documents (02 §3.2 edge case 3, 10-testing §4.1: at least 3 per type that occurs in Arabic) ----------

export const ARABIC_SELLERS: Party[] = [
  { name: 'مصنع الوطنية للبلاستيك', address: 'المدينة الصناعية الثانية، الرياض', country: 'SA' },
  { name: 'شركة الخليج للصلب ذ.م.م', address: 'المنطقة الحرة بجبل علي، دبي', country: 'AE' },
  { name: 'شركة القاهرة للأقطان', address: 'مدينة نصر، القاهرة', country: 'EG' },
];
export const ARABIC_BUYERS: Party[] = [
  { name: 'مؤسسة المجد التجارية', address: 'القوز الصناعية ٣، دبي', country: 'AE' },
  { name: 'شركة النور للتجارة', address: 'المنطقة الصناعية ٢، الشارقة', country: 'AE' },
  { name: 'مؤسسة الريان للمواد الغذائية', address: 'رأس الخور، دبي', country: 'AE' },
];
const ARABIC_GOODS = [
  { description: 'أنابيب بلاستيكية وملحقاتها', hs: '3917.23', unit: 'ربطة' },
  { description: 'أنابيب فولاذية ملحومة', hs: '7306.30', unit: 'ربطة' },
  { description: 'أقمشة قطنية', hs: '5208.12', unit: 'لفة' },
];

export function arabicInvoice(seed: number, i: number): CommercialInvoice {
  const base = commercialInvoice(seed);
  const g = ARABIC_GOODS[i % ARABIC_GOODS.length]!;
  const quantity = 20 + i * 7;
  const unitPrice = 145.5 + i * 10;
  const amount = round(quantity * unitPrice, 2);
  return {
    ...base,
    id: `ci-ar-${pad(seed, 3)}`,
    language: 'ar',
    seller: ARABIC_SELLERS[i % ARABIC_SELLERS.length]!,
    buyer: ARABIC_BUYERS[i % ARABIC_BUYERS.length]!,
    currency: i === 1 ? 'SAR' : 'AED',
    incoterm: 'CFR',
    lines: [
      {
        description: g.description,
        hsCode: g.hs,
        quantity,
        unit: g.unit,
        unitPrice,
        amount,
        countryOfOrigin: ARABIC_SELLERS[i % 3]!.country,
      },
    ],
    subtotal: amount,
    freight: 1200,
    insurance: 0,
    total: round(amount + 1200, 2),
  };
}

export function arabicCertificate(seed: number, i: number): CertificateOfOrigin {
  const base = certificateOfOrigin(seed);
  const exporter = ARABIC_SELLERS[i % ARABIC_SELLERS.length]!;
  const g = ARABIC_GOODS[i % ARABIC_GOODS.length]!;
  return {
    ...base,
    id: `coo-ar-${pad(seed, 3)}`,
    language: 'ar',
    issuingBody: ['غرفة الرياض', 'غرفة دبي', 'الغرفة التجارية بالقاهرة'][i % 3]!,
    exporter,
    consignee: ARABIC_BUYERS[i % ARABIC_BUYERS.length]!,
    countryOfOrigin: exporter.country,
    transportDetails: 'بحراً من ميناء جدة إلى ميناء جبل علي',
    goods: [
      {
        description: g.description,
        hsCode: g.hs,
        quantity: `${30 + i} ${g.unit}`,
        grossWeightKg: 4200 + i * 500,
      },
    ],
  };
}

const DAMMAM_STEEL: Party = {
  name: 'Dammam Steel Fabricators',
  address: '2nd Industrial City, Dammam',
  country: 'SA',
};

/**
 * Demo scenario 3 (09 §3.3): Gulf Steel Works sends the KCS-10336 documents in one PDF. The draft B/L
 * says 46,500 kg, the packing list and the invoice 45,600 kg: a weight mismatch to catch before filing.
 */
export const KCS_10336_SCENARIO = {
  bl: billOfLading(10336, {
    id: 'kcs-10336-draft-bl',
    layout: 1,
    isDraft: true,
    blKind: 'master',
    title: 'BILL OF LADING',
    blNumber: 'HLCU7736100',
    carrier: 'Hapag-Lloyd',
    shipper: GSW,
    consignee: DAMMAM_STEEL,
    notify: DAMMAM_STEEL,
    vessel: 'AL RIFFA',
    voyage: '044W',
    portOfLoading: 'Jebel Ali, United Arab Emirates',
    portOfDischarge: 'Dammam, Saudi Arabia',
    containers: [],
    packagesTotal: 12,
    packageType: 'PIECES',
    grossWeightKgTotal: 46_500,
    volumeCbmTotal: 61.2,
    goodsDescription: 'Steel beams (breakbulk)',
    hsCodes: ['7216.33'],
    freightTerms: 'prepaid',
    issueDate: '2026-10-27',
    onBoardDate: '2026-11-03',
    originals: 3,
  }),
  packingList: packingList(10336, {
    id: 'kcs-10336-packing-list',
    layout: 0,
    reference: 'GSW-PL-2234',
    date: '2026-10-26',
    shipper: GSW,
    consignee: DAMMAM_STEEL,
    packages: [
      { marks: 'GSW/DMM/01-12', type: 'PIECES', count: 12, netWeightKg: 45_380, grossWeightKg: 45_600 },
    ],
    totals: { packages: 12, netWeightKg: 45_380, grossWeightKg: 45_600, volumeCbm: 61.2 },
    containerNumbers: [],
    sealNumbers: [],
    goodsDescription: 'Steel beams, HEA 300, 12 m lengths',
    ports: { portOfLoading: 'Jebel Ali, United Arab Emirates', portOfDischarge: 'Dammam, Saudi Arabia' },
  }),
  invoice: commercialInvoice(10336, {
    id: 'kcs-10336-commercial-invoice',
    layout: 1,
    invoiceNumber: 'GSW-INV-2234',
    invoiceDate: '2026-10-26',
    seller: GSW,
    buyer: DAMMAM_STEEL,
    currency: 'USD',
    incoterm: 'FOB',
    lines: [
      {
        description: 'Steel beams HEA 300, 12 m',
        hsCode: '7216.33',
        quantity: 12,
        unit: 'pieces',
        unitPrice: 3_150,
        amount: 37_800,
        countryOfOrigin: 'AE',
      },
    ],
    subtotal: 37_800,
    freight: 0,
    insurance: 0,
    total: 37_800,
    packagesTotal: 12,
    grossWeightKg: 45_600,
    netWeightKg: 45_380,
    shipping: {
      notify: DAMMAM_STEEL,
      vessel: 'AL RIFFA 044W',
      portOfLoading: 'Jebel Ali, United Arab Emirates',
      portOfDischarge: 'Dammam, Saudi Arabia',
    },
  }),
};

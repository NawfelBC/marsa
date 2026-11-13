import type { DemoOrganization } from './identity';
import { CONTACT_SUPPLIERS, KONKAN_CONTACTS } from './supplier-contacts';
import type { DemoObservation } from './rate-memory';
import type { ScenarioEmail } from './scenarios';

// Rate procurement in the demo (M15, B259): twelve fictional suppliers of the demo company (shipping
// lines, NVOCCs, an overseas agent, truckers), the lanes they quoted before (rate memory), the two demo
// requests, and how each supplier answers them. Every name and domain is fictional; check before walk-in
// demos that no real company uses them (B92). Dates are written as `{{date+N}}` ("13 November 2026") or
// `{{day+N}}` ("Fri 13 Nov"), N days after the demo's today, so replies stay current after a reset and
// recorded AI answers still match (D21).

const fictional = (
  key: string,
  name: string,
  type: 'carrier' | 'nvocc' | 'agent' | 'trucker',
  country: string,
  city: string,
  domain: string,
  covers: string[],
): DemoOrganization => ({
  key,
  name,
  kind: 'partner_agent',
  country,
  city,
  emails: [`rates@${domain}.example`],
  tags: [...covers, ...(type === 'agent' ? [] : [type])],
});

export const PROCUREMENT_SUPPLIERS: DemoOrganization[] = [
  // Sea, the DG export to Rotterdam (scenario 11).
  fictional('sp_meridian', 'Meridian Container Line', 'carrier', 'AE', 'Dubai', 'meridiancl', []),
  fictional('sp_saltmarsh', 'Saltmarsh Shipping', 'carrier', 'AE', 'Dubai', 'saltmarshshipping', []),
  fictional('sp_eastgate', 'Eastgate Feeder Lines', 'carrier', 'AE', 'Khor Fakkan', 'eastgatefeeder', []),
  fictional('sp_blueharbour', 'Blue Harbour Lines', 'nvocc', 'AE', 'Dubai', 'blueharbourlines', []),
  fictional('sp_coralbay', 'Coral Bay Logistics', 'nvocc', 'AE', 'Dubai', 'coralbaylogistics', []),
  fictional('sp_dhowpoint', 'Dhow Point Shipping', 'nvocc', 'AE', 'Sharjah', 'dhowpoint', []),
  // Air, the Shanghai import (scenario 12), with Sino Bridge and Pearl River Pacific.
  fictional('sp_yangtze', 'Yangtze Air Logistics', 'agent', 'CN', 'Shanghai', 'yangtzeair', ['asia']),
  // Truckers and agents for other lanes.
  fictional('sp_hattaridge', 'Hatta Ridge Haulage', 'trucker', 'AE', 'Dubai', 'hattaridge', ['gcc']),
  fictional('sp_sharqiya', 'Sharqiya Overland Freight', 'trucker', 'OM', 'Sohar', 'sharqiyaoverland', [
    'gcc',
  ]),
  fictional('sp_levant', 'Levant Gate Logistics', 'agent', 'JO', 'Amman', 'levantgate', ['middle_east']),
  fictional('sp_bosphorus', 'Bosphorus Link Cargo', 'agent', 'TR', 'Istanbul', 'bosphoruslink', ['TR']),
  {
    ...fictional('sp_konkan', 'Konkan Coast Agencies', 'agent', 'IN', 'Mumbai', 'konkancoast', ['india']),
    emails: KONKAN_CONTACTS.map((c) => c.email!),
    contacts: KONKAN_CONTACTS,
  },
  // Per-leg contacts (B271): four suppliers whose people each handle a part of a shipment.
  ...CONTACT_SUPPLIERS,
  // B282: two or more per region a live demo request reached with fewer than two (Qatar, the US, KSA
  // trucking, Pakistan, Egypt, South Africa). Names sort after the first 20 known suppliers (B275), and
  // none covers the scenario lanes (Jebel Ali → Rotterdam by sea, Shanghai → Dubai by air).
  fictional('sp_wakrah', 'Wakrah Freight Services', 'agent', 'QA', 'Al Wakrah', 'wakrahfreight', ['QA']),
  fictional('sp_zubarah', 'Zubarah Customs & Logistics', 'agent', 'QA', 'Doha', 'zubarahlogistics', ['QA']),
  fictional('sp_westbrook', 'Westbrook Air Logistics', 'agent', 'US', 'New York', 'westbrookair', ['US']),
  fictional('sp_yorkline', 'Yorkline Cargo USA', 'agent', 'US', 'Chicago', 'yorklinecargo', ['US']),
  fictional('sp_wadifatima', 'Wadi Fatima Haulage', 'trucker', 'SA', 'Jeddah', 'wadifatimahaulage', ['ksa']),
  fictional('sp_yamamah', 'Yamamah Road Carriers', 'trucker', 'SA', 'Riyadh', 'yamamahroad', ['ksa']),
  fictional('sp_westwharf', 'Westwharf Shipping Agency', 'agent', 'PK', 'Karachi', 'westwharfagency', ['PK']),
  fictional('sp_zamzama', 'Zamzama Cargo Agencies', 'agent', 'PK', 'Karachi', 'zamzamacargo', ['PK']),
  fictional('sp_zamalek', 'Zamalek Freight Agency', 'agent', 'EG', 'Cairo', 'zamalekfreight', ['EG']),
  fictional('sp_wadinile', 'Wadi Nile Cargo', 'agent', 'EG', 'Alexandria', 'wadinilecargo', ['EG']),
  fictional('sp_umhlanga', 'Umhlanga Freight Partners', 'agent', 'ZA', 'Durban', 'umhlangafreight', ['ZA']),
  fictional('sp_umgeni', 'Umgeni Logistics', 'agent', 'ZA', 'Durban', 'umgenilogistics', ['ZA']),
];

export const PROCUREMENT_SUPPLIER_KEYS = PROCUREMENT_SUPPLIERS.map((s) => s.key);

const RTM = {
  origin: ['AEJEA', 'Jebel Ali'] as [string, string],
  destination: ['NLRTM', 'Rotterdam'] as [string, string],
};
const bought = (
  party: string,
  daysAgo: number,
  price: number,
  extra: Partial<DemoObservation> = {},
): DemoObservation => ({
  daysAgo,
  kind: 'bought',
  party,
  mode: 'sea_fcl',
  ...RTM,
  unit: 'per_20',
  equipment: '20GP',
  price,
  currency: 'USD',
  validToDays: null,
  sourceKind: 'partner_reply',
  ...extra,
});

/**
 * What these suppliers quoted before (rate memory): the lanes their reasons name ("Quoted Jebel Ali →
 * Rotterdam sea 4 times"). All expired or too old to price from, so they only rank the suppliers.
 */
export const PROCUREMENT_HISTORY: DemoObservation[] = [
  bought('sp_meridian', 75, 1_090),
  bought('sp_meridian', 68, 1_120),
  bought('sp_meridian', 64, 1_140),
  bought('sp_meridian', 61, 1_160),
  bought('sp_saltmarsh', 70, 1_240),
  bought('sp_saltmarsh', 62, 1_260),
  bought('sp_blueharbour', 72, 1_110),
  bought('sp_blueharbour', 66, 1_130),
  bought('sp_blueharbour', 63, 1_150),
  bought('sp_coralbay', 69, 1_050),
  bought('sp_coralbay', 62, 1_070),
  bought('sp_eastgate', 65, 980),
  bought('sp_dhowpoint', 67, 1_100),
  bought('eu_rotterdam', 71, 1_780, { unit: 'per_20', price: 1_780 }),
  {
    daysAgo: 74,
    kind: 'bought',
    party: 'sp_yangtze',
    mode: 'air',
    origin: ['CNPVG', 'Shanghai'],
    destination: ['AEDXB', 'Dubai'],
    unit: 'per_kg',
    equipment: null,
    price: 4.2,
    currency: 'USD',
    validToDays: null,
    sourceKind: 'partner_reply',
  },
];

// ---------- The two demo requests ----------

export const DG_EXPORT_RFQ: ScenarioEmail = {
  mailbox: 'quotes',
  fromAddress: 'logistics@arabianbuildingsuppl.example',
  fromName: 'Lina Haddad',
  subject: 'RFQ: 2 x 20ft DG paint Jebel Ali to Rotterdam',
  bodyText: [
    'Dear Kanzara team,',
    '',
    'Please quote 2 x 20ft containers of paint (dangerous goods) from our warehouse in Jebel Ali to our buyer in Rotterdam.',
    '',
    'Cargo: 160 drums of water-based paint, Class 3, UN 1263, PG III',
    'Gross weight: 34,800 kg in total (17,400 kg per container)',
    'Incoterm: DAP, door delivery to the buyer’s warehouse in the Rotterdam port area (not cleared)',
    'Cargo ready: {{day+5}}',
    '',
    'MSDS attached on request. Please send your best all-in rate.',
    '',
    'Regards,',
    'Lina Haddad',
    'Arabian Building Supplies',
  ].join('\n'),
  attachments: [],
};

export const AIR_IMPORT_RFQ: ScenarioEmail = {
  mailbox: 'quotes',
  fromAddress: 'ops@zenithelectronics.ae',
  fromName: 'Li Wei',
  subject: 'Air import Shanghai to Dubai, 6 pallets',
  bodyText: [
    'Hi,',
    '',
    'We have an air shipment from Shanghai Pudong airport (PVG) to Dubai airport (DXB):',
    '6 pallets, 120 x 100 x 110 cm each, total 1,450 kg, mobile phone accessories (no batteries).',
    'EXW our supplier’s factory in Shanghai (pick-up needed), ready {{day+8}}.',
    '',
    'Please quote door to door to our warehouse in Dubai Silicon Oasis, with transit time.',
    '',
    'Thanks,',
    'Li Wei',
    'Zenith Electronics',
  ].join('\n'),
  attachments: [],
};

// ---------- How each supplier answers ----------

export type ReplyChannel = 'email' | 'whatsapp' | 'silent';

export interface ReplyAttachmentSpec {
  kind: 'pdf' | 'xlsx';
  filename: string;
  /** PDF: a title and lines; Excel: a preamble, a header row and rows. */
  title?: string;
  lines?: string[];
  preamble?: string[];
  header?: string[];
  rows?: Array<Array<string | number>>;
}

export interface SupplierReplyScript {
  scenario: 'dg_sea_export' | 'air_import';
  /** The supplier's fixtures key. */
  supplier: string;
  /** Seconds after the requests went out, at the normal demo pace (1–3 minutes). */
  afterSeconds: number;
  channel: ReplyChannel;
  /** For an email, its body; for WhatsApp, the text the presenter pastes in "Add reply". */
  body: string;
  attachment?: ReplyAttachmentSpec;
}

/** Which scenario a rate request belongs to, by its lane. */
export function replyScenarioOf(lane: {
  mode: string | null;
  originCode: string | null;
  destinationCode: string | null;
}): SupplierReplyScript['scenario'] | null {
  if (lane.mode === 'sea_fcl' && lane.originCode === 'AEJEA' && lane.destinationCode === 'NLRTM')
    return 'dg_sea_export';
  if (lane.mode === 'air' && lane.originCode === 'CNPVG' && lane.destinationCode === 'AEDXB')
    return 'air_import';
  return null;
}

export const SUPPLIER_REPLY_SCRIPTS: SupplierReplyScript[] = [
  // ---- Scenario 11: 2 × 20′ DG paint, Jebel Ali → Rotterdam ----
  {
    scenario: 'dg_sea_export',
    supplier: 'sp_meridian',
    afterSeconds: 35,
    channel: 'email',
    body: [
      'Dear Reema,',
      '',
      'Thanks for the enquiry. We can accept the Class 3 UN1263 cargo. Our offer for 2 x 20DV Jebel Ali to Rotterdam:',
      '',
      'Ocean freight: USD 1,180 per 20ft',
      'BAF: USD 165 per 20ft',
      'DG surcharge: USD 240 per 20ft',
      'THC Jebel Ali: AED 840 per 20ft',
      'B/L fee: AED 275 per B/L',
      '',
      'Routing: via Salalah, transit 24 days.',
      'Free time at Rotterdam: 14 days combined demurrage and detention.',
      'Validity: until {{date+21}}.',
      'Destination charges for consignee account.',
      '',
      'Best regards,',
      'Omar Siddiqui',
      'Meridian Container Line, Dubai',
    ].join('\n'),
  },
  {
    scenario: 'dg_sea_export',
    supplier: 'sp_coralbay',
    afterSeconds: 55,
    channel: 'email',
    body: [
      'Hi Reema,',
      '',
      'Good rate for you on this one:',
      'O/F USD 1,090/20ft + BAF USD 150/20ft + DG USD 230/20ft',
      'Transit 26 days via Jeddah. 14 days free at destination.',
      'Valid till {{date+25}}.',
      '',
      'Rgds,',
      'Faisal',
      'Coral Bay Logistics',
    ].join('\n'),
  },
  {
    scenario: 'dg_sea_export',
    supplier: 'sp_saltmarsh',
    afterSeconds: 80,
    channel: 'email',
    body: [
      'Dear Kanzara Cargo team,',
      '',
      'Please find our rate sheet attached for the DG shipment to Rotterdam.',
      '',
      'Kind regards,',
      'Saltmarsh Shipping pricing desk',
    ].join('\n'),
    attachment: {
      kind: 'pdf',
      filename: 'Saltmarsh rate offer Jebel Ali Rotterdam.pdf',
      title: 'RATE OFFER - Jebel Ali to Rotterdam',
      lines: [
        'Saltmarsh Shipping, Dubai',
        'Cargo: paint, IMO class 3, UN1263, 2 x 20DV',
        '',
        'Ocean freight             USD 1,320 per 20ft',
        'DG additional             USD 220 per 20ft',
        'War Risk Surcharge        USD 95 per 20ft',
        'THC Jebel Ali             AED 840 per 20ft',
        'Documentation             AED 250 per B/L',
        '',
        'Transit time: 22 days, direct service',
        'Free days at destination: 10',
        'Valid until {{date+30}}',
        'Subject to DG acceptance and space at booking.',
      ],
    },
  },
  {
    scenario: 'dg_sea_export',
    supplier: 'sp_eastgate',
    afterSeconds: 105,
    channel: 'email',
    body: [
      'Dear Reema,',
      '',
      'With the current situation our service loads at Khor Fakkan. We truck the boxes from Jebel Ali.',
      '',
      'Trucking Jebel Ali to Khor Fakkan (DG truck): USD 310 per 20ft',
      'Ocean freight Khor Fakkan to Rotterdam: USD 980 per 20ft',
      'Emergency Operations Surcharge: USD 150 per 20ft',
      'DG surcharge: USD 200 per 20ft',
      'THC Khor Fakkan: AED 790 per 20ft',
      'B/L fee: AED 250 per B/L',
      '',
      'Transit 22 days including the trucking day. 10 days free time at Rotterdam.',
      'Rates valid until {{date+14}}.',
      '',
      'Regards,',
      'Eastgate Feeder Lines',
    ].join('\n'),
  },
  {
    scenario: 'dg_sea_export',
    supplier: 'sp_blueharbour',
    afterSeconds: 140,
    channel: 'email',
    body: [
      'Dear Reema,',
      '',
      'Attached our offer in Excel as usual. Let us know if you need anything else.',
      '',
      'Best,',
      'Blue Harbour Lines',
    ].join('\n'),
    attachment: {
      kind: 'xlsx',
      filename: 'BHL offer JEA-RTM DG.xlsx',
      preamble: [
        'Blue Harbour Lines - rate offer',
        'POL Jebel Ali / POD Rotterdam, 2 x 20DV, class 3 UN1263',
        'Valid until {{date+14}}, transit 27 days via Port Said, 7 days free at POD',
      ],
      header: ['Charge', 'Currency', 'Amount', 'Basis'],
      rows: [
        ['Ocean freight', 'USD', 1150, 'per 20ft'],
        ['BAF', 'USD', 170, 'per 20ft'],
        ['DG surcharge', 'USD', 260, 'per 20ft'],
        ['Emergency Conflict Surcharge (ECS)', 'USD', 120, 'per 20ft'],
        ['THC Jebel Ali', 'AED', 840, 'per 20ft'],
        ['B/L fee', 'AED', 300, 'per B/L'],
      ],
    },
  },
  // The delivery leg in Rotterdam (B260): two agents there.
  {
    scenario: 'dg_sea_export',
    supplier: 'eu_hamburg',
    afterSeconds: 90,
    channel: 'email',
    body: [
      'Dear Reema,',
      '',
      'For the delivery in Rotterdam of 2 x 20ft DG (class 3), terminal to the consignee in the port area:',
      'DG trucking: USD 420 per container',
      'Transit documents (T1, goods not cleared): USD 45 per shipment',
      '2 hours free waiting time, then USD 60 per hour.',
      'Valid until {{date+20}}.',
      '',
      'Best regards,',
      'Hanse Forwarding GmbH',
    ].join('\n'),
  },
  {
    scenario: 'dg_sea_export',
    supplier: 'eu_rotterdam',
    afterSeconds: 0,
    channel: 'whatsapp',
    body: [
      'Hi Reema, Pieter from Maas Cargo here. Delivery RTM terminal to your buyer, 2x20 DG paint',
      'usd 385 per box incl DG truck, 2h free waiting',
      'T1 docs included',
      'valid till {{day+6}}',
    ].join('\n'),
  },
  { scenario: 'dg_sea_export', supplier: 'sp_dhowpoint', afterSeconds: 0, channel: 'silent', body: '' },

  // ---- Scenario 12: air import Shanghai PVG → Dubai DXB ----
  {
    scenario: 'air_import',
    supplier: 'sino_bridge',
    afterSeconds: 30,
    channel: 'email',
    body: [
      'Dear Reema,',
      '',
      'PVG to DXB, 6 plts / 1,450 kg, general cargo:',
      'Air freight USD 3.10 per kg (+1000 kg)',
      'Fuel surcharge USD 0.85 per kg',
      'Security USD 0.15 per kg',
      'Pick-up at the factory and export customs USD 180 per shipment',
      'Direct flight, 2 days. Valid until {{date+7}}.',
      '',
      'Regards,',
      'Sino Bridge Logistics',
    ].join('\n'),
  },
  {
    scenario: 'air_import',
    supplier: 'cn_shenzhen',
    afterSeconds: 75,
    channel: 'email',
    body: [
      'Hello Reema,',
      '',
      'Our offer Shanghai PVG - Dubai DXB via Hong Kong:',
      '- A/F USD 2.85/kg',
      '- FSC USD 0.90/kg',
      '- SSC USD 0.18/kg',
      '- War risk surcharge USD 0.12/kg',
      '- Origin: pick-up, export declaration, handling USD 220 per shipment',
      'Transit 4 days. Valid until {{date+10}}.',
      '',
      'Thanks,',
      'Pearl River Pacific Logistics',
    ].join('\n'),
  },
  {
    scenario: 'air_import',
    supplier: 'sp_yangtze',
    afterSeconds: 120,
    channel: 'email',
    body: [
      'Hi Reema,',
      '',
      'All-in USD 4.40 per kg including pick-up and export customs, direct service PVG-DXB, 2 days.',
      'Valid until {{date+5}}.',
      '',
      'Best regards,',
      'Yangtze Air Logistics',
    ].join('\n'),
  },
];

const MONTH_LONG = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const DAY_SHORT = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});

/** `{{date+N}}` and `{{day+N}}` filled from the demo's today (YYYY-MM-DD). */
export function renderDemoText(text: string, today: string): string {
  const at = (n: string) => new Date(Date.parse(`${today}T00:00:00Z`) + Number(n) * 86_400_000);
  return text
    .replace(/\{\{date\+(\d+)\}\}/g, (_m, n: string) => MONTH_LONG.format(at(n)))
    .replace(/\{\{day\+(\d+)\}\}/g, (_m, n: string) => DAY_SHORT.format(at(n)).replace(',', ''));
}

import { quotationPdf, rateSheetXlsx } from '@marsa/fixtures';
import type { InboxEmail } from './inbox-run';

// Forty requests a Gulf forwarder really gets (B280, coverage of the live demo inbox): air, sea FCL and
// LCL, road; import, export and cross-trade; dangerous goods and reefer; Arabic; messy, WhatsApp-style,
// attachment-only and multi-route. Every name, company and address is fictional.

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

type Spec = Omit<InboxEmail, 'fromName' | 'fromAddress'> & { from?: [string, string]; group: string };

const SPECS: Spec[] = [
  // ---- Air ----
  {
    key: 'air-01',
    group: 'air export',
    subject: 'RFQ air freight Dubai to Frankfurt',
    body: 'Dear team,\n\nPlease quote air freight for 6 cartons of auto spare parts, 480 kg gross, 2.1 cbm (dims 120x80x110 cm x 2 and 60x40x50 cm x 4) from Dubai to Frankfurt airport. Ready Thursday. EXW our warehouse in Al Quoz.\n\nRegards,\nSamir Khoury\nKhoury Auto Parts',
  },
  {
    key: 'air-02',
    group: 'air export',
    subject: 'Quote DXB-LHR 350 kg',
    body: 'Hi, need your best air rate DXB to London Heathrow, 350 kg, 1.6 cbm, 4 pallets, general cargo (cosmetics, non-DG). Airport to airport. Thanks, Nadia',
  },
  {
    key: 'air-03',
    group: 'air import',
    subject: 'Import air shipment from Mumbai',
    body: 'Hello,\nWe have 220 kg of garments (12 cartons, 1.4 cbm) from Mumbai (BOM) to Dubai, shipper is ready Monday. Please quote door delivery to our shop in Deira, including customs clearance in Dubai.\n\nBest,\nFarhan Siddiqui',
  },
  {
    key: 'air-04',
    group: 'air import',
    subject: 'Air freight Shanghai to Dubai - electronics',
    body: 'Please quote airfreight PVG to DXB for 1,150 kg chargeable, 9 pallets of LED panels (no batteries). FCA Shanghai. We need delivery to Jebel Ali Free Zone. Cargo ready 18 Nov.',
  },
  {
    key: 'air-05',
    group: 'air DG',
    subject: 'DG air shipment - lithium batteries UN3480 to Amsterdam',
    body: 'Dear Sir,\n\nKindly quote air freight from Dubai to Amsterdam for lithium ion batteries UN3480, class 9, PI965 section IA, 2 pallets, 310 kg gross, 1.2 cbm. MSDS attached on request. Cargo aircraft only.\n\nThanks and regards\nOmar Rahimi',
  },
  {
    key: 'air-06',
    group: 'air perishable import',
    subject: 'Fresh flowers Nairobi to Dubai weekly',
    body: 'Hi team, we import fresh cut roses from Nairobi (NBO) to Dubai, 600 kg per week, 40 boxes, temperature 2-6 C. Please quote airport to airport per kg and include Dubai clearance.',
  },
  {
    key: 'air-07',
    group: 'air export',
    subject: 'Rate request DXB to New York JFK',
    body: 'Good morning, please send air rate Dubai to New York JFK for 750 kg of dates in cartons (food, non-perishable), 3.8 cbm. Ready next week.',
  },
  {
    key: 'air-08',
    group: 'air export',
    subject: 'Airfreight to Sydney',
    body: 'Can you quote DXB-SYD, 2 crates of machine parts, 410 kg, 160x120x100 cm each? Airport to airport please. Regards, Clara Benz',
  },
  {
    key: 'air-09',
    group: 'air cross-trade',
    subject: 'Cross trade air Guangzhou to Jeddah',
    body: 'Dear partner, please quote air freight from Guangzhou (CAN) to Jeddah (JED) for 900 kg of textiles, 5.5 cbm, our client is in Jeddah, cargo ready in 3 days. FOB. Thanks.',
  },
  {
    key: 'air-10',
    group: 'air multi-route',
    subject: 'Two quotes needed - Frankfurt and Munich',
    body: 'Hi,\n\nWe need 2 options please:\n1) Dubai to Frankfurt: 260 kg, 1.1 cbm\n2) Dubai to Munich: 180 kg, 0.8 cbm\nBoth general cargo, airport to airport, ready this week.\n\nThanks,\nJonas Weber',
  },
  // ---- Sea FCL ----
  {
    key: 'fcl-01',
    group: 'sea FCL export',
    subject: 'RFQ 2x40HC Jebel Ali to Nhava Sheva',
    body: 'Dear Sir/Madam,\n\nRequest your best rate for 2 x 40HC, general cargo (plastic granules), 24 tons per container, from Jebel Ali to Nhava Sheva, FOB Jebel Ali. Shipment end of November.\n\nRegards,\nRavi Menon\nGulf Polymers Trading',
  },
  {
    key: 'fcl-02',
    group: 'sea FCL import',
    subject: 'Import 1x40HC Shanghai to Jebel Ali',
    body: 'Please quote 1x40HC furniture from Shanghai to Jebel Ali, CY/CY, cargo ready 20 Nov. We will also need customs clearance and delivery to Dubai Investment Park.',
  },
  {
    key: 'fcl-03',
    group: 'sea FCL import',
    subject: 'Ningbo to Jebel Ali 1x20GP',
    body: 'Hi, rate for 1x20GP ceramic tiles 21 tons Ningbo to Jebel Ali please. Port to port. Thanks, Wei Lin',
  },
  {
    key: 'fcl-04',
    group: 'sea FCL export',
    subject: 'Jebel Ali to Hamburg 1x40',
    body: 'Good afternoon, kindly quote ocean freight 1x40GP aluminium profiles, 22 t, Jebel Ali to Hamburg, FOB. Validity until end of December please.',
  },
  {
    key: 'fcl-05',
    group: 'sea FCL export',
    subject: 'FCL to Santos Brazil',
    body: 'Dear team, please quote 2x20GP of ghee in tins (food, non-hazardous), 19 t each, Jebel Ali to Santos, Brazil. CIF Santos. Ready 25 Nov.',
  },
  {
    key: 'fcl-06',
    group: 'sea FCL export',
    subject: 'Mombasa 1x40HC used clothes',
    body: 'need price 1x40HC used clothing bales jebel ali to mombasa, FOB. cargo ready. thanks\nPeter Otieno',
  },
  {
    key: 'fcl-07',
    group: 'sea FCL reefer',
    subject: 'Reefer 1x40RF frozen chicken Jebel Ali to Dammam',
    body: 'Hello, quote 1 x 40ft reefer (-18 C) frozen chicken 26 t from Jebel Ali to Dammam by sea, CY/CY, sailing next week.',
  },
  {
    key: 'fcl-08',
    group: 'sea FCL DG',
    subject: 'DG FCL paint UN1263 to Rotterdam',
    body: 'Dear Sir,\nPlease quote 1x20GP paint, UN1263, class 3, PG III, 14 t, from Jebel Ali to Rotterdam. DG declaration and MSDS available.\nBest regards\nHelena Visser',
  },
  {
    key: 'fcl-09',
    group: 'sea FCL other UAE origin',
    subject: 'Khalifa Port to Mundra 3x40HC',
    body: 'Please quote 3 x 40HC steel coils from Khalifa Port (Abu Dhabi) to Mundra, India. FOB Khalifa. 26 t per box. Shipment first week of December.',
  },
  {
    key: 'fcl-10',
    group: 'sea FCL cross-trade',
    subject: 'Cross trade Chennai to Mombasa 2x20',
    body: 'Dear partner, our client needs 2x20GP rice bags from Chennai to Mombasa, FOB Chennai, 25 t each. Please advise your best rate.',
  },
  // ---- Sea LCL ----
  {
    key: 'lcl-01',
    group: 'sea LCL export',
    subject: 'LCL Jebel Ali to Karachi 3 cbm',
    body: 'Hi, please quote LCL 3 cbm / 1,100 kg household items, Jebel Ali to Karachi, port to port. Thanks, Imran',
  },
  {
    key: 'lcl-02',
    group: 'sea LCL import',
    subject: 'LCL Shanghai to Jebel Ali 5 cbm',
    body: 'Please quote LCL 5 cbm, 1,200 kg, 8 pallets of kitchen equipment from Shanghai to Jebel Ali, then delivery to Al Quoz. Ready 19 Nov.',
  },
  {
    key: 'lcl-03',
    group: 'sea LCL import',
    subject: 'Nhava Sheva to Jebel Ali LCL',
    body: 'Dear team, LCL 2.5 cbm, 900 kg, spices in bags, Nhava Sheva to Jebel Ali, CFS/CFS. Please quote.',
  },
  {
    key: 'lcl-04',
    group: 'sea LCL export',
    subject: 'LCL to Hamburg 2 pallets',
    body: 'Hello, 2 pallets 1.8 cbm 640 kg spare parts from Jebel Ali to Hamburg LCL, FOB. Please send rate.',
  },
  {
    key: 'lcl-05',
    group: 'sea LCL other UAE origin',
    subject: 'Abu Dhabi to Dammam LCL 4 cbm',
    body: 'Can you quote LCL 4 cbm, 1.5 t, from Abu Dhabi (Khalifa Port) to Dammam? General cargo, port to port.',
  },
  {
    key: 'lcl-06',
    group: 'sea LCL export',
    subject: 'Small shipment to Mombasa',
    body: 'Hi, I have 6 cartons, 1.2 cbm, 350 kg of mobile accessories to send from Dubai to Mombasa by sea. What is the cost? Thanks, Grace',
  },
  // ---- Road ----
  {
    key: 'road-01',
    group: 'road export',
    subject: 'FTL Jebel Ali to Riyadh',
    body: 'Please quote 1 x full truck (flatbed 40ft) Jebel Ali to Riyadh, 22 t building materials, loading Sunday. Including export and KSA import customs.',
  },
  {
    key: 'road-02',
    group: 'road export',
    subject: 'Truck Dubai to Muscat',
    body: 'Hello, need 1 closed truck Dubai to Muscat, 8 pallets, 6 t, general cargo, door to door. Thanks.',
  },
  {
    key: 'road-03',
    group: 'road other UAE origin',
    subject: 'Sharjah to Doha trucking',
    body: 'Dear Sir, please quote trucking from Sharjah to Doha, 12 pallets of beverages, 9 t, door to door including Qatar customs.',
  },
  {
    key: 'road-04',
    group: 'road other UAE origin',
    subject: 'Abu Dhabi to Kuwait FTL',
    body: 'Rate for FTL Abu Dhabi (Mussafah) to Kuwait City, 18 t steel pipes, flatbed, please.',
  },
  {
    key: 'road-05',
    group: 'road reefer',
    subject: 'Reefer truck Jebel Ali to Dammam',
    body: 'Hi, reefer truck needed Jebel Ali to Dammam, frozen seafood 15 t at -18 C, loading Wednesday. Please quote.',
  },
  {
    key: 'road-06',
    group: 'road import',
    subject: 'Riyadh to Dubai return load',
    body: 'Please quote trucking from Riyadh to Dubai (Al Quoz), 10 pallets, 7 t, plastic products, including UAE import clearance.',
  },
  // ---- Messy / WhatsApp style ----
  {
    key: 'msg-01',
    group: 'whatsapp style',
    subject: 'rate',
    body: 'hi bro need rate 1x20 jea to mombasa asap pls',
  },
  {
    key: 'msg-02',
    group: 'whatsapp style',
    subject: 'price pls',
    body: 'price pls 300kg dxb-lhr gen cargo ready tmrw. 2 plt 120x100x150',
  },
  {
    key: 'msg-03',
    group: 'messy',
    subject: 'RE: RE: shipment',
    body: 'Hi Ahmed,\n\nAs discussed on the phone, see below. Pls send price today if possible!!\n\n5 pallets / 2.3 tons / approx 7 cbm\nfrom our WH Jebel Ali free zone >> Dammam, Saudi\nby truck, they need it before 30th\n\nThanks a lot\nYoussef\n\n--\nYoussef Karam | Logistics Coordinator\nMarina Foods FZE | Jebel Ali Free Zone, Dubai\nThis email and any attachments are confidential and intended solely for the addressee. If you received it in error please delete it.',
  },
  {
    key: 'msg-04',
    group: 'forwarded customer request',
    subject: 'Fwd: Enquiry - 40ft to Durban',
    body: 'Can you price this for me?\n\n---------- Forwarded message ---------\nFrom: Thandi Mokoena <thandi@capegrain-trading.example>\nDate: Fri, 13 Nov 2026 at 16:20\nSubject: Enquiry - 40ft to Durban\nTo: Mark Lewis <mark.lewis@gmail.com>\n\nHello Mark, we need 1x40HC of household appliances from Jebel Ali to Durban, about 12 t. Could your forwarder quote? Thanks, Thandi',
  },
  // ---- Arabic ----
  {
    key: 'ar-01',
    group: 'arabic air',
    subject: 'طلب عرض سعر شحن جوي',
    body: 'السلام عليكم،\n\nنرجو تزويدنا بسعر الشحن الجوي من دبي إلى القاهرة لعدد ١٠ كراتين ملابس، الوزن ٢٥٠ كجم، الحجم ١٫٥ متر مكعب. البضاعة جاهزة يوم الأحد.\n\nشكراً،\nأحمد المنصوري',
  },
  {
    key: 'ar-02',
    group: 'arabic sea',
    subject: 'سعر حاوية ٤٠ قدم إلى جدة',
    body: 'مرحباً، نحتاج سعر شحن حاوية ٤٠ قدم (40HC) من جبل علي إلى ميناء جدة، بضاعة عامة (أثاث)، الوزن ١٨ طن، شحن نهاية الشهر. شكراً',
  },
  // ---- Attachment-only ----
  {
    key: 'att-01',
    group: 'attachment only (PDF)',
    subject: 'RFQ',
    body: '',
  },
  {
    key: 'att-02',
    group: 'attachment only (Excel, two lanes)',
    subject: 'Please quote attached',
    body: 'Please see attached.',
  },
];

const PEOPLE: Array<[string, string]> = [
  ['Samir Khoury', 'samir.khoury@gmail.com'],
  ['Nadia Farouk', 'nadia.farouk@outlook.com'],
  ['Farhan Siddiqui', 'farhan.s@gmail.com'],
  ['Lina Chen', 'lina.chen@gmail.com'],
  ['Omar Rahimi', 'omar.rahimi@outlook.com'],
];

export async function coverageEmails(): Promise<InboxEmail[]> {
  const pdf = await quotationPdf('REQUEST FOR QUOTATION', [
    'From: Sahara Medical Supplies LLC (Dubai)',
    'Mode: Air freight',
    'Origin: Dubai (DXB)',
    'Destination: Riyadh (RUH), door delivery Al Malaz',
    'Cargo: 8 cartons of medical consumables (non-DG)',
    'Gross weight: 140 kg   Volume: 0.9 cbm',
    'Ready date: 18 November 2026',
    'Incoterm: DAP Riyadh',
  ]);
  const xlsx = await rateSheetXlsx({
    sheetName: 'RFQ',
    preamble: ['Al Fanar Building Supplies - shipping enquiry'],
    header: ['Origin', 'Destination', 'Mode', 'Containers', 'Commodity', 'Weight (t)'],
    rows: [
      ['Jebel Ali', 'Dammam', 'Sea FCL', '2 x 40HC', 'Ceramic sanitary ware', 36],
      ['Jebel Ali', 'Sohar', 'Sea FCL', '1 x 20GP', 'Ceramic sanitary ware', 17],
    ],
  });
  return SPECS.map((s, i) => {
    const [fromName, base] = s.from ?? PEOPLE[i % PEOPLE.length]!;
    // One address per request (a guest may send five an hour): the room, not one person.
    const fromAddress = base.replace('@', `+${s.key.replace(/[^a-z0-9]/g, '')}@`);
    const attachments =
      s.key === 'att-01'
        ? [{ filename: 'RFQ-SMS-1182.pdf', contentType: 'application/pdf', bytes: pdf }]
        : s.key === 'att-02'
          ? [{ filename: 'Shipping enquiry Al Fanar.xlsx', contentType: XLSX, bytes: xlsx }]
          : undefined;
    return {
      key: s.key,
      fromName,
      fromAddress,
      subject: s.subject,
      body: s.body,
      ...(attachments ? { attachments } : {}),
    };
  });
}

export const COVERAGE_GROUPS: Record<string, string> = Object.fromEntries(SPECS.map((s) => [s.key, s.group]));

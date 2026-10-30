import { KCS_10342_DOCUMENTS, KCS_10342_EXTRACTIONS } from '../documents/kcs-extractions';
import type { AnchorOffset } from '@marsa/core/anchor';
import { ALL_DEMO_ORGANIZATIONS } from './organizations';
import { doc, requirements } from './requirements';
import { ago, when } from './time';
import type { SeedMessage, SeedShipment } from './types';

// The fixed-point shipments of 09 §1.5: the ten rows on the first Shipments page, KCS-10349 (the
// low-severity carton mismatch) and KCS-10305 (the haulage behind invoice INV-20931). Every value shown
// on the mockups is set here; everything else is plausible filler.

/** The key of an organization by its name (fails loudly if the fixture list changes). */
export function keyOf(name: string): string {
  const found = ALL_DEMO_ORGANIZATIONS.find((o) => o.name === name);
  if (!found) throw new Error(`Unknown demo organization: ${name}`);
  return found.key;
}

function emailOf(name: string): string {
  return ALL_DEMO_ORGANIZATIONS.find((o) => o.key === keyOf(name))!.emails![0]!;
}

const MSC = { name: 'MSC', address: 'documentation.jea@msc.example' };
const HENGDA = { name: 'Ningbo Hengda Export Co.', address: 'chen@hengda-ningbo.cn' };
const SINO_BRIDGE = { name: 'Sino Bridge Logistics', address: 'ops@sinobridge.cn' };
const AL_NOOR = { name: 'Al Noor Trading LLC', address: 'imports@alnoortrading.ae' };

function email(
  subject: string,
  from: { name: string; address: string },
  received: AnchorOffset,
  classification: SeedMessage['classification'] = 'shipment_update',
  key?: string,
): SeedMessage {
  return {
    key,
    subject,
    fromName: from.name,
    fromAddress: from.address,
    mailbox: 'operations',
    received,
    classification,
  };
}

/** An email's text, one argument per line. */
const text = (...lines: string[]) => lines.join('\n');

const SIGN = {
  msc: (desk: string) => ['', 'Regards,', desk, 'MSC'],
  chen: ['', 'Best regards,', 'Ms. Chen', 'Export documentation', 'Ningbo Hengda Export Co.'],
  sinoBridge: ['', 'Best regards,', 'Operations', 'Sino Bridge Logistics'],
  omar: ['', 'Thanks,', 'Omar Siddiqui', 'Import manager', 'Al Noor Trading LLC'],
  rajesh: ['', 'Regards,', 'Rajesh Menon', 'Gulf Steel Works LLC'],
  alSahra: ['', 'Regards,', 'Dispatch', 'Al Sahra Transport'],
};

/** KCS-10318: 23 linked emails; the latest are the arrival notice, the packing list + CoO and the B/L. */
function kcs10318Emails(): SeedMessage[] {
  const named: SeedMessage[] = [
    {
      ...email(
        'Arrival notice MSCU6612083 / MEDU7724519',
        MSC,
        when(0, '08:12'),
        'document_submission',
        'arrival',
      ),
      bodyText: text(
        'Dear Customer,',
        '',
        'Please find attached the arrival notice for:',
        '',
        'B/L: MEDU7724519',
        'Vessel: MSC AMBRA',
        'Port of loading: Ningbo',
        'Port of discharge: Jebel Ali',
        'Container: MSCU6612083 / 40HC / seal MSC4471203',
        'Packages: 1,240 cartons, 18,900 kg, 67.5 cbm',
        'Description: household goods',
        '',
        'The vessel is expected at Jebel Ali within 48 hours. To collect the delivery order, please surrender the original B/L (or confirm telex release) and settle the local charges. Free time and demurrage are as printed on the notice.',
        ...SIGN.msc('Import Documentation'),
      ),
    },
    {
      ...email(
        'Packing list and certificate of origin received',
        HENGDA,
        when(-13, '11:20'),
        'document_submission',
        'pl_coo',
      ),
      bodyText: text(
        'Dear Kanzara team,',
        '',
        'Attached are the packing list and certificate of origin for Al Noor order 4471 (B/L MEDU7724519, container MSCU6612083).',
        '',
        'The commercial invoice will follow once Al Noor confirms the final unit prices.',
        ...SIGN.chen,
      ),
    },
    {
      ...email('Bill of Lading issued MEDU7724519', MSC, when(-14, '16:05'), 'document_submission', 'bl'),
      bodyText: text(
        'Dear Customer,',
        '',
        'Attached is a copy of Bill of Lading MEDU7724519, shipped on board MSC AMBRA at Ningbo for Jebel Ali, container MSCU6612083 (40HC).',
        '',
        'The originals are held at origin until the shipper instructs us to release them.',
        ...SIGN.msc('Export Documentation'),
      ),
    },
    {
      ...email('Booking confirmed MEDU7724519', MSC, when(-25, '10:00'), 'booking', 'booking'),
      bodyText: text(
        'Dear Customer,',
        '',
        'We confirm booking MEDU7724519:',
        '',
        'Port of loading: Ningbo',
        'Port of discharge: Jebel Ali',
        'Equipment: 1 x 40HC',
        'Commodity: household goods',
        'Vessel: MSC AMBRA',
        '',
        'The confirmation with the cut-off times is attached. The empty release goes to the shipper’s agent at origin.',
        ...SIGN.msc('Booking Desk'),
      ),
    },
    {
      ...email(
        'Insurance certificate for Al Noor order 4471',
        AL_NOOR,
        when(-15, '09:30'),
        'document_submission',
        'insurance',
      ),
      bodyText: text(
        'Hi team,',
        '',
        'Attached is the insurance certificate for our order 4471 from Ningbo Hengda (container MSCU6612083). Hengda arranged the cover under the CIF terms; please keep it on file for customs.',
        ...SIGN.omar,
      ),
    },
  ];
  // Before the B/L was issued, in order: pickup at origin, loading, cut-offs and the draft B/L.
  const fillers: Array<[subject: string, from: { name: string; address: string }, body: string]> = [
    [
      'Pickup schedule Ningbo warehouse',
      SINO_BRIDGE,
      text(
        'Dear Kanzara team,',
        '',
        'For Al Noor order 4471 (shipper Ningbo Hengda Export Co.) we plan to send the empty 40HC to the Hengda warehouse for loading in three days. Please ask Hengda to confirm the loading time and the gate address.',
        ...SIGN.sinoBridge,
      ),
    ],
    [
      'Re: Pickup schedule Ningbo warehouse',
      HENGDA,
      text(
        'Dear all,',
        '',
        'Loading can start at 09:00 on the agreed day at our Beilun warehouse, gate 3. All 1,240 cartons are packed and labelled.',
        ...SIGN.chen,
      ),
    ],
    [
      'Re: Order 4471 shipping marks',
      HENGDA,
      text(
        'Dear Kanzara team,',
        '',
        'As Al Noor asked, every carton is marked "AL NOOR TRADING / DUBAI / ORDER 4471" with its carton number and gross weight. Photos of the marks will come with the loading photos.',
        ...SIGN.chen,
      ),
    ],
    [
      'Cargo ready date confirmed',
      HENGDA,
      text(
        'Dear Kanzara team,',
        '',
        'We confirm the goods for order 4471 are ready for loading from tomorrow: 1,240 cartons of household goods, 18,900 kg, 67.5 cbm.',
        ...SIGN.chen,
      ),
    ],
    [
      'Vessel schedule MSC Ambra',
      MSC,
      text(
        'Dear Customer,',
        '',
        'Schedule for booking MEDU7724519:',
        '',
        'Vessel: MSC AMBRA',
        'Departure Ningbo: in 7 days',
        'Transit to Jebel Ali: about 17 days',
        'CY cut-off: 1 day before departure',
        'SI and VGM cut-off: 2 days before departure',
        ...SIGN.msc('Customer Service'),
      ),
    ],
    [
      'Re: Insurance value',
      HENGDA,
      text(
        'Dear Kanzara team,',
        '',
        'The cargo is insured under our CIF terms at invoice value plus 10%. The certificate is issued once the goods are on board, and we will send it to Al Noor directly.',
        ...SIGN.chen,
      ),
    ],
    [
      'Loading photos',
      SINO_BRIDGE,
      text(
        'Dear Kanzara team,',
        '',
        'Loading at the Hengda warehouse finished this morning. Container MSCU6612083 is sealed with MSC4471203. Photos of the empty container, the loading, the shipping marks and the seal are on our portal under order 4471.',
        ...SIGN.sinoBridge,
      ),
    ],
    [
      'Container MSCU6612083 gated in',
      MSC,
      text(
        'Dear Customer,',
        '',
        'Container MSCU6612083 (40HC) has gated in full at Ningbo Beilun terminal for booking MEDU7724519, vessel MSC AMBRA.',
        ...SIGN.msc('Customer Service'),
      ),
    ],
    [
      'Seal number MSCU6612083',
      SINO_BRIDGE,
      text(
        'Dear Kanzara team,',
        '',
        'For your records: container MSCU6612083, seal MSC4471203. Please check that the same seal number is on the draft B/L.',
        ...SIGN.sinoBridge,
      ),
    ],
    [
      'VGM submission MSCU6612083',
      SINO_BRIDGE,
      text(
        'Dear Kanzara team,',
        '',
        'VGM for MSCU6612083 submitted to MSC: 22,800 kg (18,900 kg cargo plus 3,900 kg tare).',
        ...SIGN.sinoBridge,
      ),
    ],
    [
      'Shipping instructions MEDU7724519',
      SINO_BRIDGE,
      text(
        'Dear Kanzara team,',
        '',
        'Shipping instructions for MEDU7724519 are with MSC: consignee Al Noor Trading LLC, Dubai; notify party Kanzara Cargo Services. Please check the draft B/L when it comes in.',
        ...SIGN.sinoBridge,
      ),
    ],
    [
      'Re: Documents for customs',
      HENGDA,
      text(
        'Dear Kanzara team,',
        '',
        'Noted that Dubai customs needs the commercial invoice, packing list and certificate of origin. We will send the packing list and certificate of origin once the vessel sails. The invoice depends on Al Noor’s final price confirmation.',
        ...SIGN.chen,
      ),
    ],
    [
      'Draft B/L MEDU7724519',
      MSC,
      text(
        'Dear Customer,',
        '',
        'The draft B/L for MEDU7724519 is ready for checking. Please reply with any corrections within 24 hours; after that the B/L will be issued as drafted.',
        ...SIGN.msc('Export Documentation'),
      ),
    ],
    [
      'Re: Draft B/L MEDU7724519',
      SINO_BRIDGE,
      text(
        'Dear MSC,',
        '',
        'We checked the draft against the shipping instructions: consignee, notify party, marks and seal MSC4471203 are correct. Please issue it as drafted.',
        ...SIGN.sinoBridge,
      ),
    ],
    [
      'Re: ETA Jebel Ali',
      MSC,
      text(
        'Dear Customer,',
        '',
        'MSC AMBRA is scheduled to sail from Ningbo in 2 days, with an estimated 17 days to Jebel Ali. We will send the arrival notice before the vessel berths.',
        ...SIGN.msc('Customer Service'),
      ),
    ],
    [
      'Re: Delivery to Al Quoz',
      AL_NOOR,
      text(
        'Hi team,',
        '',
        'When the container arrives, please deliver it to our Al Quoz warehouse (Al Quoz Industrial Area 3). We receive Monday to Friday, 08:00 to 16:00. Please ask the driver to call the store 30 minutes before arrival.',
        ...SIGN.omar,
      ),
    ],
    [
      'CY cut-off MSC Ambra',
      MSC,
      text(
        'Dear Customer,',
        '',
        'Reminder: the CY cut-off for MSC AMBRA at Ningbo is today at 18:00. Container MSCU6612083 has already gated in, so nothing more is needed for booking MEDU7724519.',
        ...SIGN.msc('Customer Service'),
      ),
    ],
    [
      'Local charges MEDU7724519',
      MSC,
      text(
        'Dear Customer,',
        '',
        'For B/L MEDU7724519, the destination charges at Jebel Ali (terminal handling, delivery order and documentation) follow the current tariff. The final invoice comes with the arrival notice.',
        ...SIGN.msc('Import Documentation'),
      ),
    ],
  ];
  return [
    ...named,
    ...fillers.map(([subject, from, bodyText], i) => ({
      ...email(subject, from, when(-24 + Math.floor(i / 2), i % 2 ? '14:10' : '10:40')),
      bodyText,
    })),
  ];
}

export function canonicalShipments(): SeedShipment[] {
  // ---- KCS-10318 · sea FCL import, commercial invoice missing (blocked) ----
  const s10318Base = {
    mode: 'sea_fcl',
    direction: 'import',
    stage: 'in_transit',
    isInsured: true,
    isRegulated: false,
    weBookedMainFreight: false,
    booked: when(-25, '10:00'),
    etd: when(-15, '18:00'),
    atd: when(-15, '18:00'),
    eta: when(2, '06:00'),
  } as const;
  const kcs10318: SeedShipment = {
    ...s10318Base,
    ref: 'KCS-10318',
    statusFlag: 'blocked',
    customer: 'al_noor',
    shipper: 'ningbo_hengda',
    consignee: 'al_noor',
    carrier: 'msc',
    partner: 'sino_bridge',
    origin: ['CNNGB', 'Ningbo'],
    destination: ['AEJEA', 'Jebel Ali'],
    deliveryPlace: 'Al Quoz warehouse',
    mblNo: 'MEDU7724519',
    bookingNo: 'MEDU7724519',
    containers: [{ number: 'MSCU6612083', type: '40HC', seal: 'MSC4471203' }],
    pieces: 1240,
    packageType: 'CTN',
    grossWeightKg: 18900,
    volumeCbm: 67.5,
    commodity: 'Household goods',
    incoterm: 'CIF',
    isHazardous: false,
    requirements: requirements(
      { ...s10318Base, origin: ['CNNGB', 'Ningbo'], requiresCertificateOfOrigin: true },
      {
        bill_of_lading: {
          status: 'verified',
          document: doc('bill_of_lading', when(-14, '16:05'), {
            fields: { bookingMatched: true },
            message: 'bl',
          }),
        },
        packing_list: {
          status: 'verified',
          document: doc('packing_list', when(-13, '11:20'), {
            fields: { packages: 1240, packageUnit: 'cartons', grossWeightKg: 18900 },
            message: 'pl_coo',
          }),
        },
        certificate_of_origin: {
          status: 'verified',
          document: doc('certificate_of_origin', when(-13, '11:21'), {
            fields: { originCountryName: 'China' },
            message: 'pl_coo',
          }),
        },
        insurance_certificate: {
          status: 'verified',
          document: doc('insurance_certificate', when(-15, '09:30'), { message: 'insurance' }),
        },
        arrival_notice: {
          status: 'received',
          document: doc('arrival_notice', when(0, '08:12'), { verified: false, message: 'arrival' }),
        },
        commercial_invoice: { status: 'missing' },
      },
      [
        // Listed now although the template adds it at arrival (09 §1.5: "pending, not yet due").
        {
          docType: 'delivery_order',
          alsoAccepts: [],
          isDraft: null,
          label: 'Delivery order',
          requiredForStage: 'customs',
          due: null,
          status: 'missing',
        },
      ],
    ),
    otherDocuments: [doc('booking_confirmation', when(-25, '10:00'), { message: 'booking' })],
    events: [
      {
        kind: 'created',
        title: 'Shipment KCS-10318 created',
        at: when(-25, '10:00'),
        actor: 'operations_coordinator',
      },
      {
        kind: 'stage_changed',
        title: 'Loaded on board at Ningbo',
        at: when(-15, '18:00'),
        actor: 'operations_coordinator',
      },
      {
        kind: 'document_checked',
        title: 'Bill of Lading checked against the booking',
        at: when(-14, '16:10'),
        actor: 'documentation_officer',
      },
      {
        kind: 'document_checked',
        title: 'Packing list and certificate of origin checked',
        at: when(-13, '11:30'),
        actor: 'documentation_officer',
      },
      {
        kind: 'document_received',
        title: 'Arrival notice received from MSC',
        at: when(0, '08:12'),
        actor: 'operations_coordinator',
      },
      {
        kind: 'chase_drafted',
        title: 'Chase drafted for the commercial invoice',
        at: ago(31),
        actor: 'shipment_controller',
      },
    ],
    messages: kcs10318Emails(),
    financials: { billedMinor: 1_425_000, costMinor: 1_198_000 },
  };

  // ---- KCS-10342 · sea FCL export, weight mismatch on the draft B/L ----
  const s10342Base = {
    mode: 'sea_fcl',
    direction: 'export',
    stage: 'documents_pending',
    isInsured: false,
    isRegulated: false,
    weBookedMainFreight: true,
    booked: when(-10, '11:00'),
    etd: when(3, '18:00'),
    eta: when(8, '08:00'),
  } as const;
  const kcs10342: SeedShipment = {
    ...s10342Base,
    ref: 'KCS-10342',
    statusFlag: 'attention',
    customer: 'gulf_steel',
    shipper: 'gulf_steel',
    consignee: 'mundra_pipe',
    carrier: 'msc',
    origin: ['AEJEA', 'Jebel Ali'],
    destination: ['INMUN', 'Mundra'],
    bookingNo: 'MEDU8810342',
    containers: [{ number: 'MSKU4821930', type: '40GP', seal: '0094412' }],
    pieces: 42,
    packageType: 'BDL',
    grossWeightKg: 18040,
    commodity: 'Welded steel pipes, galvanised',
    incoterm: 'CFR',
    isHazardous: false,
    requirements: requirements(
      { ...s10342Base, origin: ['AEJEA', 'Jebel Ali'], requiresCertificateOfOrigin: false },
      {
        booking_confirmation: {
          status: 'verified',
          document: doc('booking_confirmation', when(-10, '11:30')),
        },
        commercial_invoice: {
          status: 'verified',
          document: doc('commercial_invoice', when(-3, '10:15'), {
            extraction: KCS_10342_EXTRACTIONS.commercialInvoice,
            file: KCS_10342_DOCUMENTS.commercialInvoice,
            message: 'kcs10342_ci_pl',
          }),
        },
        packing_list: {
          status: 'verified',
          document: doc('packing_list', when(-3, '10:16'), {
            extraction: KCS_10342_EXTRACTIONS.packingList,
            file: KCS_10342_DOCUMENTS.packingList,
            message: 'kcs10342_ci_pl',
          }),
        },
        shipping_instructions: {
          status: 'verified',
          document: doc('shipping_instructions', when(-2, '09:40')),
        },
        export_declaration: { status: 'verified', document: doc('export_declaration', when(-1, '15:20')) },
        'bill_of_lading:draft': {
          status: 'received',
          document: doc('bill_of_lading', when(0, '09:24'), {
            verified: false,
            isDraft: true,
            extraction: KCS_10342_EXTRACTIONS.draftBl,
            file: KCS_10342_DOCUMENTS.draftBl,
            message: 'kcs10342_draft_bl',
          }),
        },
        'bill_of_lading:final': { status: 'waived', waivedReason: 'Telex release agreed with the consignee' },
      },
    ),
    otherDocuments: [],
    events: [
      {
        kind: 'created',
        title: 'Shipment KCS-10342 created',
        at: when(-10, '11:00'),
        actor: 'operations_coordinator',
      },
      {
        kind: 'document_received',
        title: 'Draft B/L received from MSC',
        at: when(0, '09:24'),
        actor: 'operations_coordinator',
      },
      {
        kind: 'mismatch_flagged',
        title: 'Weight mismatch: draft B/L 18,400 kg vs packing list 18,040 kg',
        at: when(0, '09:30'),
        actor: 'documentation_officer',
      },
    ],
    messages: [
      {
        ...email(
          'Draft B/L MEDU8810342 for approval',
          MSC,
          when(0, '09:24'),
          'document_submission',
          'kcs10342_draft_bl',
        ),
        organization: 'msc',
        bodyText: text(
          'Dear Customer,',
          '',
          'Please find attached the draft B/L for booking MEDU8810342, Jebel Ali to Mundra, container MSKU4821930.',
          '',
          'Kindly check it and confirm, or send your corrections, by 12:00 tomorrow. After that the B/L will be issued as drafted.',
          ...SIGN.msc('Export Documentation'),
        ),
      },
      {
        ...email('Booking confirmation MEDU8810342', MSC, when(-10, '11:30'), 'booking'),
        bodyText: text(
          'Dear Customer,',
          '',
          'We confirm booking MEDU8810342:',
          '',
          'Port of loading: Jebel Ali',
          'Port of discharge: Mundra',
          'Equipment: 1 x 40GP',
          'Commodity: welded steel pipes',
          '',
          'Departure is planned in 13 days. The SI and VGM cut-off is 2 days before departure.',
          ...SIGN.msc('Booking Desk'),
        ),
      },
      {
        ...email(
          'Commercial invoice and packing list',
          { name: 'Gulf Steel Works LLC', address: 'logistics@gulfsteelworks.ae' },
          when(-3, '10:15'),
          'document_submission',
          'kcs10342_ci_pl',
        ),
        organization: 'gulf_steel',
        bodyText: text(
          'Hi team,',
          '',
          'Attached are the commercial invoice and packing list for our shipment to Mundra Pipe Traders (booking MEDU8810342): 42 bundles of galvanised welded steel pipes, 18,040 kg gross.',
          '',
          'Please use these for the B/L and the export declaration.',
          ...SIGN.rajesh,
        ),
      },
    ],
    financials: { billedMinor: 980_000, costMinor: 812_000 },
  };

  // ---- KCS-10377 · air export at the quote stage (Q-1194 awaiting approval) ----
  const s10377Base = {
    mode: 'air',
    direction: 'export',
    stage: 'quoted',
    isInsured: false,
    isRegulated: false,
    weBookedMainFreight: true,
  } as const;
  const kcs10377: SeedShipment = {
    ...s10377Base,
    ref: 'KCS-10377',
    statusFlag: 'ok',
    customer: 'al_majid',
    shipper: 'al_majid',
    origin: ['AEDXB', 'Dubai'],
    destination: ['DEFRA', 'Frankfurt'],
    ready: when(2, '09:00'),
    containers: [],
    pieces: 3,
    packageType: 'PLT',
    grossWeightKg: 420,
    volumeCbm: 2.88,
    commodity: 'Machine spare parts',
    isHazardous: false,
    requirements: requirements(
      { ...s10377Base, origin: ['AEDXB', 'Dubai'], requiresCertificateOfOrigin: false },
      {
        packing_list: {
          status: 'received',
          document: doc('packing_list', ago(4, 40), {
            verified: false,
            fields: { packages: 3, packageUnit: 'pallets', grossWeightKg: 420 },
          }),
        },
        shipping_instructions: { status: 'waived', waivedReason: 'Booking details are in the quote request' },
        export_declaration: { status: 'waived', waivedReason: "Filed by the customer's own broker" },
      },
    ),
    otherDocuments: [],
    events: [
      {
        kind: 'created',
        title: 'Job opened for the quote request',
        at: ago(4, 26),
        actor: 'pricing_officer',
      },
      { kind: 'quote_drafted', title: 'Quote Q-1194 drafted', at: ago(3, 45), actor: 'pricing_officer' },
    ],
    messages: [],
  };

  // ---- KCS-10291 · road export held at the Batha border, customs papers requested ----
  const s10291Base = {
    mode: 'road',
    direction: 'export',
    stage: 'customs',
    isInsured: false,
    isRegulated: false,
    weBookedMainFreight: true,
    booked: when(-6, '09:00'),
    etd: when(-2, '06:00'),
    atd: when(-2, '06:30'),
    eta: when(1, '18:00'),
  } as const;
  const kcs10291: SeedShipment = {
    ...s10291Base,
    ref: 'KCS-10291',
    statusFlag: 'attention',
    customer: 'bluewave',
    shipper: 'bluewave',
    consignee: keyOf('Riyadh Fashion Outlets'),
    carrier: 'al_sahra',
    origin: ['AEJEA', 'Jebel Ali'],
    destination: ['SARUH', 'Riyadh'],
    currentLocation: 'Batha border',
    containers: [],
    pieces: 18,
    packageType: 'PLT',
    grossWeightKg: 9600,
    commodity: 'Cotton fabric rolls',
    incoterm: 'DAP',
    isHazardous: false,
    requirements: requirements(
      { ...s10291Base, origin: ['AEJEA', 'Jebel Ali'], requiresCertificateOfOrigin: false },
      {
        commercial_invoice: { status: 'verified', document: doc('commercial_invoice', when(-4, '12:00')) },
        packing_list: { status: 'verified', document: doc('packing_list', when(-4, '12:01')) },
        road_consignment_note: {
          status: 'verified',
          document: doc('road_consignment_note', when(-2, '06:10')),
        },
        export_declaration: { status: 'verified', document: doc('export_declaration', when(-3, '14:00')) },
        certificate_of_origin: { status: 'missing', lastChased: when(-1, '15:10'), chaseCount: 1 },
      },
    ),
    otherDocuments: [],
    events: [
      {
        kind: 'created',
        title: 'Shipment KCS-10291 created',
        at: when(-6, '09:00'),
        actor: 'operations_coordinator',
      },
      {
        kind: 'stage_changed',
        title: 'Truck left Jebel Ali',
        at: when(-2, '06:30'),
        actor: 'operations_coordinator',
      },
      {
        kind: 'stage_changed',
        title: 'At the Batha border: Saudi customs asks for the attested certificate of origin',
        at: when(-1, '13:40'),
        actor: 'operations_coordinator',
      },
      {
        kind: 'chase_sent',
        title: 'Customs papers requested from Bluewave Textiles',
        at: when(-1, '15:10'),
        actor: 'shipment_controller',
      },
    ],
    messages: [
      {
        ...email(
          'Truck at Batha border, customs query',
          { name: 'Al Sahra Transport', address: 'dispatch@alsahratransport.example' },
          when(-1, '13:35'),
        ),
        bodyText: text(
          'Dear Kanzara team,',
          '',
          'Our truck with KCS-10291 (Bluewave Textiles, 18 pallets of cotton fabric rolls for Riyadh Fashion Outlets) reached the Batha border this morning. Saudi customs is holding the clearance and asks for the attested certificate of origin.',
          '',
          'Please send the attested copy as soon as you can. The driver is waiting at the border; waiting charges apply after 24 hours.',
          ...SIGN.alSahra,
        ),
      },
    ],
    financials: { billedMinor: 640_000, costMinor: 515_000 },
  };

  // ---- The six on-track rows, all updated in the 09:40 email batch (latest activity first) ----
  // 09:40:05 down to 09:40:00 in page order: KCS-10301 was touched last.
  const batch = (rank: number) => ({ minutes: -6, seconds: 5 - rank }) as AnchorOffset;

  const s10301Base = {
    mode: 'sea_fcl',
    direction: 'import',
    stage: 'in_transit',
    isInsured: true,
    isRegulated: true,
    weBookedMainFreight: true,
    booked: when(-30, '10:00'),
    etd: when(-20, '20:00'),
    atd: when(-20, '20:00'),
    eta: when(6, '06:00'),
  } as const;
  const kcs10301: SeedShipment = {
    ...s10301Base,
    ref: 'KCS-10301',
    statusFlag: 'ok',
    customer: 'horizon',
    shipper: keyOf('Santos Fresh Fruit Exports'),
    consignee: 'horizon',
    carrier: 'maersk',
    partner: 'br_santos',
    origin: ['BRSSZ', 'Santos'],
    destination: ['AEJEA', 'Jebel Ali'],
    deliveryPlace: 'Gulf Cold Chain, Jebel Ali',
    mblNo: 'MAEU2201846',
    containers: [{ number: 'MNBU3041223', type: '40RF' }],
    pieces: 2200,
    packageType: 'CTN',
    grossWeightKg: 24800,
    commodity: 'Frozen poultry',
    incoterm: 'CFR',
    isHazardous: false,
    requirements: requirements(
      { ...s10301Base, origin: ['BRSSZ', 'Santos'], requiresCertificateOfOrigin: false },
      {
        booking_confirmation: {
          status: 'verified',
          document: doc('booking_confirmation', when(-30, '10:30')),
        },
        bill_of_lading: { status: 'verified', document: doc('bill_of_lading', when(-19, '12:00')) },
        commercial_invoice: { status: 'verified', document: doc('commercial_invoice', when(-21, '09:00')) },
        packing_list: { status: 'verified', document: doc('packing_list', when(-21, '09:01')) },
        arrival_notice: {
          status: 'received',
          document: doc('arrival_notice', when(0, '09:39'), { verified: false, message: 'kcs10301_arrival' }),
        },
        insurance_certificate: {
          status: 'verified',
          document: doc('insurance_certificate', when(-20, '15:00')),
        },
        permit: { status: 'verified', document: doc('permit', when(-22, '11:00')) },
      },
    ),
    otherDocuments: [],
    events: [
      {
        kind: 'created',
        title: 'Shipment KCS-10301 created',
        at: when(-30, '10:00'),
        actor: 'operations_coordinator',
      },
      {
        kind: 'email_linked',
        title: 'Arrival notice from Maersk linked',
        at: batch(0),
        actor: 'operations_coordinator',
      },
    ],
    messages: [
      {
        ...email(
          'Arrival notice MAEU2201846',
          { name: 'Maersk', address: 'jea.import@maersk.example' },
          when(0, '09:39'),
          'document_submission',
          'kcs10301_arrival',
        ),
        bodyText: text(
          'Dear Customer,',
          '',
          'Please find attached the arrival notice for:',
          '',
          'B/L: MAEU2201846',
          'Port of loading: Santos',
          'Port of discharge: Jebel Ali',
          'Container: MNBU3041223 / 40RF',
          'Packages: 2,200 cartons, 24,800 kg',
          'Description: frozen poultry',
          '',
          'The vessel is expected at Jebel Ali in 6 days. The reefer is set at -18 °C. Please arrange the delivery order and terminal plug-in in advance; reefer monitoring is charged from discharge.',
          '',
          'Regards,',
          'Import Services',
          'Maersk',
        ),
      },
    ],
    financials: { billedMinor: 1_860_000, costMinor: 1_540_000 },
  };

  const s10310Base = {
    mode: 'air',
    direction: 'import',
    stage: 'in_transit',
    isInsured: false,
    isRegulated: false,
    weBookedMainFreight: false,
    booked: when(-4, '11:00'),
    etd: when(0, '02:00'),
    atd: when(0, '02:20'),
    eta: when(1, '14:00'),
  } as const;
  const kcs10310: SeedShipment = {
    ...s10310Base,
    ref: 'KCS-10310',
    statusFlag: 'ok',
    customer: 'zenith',
    shipper: keyOf('Shenzhen Lumen Tech Co.'),
    consignee: 'zenith',
    carrier: 'emirates',
    partner: 'cn_shenzhen',
    origin: ['CNSZX', 'Shenzhen'],
    destination: ['AEDXB', 'Dubai'],
    awbNo: '17612345675',
    containers: [],
    pieces: 26,
    packageType: 'CTN',
    grossWeightKg: 1180,
    commodity: 'LED panels',
    incoterm: 'FOB',
    isHazardous: false,
    requirements: requirements(
      { ...s10310Base, origin: ['CNSZX', 'Shenzhen'], requiresCertificateOfOrigin: false },
      {
        air_waybill: { status: 'verified', document: doc('air_waybill', when(0, '03:05')) },
        commercial_invoice: { status: 'verified', document: doc('commercial_invoice', when(-2, '10:00')) },
        packing_list: { status: 'verified', document: doc('packing_list', when(-2, '10:01')) },
        arrival_notice: {
          status: 'received',
          document: doc('arrival_notice', when(0, '09:38'), {
            verified: false,
            message: 'kcs10310_prealert',
          }),
        },
      },
    ),
    otherDocuments: [],
    events: [
      {
        kind: 'created',
        title: 'Shipment KCS-10310 created',
        at: when(-4, '11:00'),
        actor: 'operations_coordinator',
      },
      {
        kind: 'email_linked',
        title: 'Pre-alert from Pearl River Pacific Logistics linked',
        at: batch(1),
        actor: 'operations_coordinator',
      },
    ],
    messages: [
      {
        ...email(
          'Pre-alert AWB 176-12345675',
          { name: 'Pearl River Pacific Logistics', address: emailOf('Pearl River Pacific Logistics') },
          when(0, '09:38'),
          'document_submission',
          'kcs10310_prealert',
        ),
        bodyText: text(
          'Dear Kanzara team,',
          '',
          'Pre-alert for your consignee Zenith Electronics:',
          '',
          'MAWB: 176-12345675',
          'Route: Shenzhen to Dubai, Emirates SkyCargo',
          'Pieces: 26 cartons, 1,180 kg',
          'Commodity: LED panels',
          '',
          'The flight left Shenzhen this morning and lands in Dubai tomorrow. The flight details are attached; the AWB, invoice and packing list are the copies you already have.',
          '',
          'Best regards,',
          'Air Export',
          'Pearl River Pacific Logistics',
        ),
      },
    ],
  };

  const s10322Base = {
    mode: 'sea_lcl',
    direction: 'export',
    stage: 'booked',
    isInsured: false,
    isRegulated: false,
    weBookedMainFreight: true,
    booked: when(-3, '12:00'),
    etd: when(4, '16:00'),
    eta: when(16, '08:00'),
  } as const;
  const kcs10322: SeedShipment = {
    ...s10322Base,
    ref: 'KCS-10322',
    statusFlag: 'ok',
    customer: 'al_noor',
    shipper: 'al_noor',
    consignee: keyOf('Mombasa Retail Supplies'),
    carrier: 'cma_cgm',
    partner: 'ea_mombasa',
    origin: ['AEJEA', 'Jebel Ali'],
    destination: ['KEMBA', 'Mombasa'],
    bookingNo: 'CMDU5532210',
    containers: [],
    pieces: 64,
    packageType: 'CTN',
    grossWeightKg: 2140,
    volumeCbm: 11.4,
    commodity: 'Kitchenware',
    incoterm: 'CIF',
    isHazardous: false,
    requirements: requirements(
      { ...s10322Base, origin: ['AEJEA', 'Jebel Ali'], requiresCertificateOfOrigin: false },
      {
        booking_confirmation: {
          status: 'verified',
          document: doc('booking_confirmation', when(-3, '12:30')),
        },
        commercial_invoice: { status: 'verified', document: doc('commercial_invoice', when(-1, '10:00')) },
        packing_list: { status: 'verified', document: doc('packing_list', when(-1, '10:01')) },
        shipping_instructions: {
          status: 'verified',
          document: doc('shipping_instructions', when(-1, '16:00')),
        },
        'bill_of_lading:draft': {
          status: 'received',
          document: doc('bill_of_lading', when(0, '09:37'), {
            verified: false,
            isDraft: true,
            message: 'kcs10322_draft_bl',
          }),
        },
        export_declaration: { status: 'waived', waivedReason: "Filed by the customer's own broker" },
      },
    ),
    otherDocuments: [],
    events: [
      {
        kind: 'created',
        title: 'Shipment KCS-10322 created',
        at: when(-3, '12:00'),
        actor: 'operations_coordinator',
      },
      {
        kind: 'email_linked',
        title: 'Draft B/L from CMA CGM linked',
        at: batch(2),
        actor: 'operations_coordinator',
      },
    ],
    messages: [
      {
        ...email(
          'Draft HBL CMDU5532210',
          { name: 'CMA CGM', address: 'export.jea@cmacgm.example' },
          when(0, '09:37'),
          'document_submission',
          'kcs10322_draft_bl',
        ),
        bodyText: text(
          'Dear Customer,',
          '',
          'Attached is the draft B/L for booking CMDU5532210: Jebel Ali to Mombasa, LCL, 64 cartons of kitchenware, 2,140 kg, 11.4 cbm.',
          '',
          'Please confirm or send corrections by 12:00 tomorrow so the B/L can be issued before the vessel sails in 4 days.',
          '',
          'Regards,',
          'Export Documentation',
          'CMA CGM',
        ),
      },
    ],
  };

  const s10330Base = {
    mode: 'air',
    direction: 'export',
    stage: 'documents_pending',
    isInsured: false,
    isRegulated: false,
    weBookedMainFreight: true,
    booked: when(-2, '10:00'),
    etd: when(1, '03:00'),
    eta: when(1, '09:00'),
  } as const;
  const kcs10330: SeedShipment = {
    ...s10330Base,
    ref: 'KCS-10330',
    statusFlag: 'ok',
    customer: 'desert_rose',
    shipper: 'desert_rose',
    consignee: keyOf('Almaty Beauty House'),
    carrier: 'turkish',
    partner: 'ca_almaty',
    origin: ['AEDXB', 'Dubai'],
    destination: ['KZALA', 'Almaty'],
    awbNo: '23598765432',
    containers: [],
    pieces: 40,
    packageType: 'CTN',
    grossWeightKg: 610,
    commodity: 'Cosmetics (non-hazardous)',
    incoterm: 'CPT',
    isHazardous: false,
    requirements: requirements(
      { ...s10330Base, origin: ['AEDXB', 'Dubai'], requiresCertificateOfOrigin: false },
      {
        commercial_invoice: { status: 'verified', document: doc('commercial_invoice', when(-1, '11:00')) },
        packing_list: { status: 'verified', document: doc('packing_list', when(-1, '11:01')) },
        air_waybill: {
          status: 'received',
          document: doc('air_waybill', when(0, '09:36'), { verified: false, message: 'kcs10330_awb' }),
        },
        booking_confirmation: { status: 'waived', waivedReason: 'Booked by the customer with the airline' },
        shipping_instructions: { status: 'waived', waivedReason: 'Booked by the customer with the airline' },
        export_declaration: { status: 'waived', waivedReason: "Filed by the customer's own broker" },
      },
    ),
    otherDocuments: [],
    events: [
      {
        kind: 'created',
        title: 'Shipment KCS-10330 created',
        at: when(-2, '10:00'),
        actor: 'operations_coordinator',
      },
      {
        kind: 'email_linked',
        title: 'AWB 235-98765432 from Turkish Cargo linked',
        at: batch(3),
        actor: 'operations_coordinator',
      },
    ],
    messages: [
      {
        ...email(
          'AWB 235-98765432 issued',
          { name: 'Turkish Cargo', address: 'dxb.export@turkishcargo.example' },
          when(0, '09:36'),
          'document_submission',
          'kcs10330_awb',
        ),
        bodyText: text(
          'Dear Customer,',
          '',
          'AWB 235-98765432 is issued for your shipment from Dubai to Almaty: 40 cartons of cosmetics (non-hazardous), 610 kg. A copy is attached.',
          '',
          'The cargo is booked on tomorrow’s flight. Please deliver it to our DXB cargo terminal no later than 4 hours before departure.',
          '',
          'Regards,',
          'Export Operations',
          'Turkish Cargo',
        ),
      },
    ],
  };

  const s10336Base = {
    mode: 'sea_fcl',
    direction: 'export',
    stage: 'booked',
    isInsured: false,
    isRegulated: false,
    weBookedMainFreight: true,
    booked: when(-5, '13:00'),
    etd: when(7, '12:00'),
    eta: when(9, '12:00'),
  } as const;
  const kcs10336: SeedShipment = {
    ...s10336Base,
    ref: 'KCS-10336',
    statusFlag: 'ok',
    customer: 'gulf_steel',
    shipper: 'gulf_steel',
    consignee: keyOf('Dammam Steel Fabricators'),
    carrier: 'hapag',
    partner: 'ksa_dammam',
    origin: ['AEJEA', 'Jebel Ali'],
    destination: ['SADMM', 'Dammam'],
    bookingNo: 'HLCU7736100',
    containers: [],
    pieces: 12,
    packageType: 'breakbulk',
    grossWeightKg: 46_500,
    commodity: 'Steel beams',
    incoterm: 'FOB',
    isHazardous: false,
    requirements: requirements(
      { ...s10336Base, origin: ['AEJEA', 'Jebel Ali'], requiresCertificateOfOrigin: false },
      {
        booking_confirmation: {
          status: 'verified',
          document: doc('booking_confirmation', when(-5, '13:30')),
        },
        shipping_instructions: {
          status: 'received',
          document: doc('shipping_instructions', when(0, '09:35'), {
            verified: false,
            message: 'kcs10336_si',
          }),
        },
        commercial_invoice: { status: 'missing', lastChased: when(-1, '11:00'), chaseCount: 1 },
        packing_list: { status: 'missing', lastChased: when(-1, '11:00'), chaseCount: 1 },
        'bill_of_lading:final': { status: 'waived', waivedReason: 'Telex release agreed with the consignee' },
      },
    ),
    otherDocuments: [],
    events: [
      {
        kind: 'created',
        title: 'Shipment KCS-10336 created',
        at: when(-5, '13:00'),
        actor: 'operations_coordinator',
      },
      {
        kind: 'chase_sent',
        title: 'Invoice and packing list requested from Gulf Steel Works',
        at: when(-1, '11:00'),
        actor: 'shipment_controller',
      },
      {
        kind: 'email_linked',
        title: 'Shipping instructions from Gulf Steel Works linked',
        at: batch(4),
        actor: 'operations_coordinator',
      },
    ],
    messages: [
      {
        ...email(
          'Shipping instructions HLCU7736100',
          { name: 'Gulf Steel Works LLC', address: 'logistics@gulfsteelworks.ae' },
          when(0, '09:35'),
          'document_submission',
          'kcs10336_si',
        ),
        bodyText: text(
          'Hi team,',
          '',
          'Attached are our shipping instructions for booking HLCU7736100: 12 steel beams, breakbulk, Jebel Ali to Dammam, consignee Dammam Steel Fabricators.',
          '',
          'The commercial invoice and packing list will follow once the beams are weighed at the yard.',
          ...SIGN.rajesh,
        ),
      },
    ],
  };

  const s10341Base = {
    mode: 'road',
    direction: 'export',
    stage: 'delivered',
    isInsured: false,
    isRegulated: false,
    weBookedMainFreight: true,
    booked: when(-3, '09:00'),
    etd: when(-1, '08:00'),
    atd: when(-1, '08:20'),
    eta: when(0, '08:30'),
    ata: when(0, '08:30'),
  } as const;
  const kcs10341: SeedShipment = {
    ...s10341Base,
    ref: 'KCS-10341',
    statusFlag: 'ok',
    customer: 'zenith',
    shipper: 'zenith',
    consignee: keyOf('Muscat Trading House'),
    carrier: 'al_sahra',
    origin: ['AEJEA', 'Jebel Ali'],
    destination: ['OMMCT', 'Muscat'],
    deliveryPlace: 'Muscat Trading House, Ghala',
    containers: [],
    pieces: 30,
    packageType: 'PLT',
    grossWeightKg: 7800,
    commodity: 'Air conditioners',
    incoterm: 'DAP',
    isHazardous: false,
    requirements: requirements(
      { ...s10341Base, origin: ['AEJEA', 'Jebel Ali'], requiresCertificateOfOrigin: false },
      {
        commercial_invoice: { status: 'verified', document: doc('commercial_invoice', when(-2, '10:00')) },
        packing_list: { status: 'verified', document: doc('packing_list', when(-2, '10:01')) },
        certificate_of_origin: {
          status: 'verified',
          document: doc('certificate_of_origin', when(-2, '12:00')),
        },
        road_consignment_note: {
          status: 'verified',
          document: doc('road_consignment_note', when(-1, '08:10')),
        },
        export_declaration: { status: 'verified', document: doc('export_declaration', when(-1, '07:30')) },
      },
    ),
    otherDocuments: [],
    events: [
      {
        kind: 'created',
        title: 'Shipment KCS-10341 created',
        at: when(-3, '09:00'),
        actor: 'operations_coordinator',
      },
      {
        kind: 'stage_changed',
        title: 'Delivered in Muscat',
        at: when(0, '08:30'),
        actor: 'operations_coordinator',
      },
      {
        kind: 'email_linked',
        title: 'Proof of delivery from Al Sahra Transport linked',
        at: batch(5),
        actor: 'operations_coordinator',
      },
    ],
    messages: [
      {
        ...email(
          'POD Muscat delivery',
          { name: 'Al Sahra Transport', address: 'dispatch@alsahratransport.example' },
          when(0, '09:34'),
        ),
        bodyText: text(
          'Dear Kanzara team,',
          '',
          'KCS-10341 was delivered this morning at 08:30 to Muscat Trading House, Ghala: 30 pallets of air conditioners, received in good order with no remarks.',
          '',
          'The consignee signed and stamped the CMR. The driver will drop the original at our Jebel Ali office tomorrow.',
          ...SIGN.alSahra,
        ),
      },
    ],
    financials: { billedMinor: 520_000, costMinor: 438_000 },
  };

  // ---- KCS-10349 · low-severity carton mismatch (packing list 64 vs invoice 46), ETD 6 Nov ----
  const s10349Base = {
    mode: 'sea_fcl',
    direction: 'export',
    stage: 'documents_pending',
    isInsured: false,
    isRegulated: false,
    weBookedMainFreight: true,
    booked: when(-4, '10:00'),
    etd: when(10, '12:00'),
    eta: when(14, '12:00'),
  } as const;
  const kcs10349: SeedShipment = {
    ...s10349Base,
    ref: 'KCS-10349',
    statusFlag: 'attention',
    customer: keyOf('Golden Sands Textiles'),
    shipper: keyOf('Golden Sands Textiles'),
    consignee: keyOf('Nhava Sheva Imports'),
    carrier: 'one',
    origin: ['AEJEA', 'Jebel Ali'],
    destination: ['INNSA', 'Nhava Sheva'],
    bookingNo: 'ONEYJEA8834900',
    containers: [{ number: 'TGHU8841201', type: '20GP' }],
    pieces: 64,
    packageType: 'CTN',
    grossWeightKg: 6200,
    commodity: 'Polyester yarn',
    incoterm: 'FOB',
    isHazardous: false,
    requirements: requirements(
      { ...s10349Base, origin: ['AEJEA', 'Jebel Ali'], requiresCertificateOfOrigin: false },
      {
        booking_confirmation: {
          status: 'verified',
          document: doc('booking_confirmation', when(-4, '10:30')),
        },
        commercial_invoice: {
          status: 'received',
          document: doc('commercial_invoice', when(0, '08:30'), {
            verified: false,
            fields: { packages: 46 },
            message: 'kcs10349_ci_pl',
          }),
        },
        packing_list: {
          status: 'received',
          document: doc('packing_list', when(0, '08:31'), {
            verified: false,
            fields: { packages: 64, packageUnit: 'cartons' },
            message: 'kcs10349_ci_pl',
          }),
        },
      },
    ),
    otherDocuments: [],
    events: [
      {
        kind: 'created',
        title: 'Shipment KCS-10349 created',
        at: when(-4, '10:00'),
        actor: 'operations_coordinator',
      },
      {
        kind: 'mismatch_flagged',
        title: 'Cartons differ: packing list 64 vs commercial invoice 46',
        at: when(0, '08:40'),
        actor: 'documentation_officer',
      },
    ],
    messages: [
      {
        ...email(
          'Invoice and packing list for booking ONEYJEA8834900',
          { name: 'Golden Sands Textiles', address: emailOf('Golden Sands Textiles') },
          when(0, '08:30'),
          'document_submission',
          'kcs10349_ci_pl',
        ),
        bodyText: text(
          'Dear team,',
          '',
          'Attached are the commercial invoice and packing list for booking ONEYJEA8834900: polyester yarn for Nhava Sheva Imports, container TGHU8841201.',
          '',
          'Please go ahead with the shipping instructions and the export declaration.',
          '',
          'Best regards,',
          'Fatima Noor',
          'Golden Sands Textiles',
        ),
      },
    ],
  };

  // ---- KCS-10305 · delivered import behind the Gulf Line Haulage invoice INV-20931 ----
  const s10305Base = {
    mode: 'sea_fcl',
    direction: 'import',
    stage: 'delivered',
    isInsured: false,
    isRegulated: false,
    weBookedMainFreight: false,
    booked: when(-34, '10:00'),
    etd: when(-24, '18:00'),
    atd: when(-24, '18:00'),
    eta: when(-7, '06:00'),
    ata: when(-7, '07:10'),
  } as const;
  const kcs10305: SeedShipment = {
    ...s10305Base,
    ref: 'KCS-10305',
    statusFlag: 'ok',
    customer: 'al_noor',
    shipper: keyOf('Ningbo Oriental Furniture'),
    consignee: 'al_noor',
    carrier: 'msc',
    origin: ['CNNGB', 'Ningbo'],
    destination: ['AEJEA', 'Jebel Ali'],
    deliveryPlace: 'Al Quoz warehouse',
    mblNo: 'MEDU7701305',
    containers: [
      { number: 'MSCU4410226', type: '40HC' },
      { number: 'MSCU4410231', type: '40HC' },
    ],
    pieces: 860,
    packageType: 'CTN',
    grossWeightKg: 21_400,
    commodity: 'Furniture',
    incoterm: 'CIF',
    isHazardous: false,
    requirements: requirements(
      { ...s10305Base, origin: ['CNNGB', 'Ningbo'], requiresCertificateOfOrigin: true },
      {
        bill_of_lading: { status: 'verified', document: doc('bill_of_lading', when(-23, '12:00')) },
        commercial_invoice: { status: 'verified', document: doc('commercial_invoice', when(-22, '10:00')) },
        packing_list: { status: 'verified', document: doc('packing_list', when(-22, '10:01')) },
        certificate_of_origin: {
          status: 'verified',
          document: doc('certificate_of_origin', when(-22, '10:02')),
        },
        arrival_notice: { status: 'verified', document: doc('arrival_notice', when(-9, '09:00')) },
        delivery_order: { status: 'verified', document: doc('delivery_order', when(-7, '12:00')) },
      },
    ),
    otherDocuments: [],
    events: [
      {
        kind: 'created',
        title: 'Shipment KCS-10305 created',
        at: when(-34, '10:00'),
        actor: 'operations_coordinator',
      },
      {
        kind: 'stage_changed',
        title: 'Delivered to Al Quoz warehouse',
        at: when(-6, '14:00'),
        actor: 'operations_coordinator',
      },
      {
        kind: 'invoice_received',
        title: 'Gulf Line Haulage invoice INV-20931 received',
        at: when(0, '09:17'),
        actor: 'accounts_payable_officer',
      },
    ],
    messages: [],
    financials: { billedMinor: 2_310_000, costMinor: 1_905_000 },
  };

  return [
    kcs10318,
    kcs10342,
    kcs10377,
    kcs10291,
    kcs10301,
    kcs10310,
    kcs10322,
    kcs10330,
    kcs10336,
    kcs10341,
    kcs10349,
    kcs10305,
  ];
}

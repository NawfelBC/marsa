import { AIR_IMPORT_RFQ, DG_EXPORT_RFQ } from '../procurement';
import { AL_FAJR_TENDER } from '../tender';

// The demo scenarios (09 §3.3). Each one enters through the door real data uses: an email into the demo
// mailbox, or a WhatsApp message into the simulator's inbound path. The texts are fixed so the recorded
// AI answers (offline mode) match whatever day the demo runs on (D21). Attachments live in
// committed/scenarios/ (made by `pnpm --filter @marsa/fixtures scenarios`) or committed/tenders/.

export type ScenarioKey =
  | 'quote_request'
  | 'invoice_wrong_total'
  | 'document_mismatch'
  | 'whatsapp_status'
  | 'owner_approves'
  | 'partner_rate'
  | 'arabic_quote'
  | 'tender'
  | 'staff_question'
  | 'rate_memory_quote'
  | 'dg_sea_export'
  | 'air_import'
  | 'carrier_advisory';

export interface ScenarioAttachment {
  /** Path under packages/fixtures/committed/. */
  file: string;
  filename: string;
  contentType: string;
}

export interface ScenarioEmail {
  mailbox: 'quotes' | 'accounts' | 'operations';
  fromAddress: string;
  fromName: string;
  subject: string;
  bodyText: string;
  attachments: ScenarioAttachment[];
}

export interface DemoScenario {
  number: number;
  key: ScenarioKey;
  title: string;
  /** Needs the Full package (09 §3.6). */
  full: boolean;
  email?: ScenarioEmail;
  /** A message typed into the simulator as this contact. */
  whatsapp?: { from: string; text: string };
  /** Opens a screen pre-filled instead of injecting anything. */
  open?: string;
  /** What the audience sees (09 §3.3). */
  sees: string;
  /** The audit actions on the run's trace that mean it worked (any one of them). */
  doneWhen: string[];
  /**
   * A second step the presenter (or demo:check) takes once the first has landed: the owner's YES after
   * Marsa asks for it (D6), or "Start tender" with the suggested columns confirmed.
   */
  followUp?: {
    label: string;
    kind: 'owner_yes' | 'start_tender';
    readyWhen: 'confirmation_asked' | 'message_processed';
  };
}

const QUOTE_DONE = ['quote.drafted', 'quote.needs_rates', 'quote.handed_to_person'];

const PDF = 'application/pdf';

export const DEMO_SCENARIOS: DemoScenario[] = [
  {
    number: 1,
    key: 'quote_request',
    title: 'New quote request from Al Majid',
    full: false,
    email: {
      mailbox: 'quotes',
      fromAddress: 'hassan@almajidtrading.ae',
      fromName: 'Hassan Al Majid',
      subject: 'Air freight DXB to Frankfurt',
      // The fresh variant (Q-1194 exists from the seed): a new quote number. "Ready tomorrow" rather
      // than 09's "ready Sunday", which falls after the air sheet's 31 Oct validity (B87).
      bodyText:
        'Hi, pls quote air DXB to Frankfurt, 2 pallets 100x120x110, 310 kg, auto parts, ready tomorrow',
      attachments: [],
    },
    sees: 'The email linked, "Pricing Officer drafted Q-1195", one more approval and quote request today.',
    doneWhen: QUOTE_DONE,
  },
  {
    number: 2,
    key: 'invoice_wrong_total',
    title: 'Supplier invoice with a wrong total',
    full: false,
    email: {
      mailbox: 'accounts',
      fromAddress: 'billing@gulflinehaulage.ae',
      fromName: 'Gulf Line Haulage',
      subject: 'Invoice INV-20977 - KCS-10291',
      bodyText:
        'Dear Sir,\n\nPlease find attached our invoice INV-20977 for job KCS-10291.\n\nRegards,\nAccounts\nGulf Line Haulage',
      attachments: [{ file: 'scenarios/inv-20977.pdf', filename: 'INV-20977.pdf', contentType: PDF }],
    },
    sees: 'Invoices: INV-20977 in Needs review, "Total doesn\'t match lines" (AED 450 gap); money flagged today goes up.',
    doneWhen: ['invoice.checked'],
  },
  {
    number: 3,
    key: 'document_mismatch',
    title: 'Shipper documents with a weight mismatch',
    full: false,
    email: {
      mailbox: 'operations',
      fromAddress: 'logistics@gulfsteelworks.ae',
      fromName: 'Rajesh Menon',
      subject: 'KCS-10336 documents: draft B/L, packing list, invoice',
      bodyText:
        'Dear team,\n\nPlease find the draft B/L, packing list and commercial invoice for KCS-10336 (booking HLCU7736100), steel beams to Dammam.\n\nBest regards,\nRajesh Menon\nGulf Steel Works LLC',
      attachments: [
        { file: 'scenarios/kcs-10336-documents.pdf', filename: 'KCS-10336 documents.pdf', contentType: PDF },
      ],
    },
    sees: 'The email on KCS-10336, three documents read, a weight mismatch (46,500 vs 45,600 kg) and a correction request drafted.',
    doneWhen: ['document.checked'],
  },
  {
    number: 4,
    key: 'whatsapp_status',
    title: 'Customer asks on WhatsApp where his shipment is',
    full: false,
    whatsapp: { from: '+971502220301', text: 'Hi, where is my reefer container from Santos?' },
    sees: "The Customer Service Officer drafts a reply with KCS-10301's status for approval (D7).",
    doneWhen: ['whatsapp.answered'],
  },
  {
    number: 5,
    key: 'owner_approves',
    title: 'The owner approves the Al Majid quote on WhatsApp',
    full: false,
    // Names the quote: after scenario 1 Al Majid has two waiting (Q-1194, Q-1195), and "the Al Majid
    // quote" alone is answered with "Which one?" (B87).
    whatsapp: { from: '+971501230001', text: 'Approve the Al Majid quote Q-1194' },
    followUp: { label: 'Reply YES', kind: 'owner_yes', readyWhen: 'confirmation_asked' },
    sees: 'Marsa asks for YES, then confirms; approval #1 leaves the queue and the email is in the demo outbox.',
    doneWhen: ['approval.via_whatsapp'],
  },
  {
    number: 6,
    key: 'partner_rate',
    title: 'The fourth partner rate arrives',
    full: false,
    email: {
      mailbox: 'quotes',
      fromAddress: 'rates@riftvalleyforwarders.example',
      fromName: 'Rift Valley Forwarders',
      subject: 'RE: [RR-1001] Rate request: 1 × 40HC Jebel Ali to Nairobi, door delivery',
      bodyText:
        'Dear Kanzara Cargo team,\n\nThank you for the request. Please find our door-to-door rate attached: USD 2,760 all-in, 23 days transit.\n\nKind regards,\nPeter Mwangi\nRift Valley Forwarders',
      attachments: [
        {
          file: 'scenarios/rift-valley-rate.pdf',
          filename: 'Rate RR-1001 Rift Valley.pdf',
          contentType: PDF,
        },
      ],
    },
    sees: 'Partner rates 4 of 4, the best highlighted, and the Horizon Foods quote completed.',
    doneWhen: ['quote.drafted', 'quote.redrafted'],
  },
  {
    number: 7,
    key: 'arabic_quote',
    title: 'Quote request in Arabic',
    full: false,
    email: {
      mailbox: 'quotes',
      fromAddress: 'logistics@najdtrading.example',
      fromName: 'عبدالله القحطاني',
      subject: 'طلب تسعيرة شحن بحري',
      bodyText:
        'السلام عليكم،\n\nنرجو تزويدنا بسعر شحن بحري من ميناء جبل علي إلى الدمام لحاوية واحدة ٤٠ قدم، بضائع عامة (أدوات منزلية)، الوزن ١٨ طن، جاهزة للشحن يوم الأحد.\n\nمع الشكر،\nعبدالله القحطاني\nشركة نجد للتجارة',
      attachments: [],
    },
    sees: 'Classified and read in Arabic; the draft reply in Arabic.',
    doneWhen: QUOTE_DONE,
  },
  {
    number: 8,
    key: 'tender',
    title: 'Tender received (Full)',
    full: true,
    email: {
      mailbox: 'quotes',
      fromAddress: 'procurement@alfajrbuilding.example',
      fromName: 'Al Fajr Building Materials',
      subject: 'Sea freight tender 2027 - Al Fajr Building Materials',
      bodyText:
        'Dear Sir/Madam,\n\nPlease find attached our sea freight tender for 2027. Kindly return your rates in the same file.\n\nRegards,\nProcurement Department\nAl Fajr Building Materials LLC',
      attachments: [
        {
          file: `tenders/${AL_FAJR_TENDER.filename}`,
          filename: AL_FAJR_TENDER.filename,
          contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        },
      ],
    },
    sees: 'The Tender Analyst maps the columns, prices about 138 lanes and flags 12 gaps.',
    doneWhen: ['tender.priced'],
    followUp: { label: 'Start tender', kind: 'start_tender', readyWhen: 'message_processed' },
  },
  {
    number: 9,
    key: 'staff_question',
    title: 'Staff question (Full)',
    full: true,
    open: `/app/ask?q=${encodeURIComponent('Does Oasis Medical need a legalised certificate of origin?')}`,
    sees: 'The Knowledge Officer answers with citations to the customer rule.',
    doneWhen: [],
  },
  {
    number: 10,
    key: 'rate_memory_quote',
    title: 'Quote on a lane with no rate sheet (rate memory)',
    full: false,
    email: {
      mailbox: 'quotes',
      fromAddress: 'logistics@crescentautoparts.example',
      fromName: 'Crescent Auto Parts',
      subject: 'Rate request 1x40HC Shekou to Khor Fakkan',
      // No sheet prices Shekou to Khor Fakkan; Pearl River Pacific's rate from 12 days ago is in memory.
      bodyText:
        'Dear Kanzara team,\n\nPlease quote 1 x 40HC Shekou (Shenzhen) to Khor Fakkan, auto parts, about 18 tons, ready next week. With the Hormuz situation, Jebel Ali is not an option for this one.\n\nRegards,\nCrescent Auto Parts',
      attachments: [],
    },
    sees: 'Pricing Officer drafted Q-1197 from rate memory: the approval says "Price from rate memory: Pearl River Pacific Logistics", and Approve waits for "I confirm this rate".',
    doneWhen: QUOTE_DONE,
  },
  {
    number: 11,
    key: 'dg_sea_export',
    title: 'DG sea export: suppliers asked for fresh rates',
    full: false,
    // 2 × 20′ paint, Class 3 UN1263, Jebel Ali → a door in Rotterdam, DAP (B259, B260): three legs, our
    // own export customs and trucking, sea freight from six lines and NVOCCs (email, PDF, Excel, one
    // without local charges, one via Khor Fakkan, one silent for the follow-up) and the delivery from two
    // agents in Rotterdam (Hanse by email, Maas on WhatsApp: paste it).
    email: DG_EXPORT_RFQ,
    sees: 'Dangerous goods: suppliers are asked instead of a person, leg by leg (own tariff, sea freight, delivery in Rotterdam). Approve the batch of 8; replies arrive over 1–3 minutes and line up all-in per leg with flags; the quote is drafted from the best of each leg.',
    doneWhen: ['rate_request.drafted', 'quote.handed_to_person'],
  },
  {
    number: 12,
    key: 'air_import',
    title: 'Air import Shanghai → Dubai: three suppliers',
    full: false,
    // Ready after the air sheet's validity: no valid rate, so three agents in China are asked.
    email: AIR_IMPORT_RFQ,
    sees: 'The air sheet ends before the cargo is ready: all-in from an agent in China (pickup, export customs, air freight) from three agents, clearance and delivery in Dubai from the company’s own tariff.',
    doneWhen: ['rate_request.drafted', 'quote.drafted', 'quote.handed_to_person'],
  },
  {
    number: 13,
    key: 'carrier_advisory',
    title: 'Carrier advisory: a new war risk surcharge',
    full: false,
    // Disruption Watch (M16, B264): Meridian's advisory email, detected by code, read by the AI with
    // each line's source, matched against the quotes and shipments on Meridian; the notices to the
    // customers and the revised quotes come to Approvals.
    email: {
      mailbox: 'operations',
      fromAddress: 'rates@meridiancl.example',
      fromName: 'Meridian Container Line',
      subject: 'Customer Advisory: War Risk Surcharge, Arabian Gulf',
      bodyText: [
        'Dear valued customer,',
        '',
        'Following the latest insurance market notices for the Arabian Gulf, Meridian Container Line will apply a War Risk Surcharge (WRS) on all cargo loaded at or discharged in UAE ports from {{date+3}}.',
        '',
        'WRS: USD 75 per container (20ft and 40ft).',
        'Reefer bookings to Umm Qasr are suspended until further notice.',
        '',
        'We thank you for your understanding.',
        'Meridian Container Line, Customer Service',
      ].join('\n'),
      attachments: [],
    },
    sees: 'The advisory is read into its changes, each with the carrier’s line; the card shows which open quotes and shipments it touches and the AED impact; a notice per customer and a revised quote with the surcharge at cost wait in Approvals.',
    doneWhen: ['advisory.read'],
  },
];

export const scenarioByKey = (key: string): DemoScenario | undefined =>
  DEMO_SCENARIOS.find((s) => s.key === key);

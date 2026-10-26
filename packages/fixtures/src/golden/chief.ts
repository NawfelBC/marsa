// Golden cases of the Shipment Controller's and Chief of Staff's prompts (10-testing §4.1: drafting
// prompts 15 each; the owner's replies 20, because they can approve). Written to packages/fixtures/golden
// by `pnpm fixtures:generate`. Every number a draft may use is in its input; the number guard runs in
// callAi(), so a case with an invented number fails on its own.

type Lang = 'en' | 'ar';

export interface ChaseCase {
  slug: string;
  recipient: {
    name: string;
    contactName: string | null;
    role: 'shipper' | 'carrier' | 'partner_agent';
    language: Lang;
  };
  shipments: Array<{
    ref: string;
    route: string | null;
    keyDate: string | null;
    keyRefs: string[];
    missingDocs: string[];
    reason: string | null;
  }>;
  chaseNumber: 1 | 2 | 3;
  channel: 'email' | 'whatsapp';
  /** Snippets the draft must contain (references, documents). */
  mustContain: string[];
}

const SIG = 'Kanzara Cargo Services';
export const CHASE_SIGNATURE = SIG;

export const CHASE_CASES: ChaseCase[] = [
  {
    slug: 'kcs-10318-commercial-invoice',
    recipient: { name: 'Ningbo Hengda Export Co.', contactName: 'Ms. Chen', role: 'shipper', language: 'en' },
    shipments: [
      {
        ref: 'KCS-10318',
        route: 'Ningbo → Jebel Ali',
        keyDate: 'arrives in Jebel Ali on Thursday 29 October',
        keyRefs: ['container MSCU6612083'],
        missingDocs: ['signed commercial invoice'],
        reason: 'to clear customs',
      },
    ],
    chaseNumber: 1,
    channel: 'email',
    mustContain: ['MSCU6612083', 'commercial invoice'],
  },
  {
    slug: 'second-chase-packing-list',
    recipient: {
      name: 'Shenzhen Bright Lighting Ltd',
      contactName: 'Mr. Liu',
      role: 'shipper',
      language: 'en',
    },
    shipments: [
      {
        ref: 'KCS-10291',
        route: 'Shenzhen → Jebel Ali',
        keyDate: 'arrives in Jebel Ali on Saturday 31 October',
        keyRefs: ['B/L COSU6634401'],
        missingDocs: ['packing list', 'certificate of origin'],
        reason: 'to file the customs declaration',
      },
    ],
    chaseNumber: 2,
    channel: 'email',
    mustContain: ['KCS-10291', 'packing list', 'certificate of origin'],
  },
  {
    slug: 'third-chase-urgent',
    recipient: { name: 'Anatolia Textiles A.S.', contactName: 'Ms. Demir', role: 'shipper', language: 'en' },
    shipments: [
      {
        ref: 'KCS-10336',
        route: 'Mersin → Jebel Ali',
        keyDate: 'arrives in Jebel Ali tomorrow, Wednesday 28 October',
        keyRefs: ['container TGHU8812340'],
        missingDocs: ['commercial invoice'],
        reason: 'to clear customs before the free days end',
      },
    ],
    chaseNumber: 3,
    channel: 'email',
    mustContain: ['TGHU8812340', 'commercial invoice'],
  },
  {
    slug: 'carrier-arrival-notice',
    recipient: { name: 'MSC Gulf', contactName: null, role: 'carrier', language: 'en' },
    shipments: [
      {
        ref: 'KCS-10342',
        route: 'Jebel Ali → Mundra',
        keyDate: 'sails from Jebel Ali on Friday 30 October',
        keyRefs: ['booking MEDU8810342'],
        missingDocs: ['final bill of lading'],
        reason: 'for the shipper to pay and release the cargo',
      },
    ],
    chaseNumber: 1,
    channel: 'email',
    mustContain: ['MEDU8810342', 'bill of lading'],
  },
  {
    slug: 'carrier-delivery-order',
    recipient: { name: 'Hapag-Lloyd', contactName: 'Import desk', role: 'carrier', language: 'en' },
    shipments: [
      {
        ref: 'KCS-10301',
        route: 'Hamburg → Jebel Ali',
        keyDate: 'arrived in Jebel Ali on Monday 26 October',
        keyRefs: ['container HLXU4471023', 'B/L HLCUHAM2610044'],
        missingDocs: ['delivery order'],
        reason: 'to collect the container from the port',
      },
    ],
    chaseNumber: 2,
    channel: 'email',
    mustContain: ['HLXU4471023', 'delivery order'],
  },
  {
    slug: 'partner-origin-documents',
    recipient: {
      name: 'Western Ghats Logistics',
      contactName: 'Mr. Rao',
      role: 'partner_agent',
      language: 'en',
    },
    shipments: [
      {
        ref: 'KCS-10322',
        route: 'Nhava Sheva → Jebel Ali',
        keyDate: 'arrives in Jebel Ali on Sunday 1 November',
        keyRefs: ['container MRKU2290815'],
        missingDocs: ['house bill of lading copy', 'packing list'],
        reason: null,
      },
    ],
    chaseNumber: 1,
    channel: 'email',
    mustContain: ['MRKU2290815', 'packing list'],
  },
  {
    slug: 'two-shipments-one-contact',
    recipient: { name: 'Ningbo Hengda Export Co.', contactName: 'Ms. Chen', role: 'shipper', language: 'en' },
    shipments: [
      {
        ref: 'KCS-10318',
        route: 'Ningbo → Jebel Ali',
        keyDate: 'arrives in Jebel Ali on Thursday 29 October',
        keyRefs: ['container MSCU6612083'],
        missingDocs: ['signed commercial invoice'],
        reason: 'to clear customs',
      },
      {
        ref: 'KCS-10330',
        route: 'Ningbo → Jebel Ali',
        keyDate: 'arrives in Jebel Ali on Monday 2 November',
        keyRefs: ['container MSCU7781120'],
        missingDocs: ['packing list'],
        reason: 'to clear customs',
      },
    ],
    chaseNumber: 1,
    channel: 'email',
    mustContain: ['KCS-10318', 'KCS-10330', 'MSCU6612083', 'MSCU7781120'],
  },
  {
    slug: 'whatsapp-shipper',
    recipient: { name: 'Al Noor Trading', contactName: 'Mr. Saeed', role: 'shipper', language: 'en' },
    shipments: [
      {
        ref: 'KCS-10377',
        route: 'Jebel Ali → Mombasa',
        keyDate: 'sails from Jebel Ali on Thursday 29 October',
        keyRefs: ['booking ONEYJEA8834977'],
        missingDocs: ['commercial invoice', 'packing list'],
        reason: 'for the export declaration',
      },
    ],
    chaseNumber: 1,
    channel: 'whatsapp',
    mustContain: ['KCS-10377', 'commercial invoice'],
  },
  {
    slug: 'whatsapp-second',
    recipient: { name: 'Gulf Steel Works LLC', contactName: 'Mr. Faris', role: 'shipper', language: 'en' },
    shipments: [
      {
        ref: 'KCS-10342',
        route: 'Jebel Ali → Mundra',
        keyDate: 'sails from Jebel Ali on Friday 30 October',
        keyRefs: ['container MSKU4821930'],
        missingDocs: ['certificate of origin'],
        reason: 'for the consignee in India',
      },
    ],
    chaseNumber: 2,
    channel: 'whatsapp',
    mustContain: ['MSKU4821930', 'certificate of origin'],
  },
  {
    slug: 'arabic-shipper',
    recipient: {
      name: 'مؤسسة الفجر لمواد البناء',
      contactName: 'السيد خالد',
      role: 'shipper',
      language: 'ar',
    },
    shipments: [
      {
        ref: 'KCS-10310',
        route: 'جبل علي ← الدمام',
        keyDate: 'تصل إلى جبل علي يوم الخميس 29 أكتوبر',
        keyRefs: ['الحاوية MSCU5502917'],
        missingDocs: ['الفاتورة التجارية'],
        reason: 'للتخليص الجمركي',
      },
    ],
    chaseNumber: 1,
    channel: 'email',
    mustContain: ['KCS-10310', 'MSCU5502917'],
  },
  {
    slug: 'arabic-whatsapp',
    recipient: { name: 'شركة الواحة للمستلزمات الطبية', contactName: null, role: 'shipper', language: 'ar' },
    shipments: [
      {
        ref: 'KCS-10288',
        route: 'دبي ← الرياض',
        keyDate: 'تغادر دبي يوم السبت 31 أكتوبر',
        keyRefs: ['رقم الحجز RYD-55120'],
        missingDocs: ['قائمة التعبئة', 'شهادة المنشأ'],
        reason: null,
      },
    ],
    chaseNumber: 2,
    channel: 'whatsapp',
    mustContain: ['KCS-10288', 'RYD-55120'],
  },
  {
    slug: 'air-awb',
    recipient: { name: 'Emirates SkyCargo', contactName: null, role: 'carrier', language: 'en' },
    shipments: [
      {
        ref: 'KCS-10356',
        route: 'Dubai → Frankfurt',
        keyDate: 'departs Dubai on Wednesday 28 October',
        keyRefs: ['AWB 176-12345605'],
        missingDocs: ['master air waybill'],
        reason: 'for the export declaration',
      },
    ],
    chaseNumber: 1,
    channel: 'email',
    mustContain: ['176-12345605', 'air waybill'],
  },
  {
    slug: 'road-saudi',
    recipient: {
      name: 'Najd Express Freight',
      contactName: 'Mr. Fahad',
      role: 'partner_agent',
      language: 'en',
    },
    shipments: [
      {
        ref: 'KCS-10363',
        route: 'Jebel Ali → Riyadh',
        keyDate: 'reaches the Batha border on Friday 30 October',
        keyRefs: ['truck DXB 48213'],
        missingDocs: ['Saudi customs declaration copy'],
        reason: 'to cross the border without waiting',
      },
    ],
    chaseNumber: 2,
    channel: 'email',
    mustContain: ['KCS-10363', 'customs declaration'],
  },
  {
    slug: 'lcl-insurance',
    recipient: { name: 'Pearl Home Furnishings', contactName: 'Ms. Aisha', role: 'shipper', language: 'en' },
    shipments: [
      {
        ref: 'KCS-10369',
        route: 'Jebel Ali → Mombasa',
        keyDate: 'sails from Jebel Ali on Monday 2 November',
        keyRefs: ['booking CMAU4471190'],
        missingDocs: ['insurance certificate'],
        reason: 'before the cargo is loaded',
      },
    ],
    chaseNumber: 1,
    channel: 'email',
    mustContain: ['CMAU4471190', 'insurance certificate'],
  },
  {
    slug: 'third-chase-whatsapp',
    recipient: { name: 'Bluewave Textiles', contactName: 'Mr. Imran', role: 'shipper', language: 'en' },
    shipments: [
      {
        ref: 'KCS-10347',
        route: 'Karachi → Jebel Ali',
        keyDate: 'arrives in Jebel Ali tomorrow, Wednesday 28 October',
        keyRefs: ['container OOLU8823411'],
        missingDocs: ['commercial invoice', 'packing list'],
        reason: 'to clear customs',
      },
    ],
    chaseNumber: 3,
    channel: 'whatsapp',
    mustContain: ['OOLU8823411', 'commercial invoice'],
  },
];

export interface BriefCase {
  slug: string;
  language: Lang;
  periodLabel: string;
  decisions: string[];
  /** One snippet per decision its title must contain (a name or reference from the facts). */
  mustContain: string[];
}

export const BRIEF_METRICS = {
  shipmentsMoved: 41,
  delivered: 3,
  quoteRequests: 23,
  medianFirstReply: '12 min',
  quotesWon: 6,
  wonValue: 'AED 18,400',
  checked: 227,
  flagged: 'AED 3,120',
  flaggedInvoices: 2,
};

export const BRIEF_CASES: BriefCase[] = [
  {
    slug: 'demo-mockup',
    language: 'en',
    periodLabel: 'Yesterday',
    decisions: [
      'Quote Q-1194 for Al Majid Trading (Air DXB → FRA, 480 kg), best option AED 5,816, waiting for approval',
      'KCS-10318: signed commercial invoice still missing; the vessel arrives in Jebel Ali on Thursday 29 October',
      'Desert Logistics invoice INV-5521 (AED 4,830.00): tax invoice without a TRN',
    ],
    mustContain: ['Al Majid', 'KCS-10318', 'Desert Logistics'],
  },
  {
    slug: 'seeded-0730',
    language: 'en',
    periodLabel: 'Yesterday',
    decisions: [
      'KCS-10318: signed commercial invoice still missing; the vessel arrives in Jebel Ali on Thursday 29 October',
      'Desert Logistics invoice INV-5521 (AED 4,830.00): tax invoice without a TRN',
    ],
    mustContain: ['KCS-10318', 'Desert Logistics'],
  },
  {
    slug: 'monday-since-friday',
    language: 'en',
    periodLabel: 'Since Friday',
    decisions: [
      'Gulf Line Haulage invoice INV-20931: printed total AED 5,478.50, lines and VAT add up to AED 3,328.50 (AED 2,150 gap)',
    ],
    mustContain: ['Gulf Line'],
  },
  {
    slug: 'mismatch-bl',
    language: 'en',
    periodLabel: 'Yesterday',
    decisions: [
      'KCS-10342: draft B/L gross weight 18,400 kg, packing list and invoice 18,040 kg; correction request to MSC ready',
      'Quote Q-1182 for Bluewave Textiles: no reply in 2 days, follow-up drafted',
    ],
    mustContain: ['KCS-10342', 'Bluewave'],
  },
  {
    slug: 'nairobi-partner-rates',
    language: 'en',
    periodLabel: 'Yesterday',
    decisions: [
      'Horizon Foods quote (Sea Jebel Ali → Nairobi door): 3 of 4 partner rates in, best so far USD 2,840',
    ],
    mustContain: ['Horizon'],
  },
  {
    slug: 'duplicate-invoice',
    language: 'en',
    periodLabel: 'Yesterday',
    decisions: [
      'Sino Bridge Logistics invoice INV-77318 (USD 1,240.00) looks like a copy of INV-77310, already posted',
    ],
    mustContain: ['Sino Bridge'],
  },
  {
    slug: 'above-quote',
    language: 'en',
    periodLabel: 'Yesterday',
    decisions: ['MSC Gulf invoice AEJEA-55120: ocean freight AED 640 above the quoted cost'],
    mustContain: ['MSC'],
  },
  {
    slug: 'three-quotes',
    language: 'en',
    periodLabel: 'Yesterday',
    decisions: [
      'Quote Q-1201 for Zenith Electronics (Air Shenzhen → DXB, 1.2 t), USD 4,960, below the minimum margin: needs a manager',
      'Quote Q-1203 for Desert Rose Cosmetics (Air DXB → Almaty), AED 3,140',
      'Quote Q-1205 for Gulf Steel Works (Breakbulk Jebel Ali → Dammam), second option requested',
    ],
    mustContain: ['Zenith', 'Desert Rose', 'Gulf Steel'],
  },
  {
    slug: 'blocked-shipment',
    language: 'en',
    periodLabel: 'Yesterday',
    decisions: ['KCS-10336: commercial invoice still missing after 3 chases; the container arrives tomorrow'],
    mustContain: ['KCS-10336'],
  },
  {
    slug: 'arabic-owner',
    language: 'ar',
    periodLabel: 'أمس',
    decisions: [
      'عرض السعر Q-1194 لشركة الماجد للتجارة، أفضل خيار 5,816 درهم، بانتظار الموافقة',
      'KCS-10318: الفاتورة التجارية الموقعة ما زالت ناقصة، السفينة تصل يوم الخميس 29 أكتوبر',
    ],
    mustContain: ['الماجد', 'KCS-10318'],
  },
  {
    slug: 'arabic-invoice',
    language: 'ar',
    periodLabel: 'منذ الجمعة',
    decisions: ['فاتورة Desert Logistics رقم INV-5521 بقيمة 4,830.00 درهم: فاتورة ضريبية بدون رقم ضريبي'],
    mustContain: ['INV-5521'],
  },
  {
    slug: 'large-quote',
    language: 'en',
    periodLabel: 'Yesterday',
    decisions: [
      'Quote Q-1210 for Al Fajr Building Materials (6 × 40HC Jebel Ali → Dar es Salaam), AED 61,800, above Faisal’s limit',
    ],
    mustContain: ['Al Fajr'],
  },
  {
    slug: 'customs-papers',
    language: 'en',
    periodLabel: 'Yesterday',
    decisions: [
      'KCS-10291: customs papers requested from the shipper yesterday, no answer yet; arrives Saturday 31 October',
    ],
    mustContain: ['KCS-10291'],
  },
  {
    slug: 'vat-zero-rated',
    language: 'en',
    periodLabel: 'Yesterday',
    decisions: [
      'Emirates Port Services invoice: VAT charged on a zero-rated delivery order fee (AED 300 at risk)',
    ],
    mustContain: ['Emirates Port'],
  },
  {
    slug: 'two-mixed',
    language: 'en',
    periodLabel: 'Since Friday',
    decisions: [
      'Quote Q-1194 for Al Majid Trading, AED 5,816, waiting for approval',
      'Gulf Line Haulage invoice INV-20931: AED 2,150 above its lines',
    ],
    mustContain: ['Al Majid', 'Gulf Line'],
  },
];

export interface OwnerReplyCase {
  slug: string;
  message: string;
  language: Lang;
  /** Whether a "Reply YES to send …" is waiting. */
  pending: boolean;
  intent: 'approve' | 'reject' | 'confirm_yes' | 'confirm_no' | 'question' | 'open_app' | 'other';
  decisionIndex: number | null;
}

export const OWNER_DECISIONS = [
  { index: 1, title: 'Al Majid quote, AED 5,816' },
  { index: 2, title: 'KCS-10318 invoice still missing, ship arrives Thursday' },
  { index: 3, title: 'Desert Logistics invoice has no tax number' },
];

export const OWNER_PENDING_QUESTION = 'Reply YES to send Q-1194 (AED 5,816) to Al Majid Trading.';

export const OWNER_REPLY_CASES: OwnerReplyCase[] = [
  {
    slug: 'approve-al-majid',
    message: 'Approve the Al Majid quote',
    language: 'en',
    pending: false,
    intent: 'approve',
    decisionIndex: 1,
  },
  {
    slug: 'approve-number',
    message: 'ok go ahead with 1',
    language: 'en',
    pending: false,
    intent: 'approve',
    decisionIndex: 1,
  },
  {
    slug: 'send-the-chase',
    message: 'Yes send the chase to the shipper for 10318',
    language: 'en',
    pending: false,
    intent: 'approve',
    decisionIndex: 2,
  },
  {
    slug: 'approve-ambiguous',
    message: 'approve it',
    language: 'en',
    pending: false,
    intent: 'approve',
    decisionIndex: null,
  },
  {
    slug: 'reject-3',
    message: "Don't pay the Desert Logistics one",
    language: 'en',
    pending: false,
    intent: 'reject',
    decisionIndex: 3,
  },
  {
    slug: 'reject-number',
    message: 'no to 2, I will call them',
    language: 'en',
    pending: false,
    intent: 'reject',
    decisionIndex: 2,
  },
  {
    slug: 'yes-caps',
    message: 'YES',
    language: 'en',
    pending: true,
    intent: 'confirm_yes',
    decisionIndex: null,
  },
  {
    slug: 'yes-send',
    message: 'yes, send it',
    language: 'en',
    pending: true,
    intent: 'confirm_yes',
    decisionIndex: null,
  },
  {
    slug: 'no-wait',
    message: 'wait, not yet',
    language: 'en',
    pending: true,
    intent: 'confirm_no',
    decisionIndex: null,
  },
  {
    slug: 'yes-arabic',
    message: 'نعم',
    language: 'ar',
    pending: true,
    intent: 'confirm_yes',
    decisionIndex: null,
  },
  {
    slug: 'no-arabic',
    message: 'لا، انتظر',
    language: 'ar',
    pending: true,
    intent: 'confirm_no',
    decisionIndex: null,
  },
  {
    slug: 'question-arrivals',
    message: 'How many shipments arrive tomorrow?',
    language: 'en',
    pending: false,
    intent: 'question',
    decisionIndex: null,
  },
  {
    slug: 'question-arabic',
    message: 'كم شحنة تصل غداً؟',
    language: 'ar',
    pending: false,
    intent: 'question',
    decisionIndex: null,
  },
  {
    slug: 'open-app',
    message: "I'll look at it in Marsa",
    language: 'en',
    pending: false,
    intent: 'open_app',
    decisionIndex: null,
  },
  {
    slug: 'thanks',
    message: 'Thanks, good morning',
    language: 'en',
    pending: false,
    intent: 'other',
    decisionIndex: null,
  },
  {
    slug: 'approve-arabic',
    message: 'وافق على عرض الماجد',
    language: 'ar',
    pending: false,
    intent: 'approve',
    decisionIndex: 1,
  },
  {
    slug: 'approve-quote-number',
    message: 'Approve Q-1194 please',
    language: 'en',
    pending: false,
    intent: 'approve',
    decisionIndex: 1,
  },
  {
    slug: 'mixed-arabic-english',
    message: 'approve رقم 1',
    language: 'ar',
    pending: false,
    intent: 'approve',
    decisionIndex: 1,
  },
  {
    slug: 'yes-without-pending',
    message: 'yes',
    language: 'en',
    pending: false,
    intent: 'other',
    decisionIndex: null,
  },
  {
    slug: 'question-money',
    message: 'how much did we flag this month?',
    language: 'en',
    pending: false,
    intent: 'question',
    decisionIndex: null,
  },
];

export interface NarrativeCase {
  slug: string;
  kind: 'week' | 'month';
  label: string;
  metrics: Record<string, string>;
  previousMetrics: Record<string, string> | null;
  baseline: Record<string, string> | null;
  perCrew: Array<{ crew: string; tasks: string }>;
  notableItems: string[];
  /** A figure the English text must use. */
  mustUse: string;
}

const WEEK43_CREW = [
  { crew: 'Operations Coordinator', tasks: '1,840' },
  { crew: 'Documentation Officer', tasks: '864' },
  { crew: 'Accounts Payable Officer', tasks: '212' },
  { crew: 'Customer Service Officer', tasks: '196' },
  { crew: 'Pricing Officer', tasks: '94' },
];

const narrative = (
  slug: string,
  label: string,
  tasks: string,
  hours: string,
  caught: string,
  reply: string,
  extra: Partial<NarrativeCase> = {},
): NarrativeCase => ({
  slug,
  kind: 'week',
  label,
  metrics: {
    'tasks handled': tasks,
    'staff time freed (estimated)': hours,
    'errors caught before payment': caught,
    'median first reply to a quote request': reply,
  },
  previousMetrics: null,
  baseline: {
    'median first reply to a quote request': '3 h 20 min',
    'quote requests answered the same day': '61%',
  },
  perCrew: WEEK43_CREW,
  notableItems: [],
  mustUse: tasks,
  ...extra,
});

export const NARRATIVE_CASES: NarrativeCase[] = [
  narrative('week-43', 'Week 43 · 19 to 25 October', '3,412', '~186 h', 'AED 6,910', '14 min', {
    notableItems: ['19 document errors caught before filing', 'every quote followed up'],
  }),
  narrative('week-42', 'Week 42 · 12 to 18 October', '3,105', '~171 h', 'AED 4,220', '16 min', {
    previousMetrics: { 'tasks handled': '2,980' },
  }),
  narrative('week-41', 'Week 41 · 5 to 11 October', '2,980', '~160 h', 'AED 2,150', '18 min'),
  narrative('quiet-week', 'Week 40 · 28 September to 4 October', '1,204', '~62 h', 'AED 0', '22 min', {
    notableItems: ['public holiday on Thursday'],
  }),
  narrative('big-catch', 'Week 39 · 21 to 27 September', '2,640', '~140 h', 'AED 18,400', '19 min', {
    notableItems: ['a duplicate carrier invoice of AED 12,900 stopped before payment'],
  }),
  narrative(
    'reply-improved',
    'Week 44 · 26 October to 1 November',
    '3,560',
    '~192 h',
    'AED 3,300',
    '11 min',
    {
      previousMetrics: { 'median first reply to a quote request': '14 min' },
    },
  ),
  narrative('reply-slower', 'Week 45 · 2 to 8 November', '3,210', '~175 h', 'AED 1,980', '21 min', {
    previousMetrics: { 'median first reply to a quote request': '11 min' },
    notableItems: ['two staff on leave'],
  }),
  {
    ...narrative('october', 'October 2026', '13,880', '~752 h', 'AED 18,640', '14 min'),
    kind: 'month',
    previousMetrics: { 'tasks handled': '12,410', 'errors caught before payment': 'AED 11,200' },
  },
  {
    ...narrative('september', 'September 2026', '12,410', '~668 h', 'AED 11,200', '17 min'),
    kind: 'month',
  },
  narrative('docs-heavy', 'Week 38 · 14 to 20 September', '2,900', '~158 h', 'AED 1,040', '20 min', {
    perCrew: [
      { crew: 'Documentation Officer', tasks: '1,320' },
      { crew: 'Operations Coordinator', tasks: '1,100' },
    ],
  }),
  narrative('quotes-heavy', 'Week 37 · 7 to 13 September', '2,750', '~151 h', 'AED 760', '25 min', {
    notableItems: ['386 quote requests in the month so far'],
  }),
  narrative('first-week', 'Week 36 · 31 August to 6 September', '980', '~51 h', 'AED 300', '41 min', {
    notableItems: ['first week with the crew'],
    baseline: { 'median first reply to a quote request': '3 h 20 min' },
  }),
  narrative('no-baseline', 'Week 46 · 9 to 15 November', '3,330', '~180 h', 'AED 2,600', '13 min', {
    baseline: null,
  }),
  narrative('invoices-week', 'Week 47 · 16 to 22 November', '3,190', '~174 h', 'AED 9,450', '15 min', {
    notableItems: ['9 supplier invoices flagged', 'VAT at risk AED 1,412 shown separately'],
  }),
  narrative('ramadan-week', 'Week 48 · 23 to 29 November', '2,410', '~130 h', 'AED 1,100', '17 min', {
    notableItems: ['shorter working hours'],
  }),
];

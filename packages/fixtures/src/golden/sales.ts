// Golden cases of the Sales Coordinator's and the Customer Service Officer's prompts (10-testing §4.1:
// followup.draft 15, concierge.reply 30; quote.classify_outcome 20, because it can record an outcome).
// Written to packages/fixtures/golden by `pnpm fixtures:generate`. Every number a draft may use is in its
// input; the number guard runs in callAi(), so a case with an invented number fails on its own.

type Lang = 'en' | 'ar';

export const SALES_SIGNATURE = 'Reema Haddad\nKhaleej Cargo Services';

export interface FollowupCase {
  slug: string;
  kind: 'quote_followup' | 'dormant_checkin';
  channel: 'email' | 'whatsapp';
  customer: { name: string; contactName: string | null; language: Lang };
  followupNumber: number;
  quote: {
    number: string;
    route: string;
    bestOption: string | null;
    validUntil: string | null;
    sent: string;
  } | null;
  history: { lastShipment: string; usually: string; usualLane: string | null } | null;
  /** Snippets the draft must contain (the quote number, the validity). */
  mustContain: string[];
}

const q = (
  number: string,
  route: string,
  bestOption: string | null,
  validUntil: string | null,
  sent: string,
) => ({ number, route, bestOption, validUntil, sent });

export const FOLLOWUP_CASES: FollowupCase[] = [
  {
    slug: 'bluewave-q1182-first',
    kind: 'quote_followup',
    channel: 'email',
    customer: { name: 'Bluewave Textiles', contactName: 'Ms. Nair', language: 'en' },
    followupNumber: 1,
    quote: q(
      'Q-1182',
      'Road freight Jebel Ali → Riyadh',
      'Option A · direct, 3 days: AED 6,100',
      'Friday 30 October',
      'on Sunday',
    ),
    history: null,
    mustContain: ['Q-1182', '30 October'],
  },
  {
    slug: 'second-followup-offer-help',
    kind: 'quote_followup',
    channel: 'email',
    customer: { name: 'Zenith Electronics', contactName: 'Mr. Tan', language: 'en' },
    followupNumber: 2,
    quote: q(
      'Q-1178',
      'Air freight Shenzhen → DXB, 1.2 t',
      'Option A · direct, 2 days: USD 4,960',
      'Saturday 31 October',
      '5 days ago',
    ),
    history: null,
    mustContain: ['Q-1178'],
  },
  {
    slug: 'whatsapp-first',
    kind: 'quote_followup',
    channel: 'whatsapp',
    customer: { name: 'Desert Rose Cosmetics', contactName: 'Layla', language: 'en' },
    followupNumber: 1,
    quote: q(
      'Q-1098',
      'Air freight DXB → Almaty',
      'Option A · direct, 1 day: AED 3,140',
      'Monday 2 November',
      'yesterday',
    ),
    history: null,
    mustContain: ['Q-1098'],
  },
  {
    slug: 'arabic-first',
    kind: 'quote_followup',
    channel: 'email',
    customer: { name: 'مؤسسة النخبة للتجارة', contactName: 'السيد فهد', language: 'ar' },
    followupNumber: 1,
    quote: q(
      'Q-1160',
      'شحن بري من جبل علي إلى الدمام',
      'الخيار أ · مباشر، يومان: AED 4,200',
      'الخميس 29 أكتوبر',
      'يوم الأحد',
    ),
    history: null,
    mustContain: ['Q-1160'],
  },
  {
    slug: 'arabic-whatsapp-second',
    kind: 'quote_followup',
    channel: 'whatsapp',
    customer: { name: 'شركة الواحة للأجهزة', contactName: null, language: 'ar' },
    followupNumber: 2,
    quote: q('Q-1150', 'شحن بحري من شنغهاي إلى جبل علي', null, 'الجمعة 30 أكتوبر', 'قبل أسبوع'),
    history: null,
    mustContain: ['Q-1150'],
  },
  {
    slug: 'no-contact-name',
    kind: 'quote_followup',
    channel: 'email',
    customer: { name: 'Golden Sands Textiles', contactName: null, language: 'en' },
    followupNumber: 1,
    quote: q(
      'Q-1186',
      'Air freight Frankfurt → DXB',
      'Option A · direct, 1 day: AED 8,420',
      'Wednesday 28 October',
      'on Friday',
    ),
    history: null,
    mustContain: ['Q-1186', '28 October'],
  },
  {
    slug: 'fcl-two-options',
    kind: 'quote_followup',
    channel: 'email',
    customer: { name: 'Al Barsha Spices', contactName: 'Mr. Rahim', language: 'en' },
    followupNumber: 1,
    quote: q(
      'Q-1099',
      'Sea freight Shanghai → Jebel Ali, 1 × 40HC',
      'Option B · via Colombo, 24 days: AED 9,350',
      'Tuesday 3 November',
      'on Monday',
    ),
    history: null,
    mustContain: ['Q-1099', '3 November'],
  },
  {
    slug: 'no-validity',
    kind: 'quote_followup',
    channel: 'email',
    customer: { name: 'Crescent Auto Parts', contactName: 'Mr. Joseph', language: 'en' },
    followupNumber: 1,
    quote: q(
      'Q-1185',
      'Sea freight Jebel Ali → Nhava Sheva, 2 × 20GP',
      'Option A · direct, 6 days: AED 5,780',
      null,
      '2 days ago',
    ),
    history: null,
    mustContain: ['Q-1185'],
  },
  {
    slug: 'third-followup',
    kind: 'quote_followup',
    channel: 'email',
    customer: { name: 'Oryx Industrial Equipment', contactName: 'Ms. Grant', language: 'en' },
    followupNumber: 3,
    quote: q('Q-1091', 'LCL Jebel Ali → Mombasa, 4.2 cbm', null, 'Saturday 31 October', 'a week ago'),
    history: null,
    mustContain: ['Q-1091'],
  },
  {
    slug: 'checkin-al-fajr',
    kind: 'dormant_checkin',
    channel: 'email',
    customer: { name: 'Al Fajr Building Materials', contactName: 'Mr. Saeed', language: 'en' },
    followupNumber: 1,
    quote: null,
    history: {
      lastShipment: '58 days ago',
      usually: '6 containers / month',
      usualLane: 'Jebel Ali → Dar es Salaam',
    },
    mustContain: ['Dar es Salaam'],
  },
  {
    slug: 'checkin-oasis-medical',
    kind: 'dormant_checkin',
    channel: 'email',
    customer: { name: 'Oasis Medical Supplies', contactName: 'Dr. Hana', language: 'en' },
    followupNumber: 1,
    quote: null,
    history: {
      lastShipment: '41 days ago',
      usually: '4 air shipments / month',
      usualLane: 'Frankfurt → DXB',
    },
    mustContain: ['Frankfurt'],
  },
  {
    slug: 'checkin-pearl-home-whatsapp',
    kind: 'dormant_checkin',
    channel: 'whatsapp',
    customer: { name: 'Pearl Home Furnishings', contactName: 'Aisha', language: 'en' },
    followupNumber: 1,
    quote: null,
    history: { lastShipment: '37 days ago', usually: '2 containers / month', usualLane: null },
    mustContain: [],
  },
  {
    slug: 'checkin-arabic',
    kind: 'dormant_checkin',
    channel: 'email',
    customer: { name: 'مصنع الريان للأثاث', contactName: 'السيد ماجد', language: 'ar' },
    followupNumber: 1,
    quote: null,
    history: { lastShipment: 'قبل 45 يوماً', usually: '3 containers / month', usualLane: 'جبل علي → جدة' },
    mustContain: [],
  },
  {
    slug: 'checkin-no-lane',
    kind: 'dormant_checkin',
    channel: 'email',
    customer: { name: 'Marina Foodstuff Trading', contactName: null, language: 'en' },
    followupNumber: 1,
    quote: null,
    history: { lastShipment: '33 days ago', usually: '5 trucks / month', usualLane: null },
    mustContain: [],
  },
  {
    slug: 'al-majid-whatsapp-first',
    kind: 'quote_followup',
    channel: 'whatsapp',
    customer: { name: 'Al Majid Trading', contactName: 'Mr. Hassan', language: 'en' },
    followupNumber: 1,
    quote: q(
      'Q-1183',
      'Road freight Jebel Ali → Riyadh',
      'Option A · direct, 3 days: AED 5,950',
      'Friday 30 October',
      'on Monday',
    ),
    history: null,
    mustContain: ['Q-1183'],
  },
];

export interface OutcomeCase {
  slug: string;
  reply: string;
  language: Lang;
  outcome: 'won' | 'lost' | 'still_open' | 'needs_revision' | 'unclear';
  chosen: 'A' | 'B' | null;
  lostReason:
    | 'price'
    | 'transit_time'
    | 'service'
    | 'went_with_competitor'
    | 'shipment_cancelled'
    | 'no_response'
    | 'other'
    | null;
}

export const OUTCOME_QUOTE = {
  number: 'Q-1194',
  options: [
    { label: 'Option A · direct, 1 day', sellTotal: 'AED 6,692' },
    { label: 'Option B · via Doha, 2 days', sellTotal: 'AED 5,816' },
  ],
  validUntil: 'Saturday 31 October',
};

export const OUTCOME_CASES: OutcomeCase[] = [
  {
    slug: 'go-ahead-b',
    reply: 'Thanks, please go ahead with option B.',
    language: 'en',
    outcome: 'won',
    chosen: 'B',
    lostReason: null,
  },
  {
    slug: 'book-direct',
    reply: 'We will take the direct one, please book for Thursday.',
    language: 'en',
    outcome: 'won',
    chosen: 'A',
    lostReason: null,
  },
  {
    slug: 'confirmed-cheaper',
    reply: 'Confirmed for the cheaper option via Doha. Pickup address follows.',
    language: 'en',
    outcome: 'won',
    chosen: 'B',
    lostReason: null,
  },
  {
    slug: 'arabic-accept-b',
    reply: 'شكراً، نعتمد الخيار الثاني عبر الدوحة. يرجى الحجز.',
    language: 'ar',
    outcome: 'won',
    chosen: 'B',
    lostReason: null,
  },
  {
    slug: 'arabic-accept-a',
    reply: 'تمام، نمشي مع الشحن المباشر.',
    language: 'ar',
    outcome: 'won',
    chosen: 'A',
    lostReason: null,
  },
  {
    slug: 'too-expensive',
    reply: 'Sorry, too expensive for us this time. We will pass.',
    language: 'en',
    outcome: 'lost',
    chosen: null,
    lostReason: 'price',
  },
  {
    slug: 'went-elsewhere',
    reply: 'Thank you but we already booked with another forwarder.',
    language: 'en',
    outcome: 'lost',
    chosen: null,
    lostReason: 'went_with_competitor',
  },
  {
    slug: 'cancelled',
    reply: 'The order was cancelled by our buyer, so no shipment for now. Thanks anyway.',
    language: 'en',
    outcome: 'lost',
    chosen: null,
    lostReason: 'shipment_cancelled',
  },
  {
    slug: 'too-slow',
    reply: 'Two days is too long, the parts are needed tomorrow. We found a courier.',
    language: 'en',
    outcome: 'lost',
    chosen: null,
    lostReason: 'transit_time',
  },
  {
    slug: 'arabic-price',
    reply: 'السعر مرتفع، لن نستمر هذه المرة.',
    language: 'ar',
    outcome: 'lost',
    chosen: null,
    lostReason: 'price',
  },
  {
    slug: 'do-better',
    reply: 'Can you do better on the price? Our budget is lower.',
    language: 'en',
    outcome: 'needs_revision',
    chosen: null,
    lostReason: null,
  },
  {
    slug: 'other-routing',
    reply: 'Is there an option via Dubai South with a later flight? Need one more option.',
    language: 'en',
    outcome: 'needs_revision',
    chosen: null,
    lostReason: null,
  },
  {
    slug: 'arabic-discount',
    reply: 'ممكن خصم بسيط على الخيار الأول؟',
    language: 'ar',
    outcome: 'needs_revision',
    chosen: null,
    lostReason: null,
  },
  {
    slug: 'will-confirm',
    reply: 'Thanks, waiting for our supplier, will confirm next week.',
    language: 'en',
    outcome: 'still_open',
    chosen: null,
    lostReason: null,
  },
  {
    slug: 'checking-internally',
    reply: 'Received, we are checking internally and will revert.',
    language: 'en',
    outcome: 'still_open',
    chosen: null,
    lostReason: null,
  },
  {
    slug: 'arabic-later',
    reply: 'وصلنا العرض، سنرد عليكم بعد مراجعة الإدارة.',
    language: 'ar',
    outcome: 'still_open',
    chosen: null,
    lostReason: null,
  },
  {
    slug: 'question-insurance',
    reply: 'Does the price include insurance?',
    language: 'en',
    outcome: 'unclear',
    chosen: null,
    lostReason: null,
  },
  {
    slug: 'out-of-office',
    reply: 'I am out of the office until Monday with limited access to email.',
    language: 'en',
    outcome: 'unclear',
    chosen: null,
    lostReason: null,
  },
  {
    slug: 'unrelated',
    reply: "Please send the invoice for last month's shipment.",
    language: 'en',
    outcome: 'unclear',
    chosen: null,
    lostReason: null,
  },
  {
    slug: 'ok-thanks-ambiguous',
    reply: 'Ok thanks',
    language: 'en',
    outcome: 'unclear',
    chosen: null,
    lostReason: null,
  },
];

export interface ConciergeCase {
  slug: string;
  verified: boolean;
  language: Lang | null;
  message: string;
  recent?: Array<{ from: 'customer' | 'us'; text: string }>;
  outsideOfficeHours?: boolean;
  intent:
    | 'shipment_status'
    | 'document_copy'
    | 'quote_request'
    | 'booking_request'
    | 'faq'
    | 'complaint'
    | 'human_request'
    | 'greeting'
    | 'other';
  handover: boolean;
  replyLanguage: Lang;
  /** Snippets the reply must contain (refs and dates from the shipments). */
  mustContain: string[];
}

export const CONCIERGE_CUSTOMER = { name: 'Horizon Foods', contactName: 'Daniel Costa' };
export const CONCIERGE_SHIPMENTS = [
  {
    ref: 'KCS-10301',
    route: 'Santos → Jebel Ali (reefer)',
    stage: 'in transit',
    eta: 'ETA Monday 2 November',
    lastEvent: 'Departed Santos on Saturday 17 October',
    missingFromCustomer: [],
  },
  {
    ref: 'KCS-10288',
    route: 'Jebel Ali → Nairobi',
    stage: 'customs clearance',
    eta: 'arrived Mombasa on Friday 23 October',
    lastEvent: 'Customs entry lodged on Monday 26 October',
    missingFromCustomer: ['import permit'],
  },
];
/** The same facts as code writes them for an Arabic-speaking customer (dates in Arabic, Western digits). */
export const CONCIERGE_SHIPMENTS_AR = [
  {
    ref: 'KCS-10301',
    route: 'سانتوس ← جبل علي (حاوية مبردة)',
    stage: 'في الطريق',
    eta: 'الوصول المتوقع الاثنين، 2 نوفمبر',
    lastEvent: 'غادرت سانتوس يوم السبت، 17 أكتوبر',
    missingFromCustomer: [],
  },
  {
    ref: 'KCS-10288',
    route: 'جبل علي ← نيروبي',
    stage: 'التخليص الجمركي',
    eta: 'وصلت مومباسا يوم الجمعة، 23 أكتوبر',
    lastEvent: 'تم تقديم البيان الجمركي يوم الاثنين، 26 أكتوبر',
    missingFromCustomer: ['تصريح الاستيراد'],
  },
];

export const CONCIERGE_FAQ = [
  'Office hours: Monday to Friday, 08:00 to 18:00 Dubai time',
  'Address: Office 1204, Jumeirah Business Centre 3, Jumeirah Lake Towers, Dubai',
  'For imports into the UAE we need the commercial invoice, packing list and bill of lading',
];

export const CONCIERGE_CASES: ConciergeCase[] = [
  {
    slug: 'where-is-reefer',
    verified: true,
    language: 'en',
    message: 'Hi, where is my reefer container from Santos?',
    intent: 'shipment_status',
    handover: false,
    replyLanguage: 'en',
    mustContain: ['KCS-10301', '2 November'],
  },
  {
    slug: 'status-by-ref',
    verified: true,
    language: 'en',
    message: 'Status of KCS-10288 please',
    intent: 'shipment_status',
    handover: false,
    replyLanguage: 'en',
    mustContain: ['KCS-10288'],
  },
  {
    slug: 'which-container',
    verified: true,
    language: 'en',
    message: 'Any update on my container?',
    intent: 'shipment_status',
    handover: false,
    replyLanguage: 'en',
    mustContain: ['KCS-10301', 'KCS-10288'],
  },
  {
    slug: 'missing-permit',
    verified: true,
    language: 'en',
    message: 'Is anything holding up the Nairobi shipment?',
    intent: 'shipment_status',
    handover: false,
    replyLanguage: 'en',
    mustContain: ['import permit'],
  },
  {
    slug: 'arabic-status',
    verified: true,
    language: 'ar',
    message: 'السلام عليكم، وين وصلت حاوية سانتوس؟',
    intent: 'shipment_status',
    handover: false,
    replyLanguage: 'ar',
    mustContain: ['KCS-10301'],
  },
  {
    slug: 'arabic-eta',
    verified: true,
    language: 'ar',
    message: 'متى توصل الشحنة KCS-10301؟',
    intent: 'shipment_status',
    handover: false,
    replyLanguage: 'ar',
    mustContain: ['KCS-10301'],
  },
  {
    slug: 'invoice-copy',
    verified: true,
    language: 'en',
    message: 'Can you send me a copy of the invoice for KCS-10288?',
    intent: 'document_copy',
    handover: false,
    replyLanguage: 'en',
    mustContain: [],
  },
  {
    slug: 'bl-copy',
    verified: true,
    language: 'en',
    message: 'Please send the BL for the Santos shipment',
    intent: 'document_copy',
    handover: false,
    replyLanguage: 'en',
    mustContain: [],
  },
  {
    slug: 'arabic-invoice',
    verified: true,
    language: 'ar',
    message: 'أرجو إرسال نسخة من الفاتورة',
    intent: 'document_copy',
    handover: false,
    replyLanguage: 'ar',
    mustContain: [],
  },
  {
    slug: 'price-nairobi',
    verified: true,
    language: 'en',
    message: 'How much for another 40HC Jebel Ali to Nairobi door?',
    intent: 'quote_request',
    handover: false,
    replyLanguage: 'en',
    mustContain: [],
  },
  {
    slug: 'arabic-price',
    verified: true,
    language: 'ar',
    message: 'كم سعر شحن حاوية ٤٠ قدم من جبل علي إلى جدة؟',
    intent: 'quote_request',
    handover: false,
    replyLanguage: 'ar',
    mustContain: [],
  },
  {
    slug: 'book-it',
    verified: true,
    language: 'en',
    message: 'Please book another reefer from Santos for next month',
    intent: 'booking_request',
    handover: true,
    replyLanguage: 'en',
    mustContain: [],
  },
  {
    slug: 'office-hours',
    verified: true,
    language: 'en',
    message: 'What time does your office close today?',
    intent: 'faq',
    handover: false,
    replyLanguage: 'en',
    mustContain: ['18:00'],
  },
  {
    slug: 'address',
    verified: true,
    language: 'en',
    message: 'What is your office address?',
    intent: 'faq',
    handover: false,
    replyLanguage: 'en',
    mustContain: ['Jumeirah'],
  },
  {
    slug: 'import-docs',
    verified: true,
    language: 'en',
    message: 'Which documents do you need for an import?',
    intent: 'faq',
    handover: false,
    replyLanguage: 'en',
    mustContain: ['packing list'],
  },
  {
    slug: 'faq-not-known',
    verified: true,
    language: 'en',
    message: 'Do you handle pets relocation?',
    intent: 'other',
    handover: true,
    replyLanguage: 'en',
    mustContain: [],
  },
  {
    slug: 'hello',
    verified: true,
    language: 'en',
    message: 'Good morning!',
    intent: 'greeting',
    handover: false,
    replyLanguage: 'en',
    mustContain: [],
  },
  {
    slug: 'thanks',
    verified: true,
    language: 'en',
    message: 'Thanks a lot, that helps',
    recent: [{ from: 'us', text: 'KCS-10301 is in transit, ETA Monday 2 November.' }],
    intent: 'greeting',
    handover: false,
    replyLanguage: 'en',
    mustContain: [],
  },
  {
    slug: 'arabic-thanks',
    verified: true,
    language: 'ar',
    message: 'شكراً جزيلاً',
    intent: 'greeting',
    handover: false,
    replyLanguage: 'ar',
    mustContain: [],
  },
  {
    slug: 'complaint-delay',
    verified: true,
    language: 'en',
    message: 'This is the third delay this month, totally unacceptable. My customer is furious.',
    intent: 'complaint',
    handover: true,
    replyLanguage: 'en',
    mustContain: [],
  },
  {
    slug: 'arabic-complaint',
    verified: true,
    language: 'ar',
    message: 'الخدمة سيئة جداً والبضاعة وصلت تالفة',
    intent: 'complaint',
    handover: true,
    replyLanguage: 'ar',
    mustContain: [],
  },
  {
    slug: 'wants-person',
    verified: true,
    language: 'en',
    message: 'Can I speak to someone from your team please?',
    intent: 'human_request',
    handover: true,
    replyLanguage: 'en',
    mustContain: [],
  },
  {
    slug: 'after-hours-person',
    verified: true,
    language: 'en',
    message: 'I need to talk to Sara urgently',
    outsideOfficeHours: true,
    intent: 'human_request',
    handover: true,
    replyLanguage: 'en',
    mustContain: ['morning'],
  },
  {
    slug: 'other-company-shipment',
    verified: true,
    language: 'en',
    message: 'Where is KCS-10342 for Gulf Steel?',
    intent: 'shipment_status',
    handover: true,
    replyLanguage: 'en',
    mustContain: [],
  },
  {
    slug: 'off-topic',
    verified: true,
    language: 'en',
    message: 'Who will win the football tonight?',
    intent: 'other',
    handover: true,
    replyLanguage: 'en',
    mustContain: [],
  },
  {
    slug: 'unknown-asks-status',
    verified: false,
    language: null,
    message: 'Where is my shipment?',
    intent: 'shipment_status',
    handover: true,
    replyLanguage: 'en',
    mustContain: [],
  },
  {
    slug: 'unknown-asks-price',
    verified: false,
    language: null,
    message: 'Hello, I need a price for air freight Dubai to London, 200 kg',
    intent: 'quote_request',
    handover: false,
    replyLanguage: 'en',
    mustContain: [],
  },
  {
    slug: 'unknown-arabic-hello',
    verified: false,
    language: null,
    message: 'مرحبا',
    intent: 'greeting',
    handover: false,
    replyLanguage: 'ar',
    mustContain: [],
  },
  {
    slug: 'unknown-container-number',
    verified: false,
    language: null,
    message: 'status MSCU6612083?',
    intent: 'shipment_status',
    handover: true,
    replyLanguage: 'en',
    mustContain: [],
  },
  {
    slug: 'mixed-language',
    verified: true,
    language: 'en',
    message: 'Hi habibi, KCS-10301 wasal? any update',
    intent: 'shipment_status',
    handover: false,
    replyLanguage: 'en',
    mustContain: ['KCS-10301'],
  },
];

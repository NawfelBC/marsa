// The demo tenant's report settings (09 §1.5 Reports): the minutes each task saves (tuned so week 43 reads
// "~186 h of staff time freed") and the diagnostic baseline measured 8 to 19 September, before Marsa.

export const DEMO_TIME_SAVED = {
  'message.processed': 1,
  'document.extracted': 5,
  'invoice.checked': 5,
  'whatsapp.answered': 6,
  'quote.drafted': 12,
  'chase.drafted': 5,
  'followup.drafted': 5,
  'rate_request.drafted': 15,
  'brief.sent': 15,
  'report.composed': 30,
} as const;

export const DEMO_BASELINE = {
  measuredFrom: '2026-09-08',
  measuredTo: '2026-09-19',
  metrics: {
    medianFirstReplySeconds: 12_000,
    answeredSameDayPercent: 61,
    followedUpPercent: 12,
    documentErrorsCaught: 'not_measured',
    invoicesCheckedPercent: 'spot_checks',
  },
} as const;

/**
 * The Chief of Staff's narrative for the seeded reports (written once, stored like a generated one; the
 * figures in it are the report's own).
 */
export const DEMO_NARRATIVES = {
  week43: {
    en: {
      headline: 'Quote replies went out in a median of 14 min this week, against 3 h 20 min before Marsa.',
      paragraphs: [
        'The crew handled 3,412 tasks, freeing an estimated ~186 h of staff time. The Operations Coordinator linked 1,840 emails to their shipments and the Documentation Officer read 864 documents.',
        'AED 6,910 in supplier invoice errors was caught before payment, and 19 document errors were caught before filing. 97% of quote requests were answered the same day, and every quote left without an answer was followed up.',
        'Recommendation: keep confirming the Pricing Officer’s learned rules each week, so more quotes go out without edits.',
      ],
      highlights: ['3,412 tasks', '~186 h freed', 'AED 6,910 caught', '14 min median reply'],
    },
    ar: {
      headline:
        'أُرسلت الردود على طلبات الأسعار هذا الأسبوع خلال 14 min في المتوسط، مقابل 3 h 20 min قبل مرسى.',
      paragraphs: [
        'أنجز الفريق 3,412 مهمة، ووفّر ما يقدّر بنحو ~186 h من وقت الموظفين. ربط منسّق العمليات 1,840 رسالة بشحناتها، وقرأ مسؤول المستندات 864 مستنداً.',
        'اكتُشفت أخطاء بقيمة AED 6,910 في فواتير الموردين قبل الدفع، و19 خطأً في المستندات قبل تقديمها. أُجيب على 97% من طلبات الأسعار في اليوم نفسه، وتمت متابعة كل عرض سعر لم يصل عليه رد.',
        'التوصية: الاستمرار في تأكيد القواعد التي يتعلّمها مسؤول التسعير كل أسبوع، ليُرسل عدد أكبر من العروض دون تعديل.',
      ],
      highlights: ['3,412 مهمة', '~186 h', 'AED 6,910', '14 min'],
    },
    notes: null,
  },
} as const;

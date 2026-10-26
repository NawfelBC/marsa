import type { CopyDecision, CopyType } from '@marsa/core/concierge';

// The words around document copies and media, written by code in the customer's language: what is
// attached, what is issued, what a colleague sends (02 §3.9 steps 3–4). No AI text decides what goes.

const LABEL: Record<CopyType, { en: string; ar: string }> = {
  customer_invoice: { en: 'invoice', ar: 'الفاتورة' },
  bill_of_lading: { en: 'bill of lading', ar: 'بوليصة الشحن' },
  delivery_order: { en: 'delivery order', ar: 'إذن التسليم' },
};

export function copyReply(decisions: CopyDecision[], ref: string, language: 'en' | 'ar'): string {
  const ar = language === 'ar';
  return decisions
    .map((d) => {
      const label = LABEL[d.docType][language];
      switch (d.outcome) {
        case 'attach':
          return ar ? `مرفق ${label} للشحنة ${ref}.` : `Here is the ${label} for ${ref}.`;
        case 'issued':
          return ar ? `تم إصدار ${label} للشحنة ${ref}.` : `The ${label} for ${ref} has been issued.`;
        case 'not_yet':
          return ar ? `${label} للشحنة ${ref} لم يصدر بعد.` : `The ${label} for ${ref} is not issued yet.`;
        case 'person':
          return ar
            ? `سيرسل لكم أحد زملائنا ${label} للشحنة ${ref} قريباً.`
            : `A colleague will send you the ${label} for ${ref} shortly.`;
      }
    })
    .join('\n');
}

/** A message with only files: a photo or document is thanked for, a voice note asks for text. */
export function mediaReply(kind: 'papers' | 'voice', language: 'en' | 'ar'): string {
  if (kind === 'papers')
    return language === 'ar'
      ? 'شكراً، استلمنا المستند. سيراجعه فريقنا ويعود إليكم.'
      : 'Thank you, we have received your document. Our team will check it and get back to you.';
  return language === 'ar'
    ? 'شكراً لرسالتكم الصوتية. هل يمكنكم كتابة سؤالكم؟ يساعدنا ذلك على الرد بسرعة.'
    : 'Thank you for your voice note. Could you type your question? It helps us answer quickly.';
}

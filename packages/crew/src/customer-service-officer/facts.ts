import type { ShipmentStage } from '@marsa/core/enums';
import type { conciergeRepo } from '@marsa/db';

// The facts the WhatsApp assistant may use about a shipment (02 §3.9 step 4), written by code in the
// customer's language: the stage in words, dates spelled out (Western digits), what they still have to
// send. The assistant only phrases them.

const STAGE: Record<ShipmentStage, { en: string; ar: string }> = {
  quoted: { en: 'quoted', ar: 'تم تقديم العرض' },
  booked: { en: 'booked', ar: 'تم الحجز' },
  documents_pending: { en: 'documents being prepared', ar: 'تجهيز المستندات' },
  in_transit: { en: 'in transit', ar: 'في الطريق' },
  arrived: { en: 'arrived', ar: 'وصلت' },
  customs: { en: 'customs clearance', ar: 'التخليص الجمركي' },
  delivered: { en: 'delivered', ar: 'تم التسليم' },
  closed: { en: 'closed', ar: 'مغلقة' },
  cancelled: { en: 'cancelled', ar: 'ملغاة' },
};

const date = (d: Date, language: 'en' | 'ar', timeZone: string) =>
  new Intl.DateTimeFormat(language === 'ar' ? 'ar-AE-u-nu-latn' : 'en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone,
  })
    .format(d)
    .replace(language === 'en' ? ',' : '\u0000', '');

export function shipmentFacts(s: conciergeRepo.PartyShipment, language: 'en' | 'ar', timeZone: string) {
  const ar = language === 'ar';
  const stage = STAGE[s.stage as ShipmentStage]?.[language] ?? s.stage.replace(/_/g, ' ');
  const eta = s.ata
    ? `${ar ? 'وصلت يوم' : 'arrived'} ${date(s.ata, language, timeZone)}`
    : s.eta
      ? `${ar ? 'الوصول المتوقع' : 'ETA'} ${date(s.eta, language, timeZone)}`
      : null;
  return {
    ref: s.ref,
    route: [s.originName, s.destinationName].filter(Boolean).join(ar ? ' ← ' : ' → ') || s.mode,
    stage,
    eta,
    lastEvent: s.lastEvent ? `${s.lastEvent.title} (${date(s.lastEvent.at, language, timeZone)})` : null,
    missingFromCustomer: s.missingFromCustomer,
  };
}

/**
 * A status reply written by code alone (02 §3.9 step 5): what the status policy may send without a person,
 * since no model words are in it.
 */
export function statusReply(facts: ReturnType<typeof shipmentFacts>, language: 'en' | 'ar'): string {
  if (language === 'ar') {
    return [
      `الشحنة ${facts.ref} (${facts.route}): ${facts.stage}.`,
      facts.eta ? `${facts.eta}.` : null,
      facts.missingFromCustomer.length ? `ما زلنا بانتظار: ${facts.missingFromCustomer.join('، ')}.` : null,
    ]
      .filter(Boolean)
      .join(' ');
  }
  return [
    `${facts.ref} (${facts.route}): ${facts.stage}.`,
    facts.eta ? `${facts.eta}.` : null,
    facts.missingFromCustomer.length
      ? `We are still waiting for: ${facts.missingFromCustomer.join(', ')}.`
      : null,
  ]
    .filter(Boolean)
    .join(' ');
}

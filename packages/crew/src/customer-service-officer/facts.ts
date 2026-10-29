import type { ShipmentStage } from '@marsa/core/enums';
import type { Rules } from '@marsa/core/rules';
import { milestoneTitle, SOURCE_WORDS, type StoredMilestone } from '@marsa/core/tracking';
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

const MILESTONE_AR: Record<StoredMilestone['kind'], string> = {
  booked: 'تم الحجز',
  gate_in: 'دخلت الميناء',
  loaded: 'تم التحميل',
  departed: 'غادرت',
  transhipped: 'مسافنة',
  arrived: 'وصلت',
  discharged: 'تم التفريغ',
  released: 'تم الإفراج',
  gate_out: 'خرجت من الميناء',
  delivered: 'تم التسليم',
  empty_returned: 'أعيدت الحاوية فارغة',
};

const ago = (hours: number, ar: boolean) => {
  if (hours < 1) return ar ? 'قبل أقل من ساعة' : 'less than an hour ago';
  if (hours < 48) return ar ? `قبل ${Math.round(hours)} ساعة` : `${Math.round(hours)} h ago`;
  return ar ? `قبل ${Math.round(hours / 24)} أيام` : `${Math.round(hours / 24)} days ago`;
};

/** The newest milestone the customer can be told: the last thing that happened, else the newest estimate. */
export function latestMilestone(milestones: StoredMilestone[]): StoredMilestone | null {
  const by = (list: StoredMilestone[]) =>
    [...list].sort((a, b) => b.at.getTime() - a.at.getTime())[0] ?? null;
  return by(milestones.filter((m) => m.classifier === 'actual')) ?? by(milestones);
}

/**
 * The tracking line (FEATURES-WOW §6.2): the latest milestone with its source and age, and a note when it
 * is older than the tenant's limit (48 h at sea, 12 h near arrival by default), so the reply never sounds
 * surer than the data.
 */
export function trackingFacts(
  latest: StoredMilestone,
  eta: Date | null,
  now: Date,
  tracking: Rules['tracking'],
  language: 'en' | 'ar',
  timeZone: string,
): { tracking: string; trackingStale?: string } {
  const ar = language === 'ar';
  const hours = (now.getTime() - latest.receivedAt.getTime()) / 3_600_000;
  const nearArrival = eta !== null && eta.getTime() - now.getTime() < 48 * 3_600_000;
  const limit = nearArrival ? tracking.staleNearArrivalHours : tracking.staleAtSeaHours;
  const place = latest.locationName ?? latest.locationCode;
  const what = ar ? `${MILESTONE_AR[latest.kind]}${place ? ` ${place}` : ''}` : milestoneTitle(latest);
  const line = ar
    ? `${what} يوم ${date(latest.at, language, timeZone)} (المصدر: ${SOURCE_WORDS[latest.source]}، ${ago(hours, true)})`
    : `${what} on ${date(latest.at, language, timeZone)} (from the ${SOURCE_WORDS[latest.source]}, ${ago(hours, false)})`;
  if (hours <= limit) return { tracking: line };
  return {
    tracking: line,
    trackingStale: ar
      ? 'هذا آخر تحديث لدينا، ونتحقق من الناقل للحصول على تحديث أحدث.'
      : 'That is our latest update; we are checking with the carrier for a newer one.',
  };
}

export function shipmentFacts(
  s: conciergeRepo.PartyShipment,
  language: 'en' | 'ar',
  timeZone: string,
  track?: { milestones: StoredMilestone[]; now: Date; rules: Rules['tracking'] },
) {
  const ar = language === 'ar';
  const latest = track ? latestMilestone(track.milestones) : null;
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
    // Only when a milestone exists: the facts of a shipment without one read exactly as before.
    ...(latest && track
      ? trackingFacts(latest, s.ata ? null : s.eta, track.now, track.rules, language, timeZone)
      : {}),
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
      facts.tracking ? `${facts.tracking}.` : null,
      facts.eta ? `${facts.eta}.` : null,
      facts.trackingStale ?? null,
      facts.missingFromCustomer.length ? `ما زلنا بانتظار: ${facts.missingFromCustomer.join('، ')}.` : null,
    ]
      .filter(Boolean)
      .join(' ');
  }
  return [
    `${facts.ref} (${facts.route}): ${facts.stage}.`,
    facts.tracking ? `${facts.tracking}.` : null,
    facts.eta ? `${facts.eta}.` : null,
    facts.trackingStale ?? null,
    facts.missingFromCustomer.length
      ? `We are still waiting for: ${facts.missingFromCustomer.join(', ')}.`
      : null,
  ]
    .filter(Boolean)
    .join(' ');
}

import type { AnchorOffset } from '@marsa/core/anchor';
import { BACKGROUND_CUSTOMER_KEYS, ALL_DEMO_ORGANIZATIONS } from './organizations';
import type { Rng } from './rng';
import { minutesOf, wallClock, when } from './time';
import type { SeedQuote } from './types';

// September and October quote requests behind the Quotes screen and the weekly report (09 §1.5):
// - October: 386 requests (352 drafted by the Pricing Officer, 34 handed to a person), median first reply
//   14 min; 104 won, 41 lost (price 24, transit time 9, others 8) and the rest expired among the quotes
//   decided in October: a 27% win rate, 34% / 22% / 11% by reply speed; 17 won after a follow-up.
// - September: 354 requests, a 21% win rate.
// - Week 43: median first reply 14 min, 97% answered the same day, every quote left without an answer
//   for two days followed up.
// Each quote is placed by its outcome (won and lost soon after sending, expired 7 days after), so the
// month counts hold by construction; the existing story quotes (today's, Al Majid's) count toward them.

export const QUOTE_HISTORY = {
  octoberRequests: 386,
  septemberRequests: 354,
  octoberHanded: 34,
  octoberWon: 104,
  octoberLost: { price: 24, transit_time: 9, other: 8 },
  octoberWonAfterFollowup: 17,
  septemberWon: 68,
  septemberLost: 30,
  /** History requests still open (sent in the last week, no answer yet). */
  open: 6,
  /**
   * Won this morning (the live brief's "6 quotes won, AED 18,400 of business", 09 §1.5): requested and
   * quoted yesterday; the first is Al Noor Trading's LCL to Mombasa, booked today (the Quotes pipeline).
   */
  wonToday: [248_000, 392_000, 276_000, 415_000, 189_000, 320_000],
  medianFirstReplySeconds: 840,
} as const;

const OCT_1 = -26;
const SEP_1 = -56;
const DAY = 1440;
const weekday = (day: number) => (((2 + day) % 7) + 7) % 7; // 0 = Sunday at the canonical anchor
const workday = (day: number) => weekday(day) !== 0 && weekday(day) !== 6;
const month = (o: AnchorOffset) => {
  const d = wallClock(o).day;
  return d >= OCT_1 ? 'oct' : d >= SEP_1 ? 'sep' : 'before';
};
/**
 * `n` working days after an offset, same time of day, and before today. Customers answer on working
 * days: a calendar lag put Friday's wins on the weekend and left Monday (the seeded brief's day) with none,
 * and today's wins are only the six of `wonToday`.
 */
const afterWorkdays = (o: AnchorOffset, n: number): AnchorOffset => {
  const from = wallClock(o).day;
  let day = from;
  for (let i = 0; i < n; i++)
    do day++;
    while (!workday(day));
  return { minutes: minutesOf(o) + (Math.min(day, -1) - from) * DAY };
};
const inWeek43 = (o: AnchorOffset) => {
  const d = wallClock(o).day;
  return d >= -8 && d <= -2;
};

const LANES: Array<Pick<SeedQuote, 'mode' | 'direction' | 'origin' | 'destination'>> = [
  { mode: 'air', direction: 'import', origin: ['CNSZX', 'Shenzhen'], destination: ['AEDXB', 'Dubai'] },
  {
    mode: 'sea_fcl',
    direction: 'import',
    origin: ['CNSHA', 'Shanghai'],
    destination: ['AEJEA', 'Jebel Ali'],
  },
  { mode: 'sea_lcl', direction: 'export', origin: ['AEJEA', 'Jebel Ali'], destination: ['KEMBA', 'Mombasa'] },
  { mode: 'road', direction: 'export', origin: ['AEJEA', 'Jebel Ali'], destination: ['SARUH', 'Riyadh'] },
  { mode: 'air', direction: 'export', origin: ['AEDXB', 'Dubai'], destination: ['KZALA', 'Almaty'] },
  {
    mode: 'sea_fcl',
    direction: 'export',
    origin: ['AEJEA', 'Jebel Ali'],
    destination: ['INNSA', 'Nhava Sheva'],
  },
  { mode: 'air', direction: 'import', origin: ['DEFRA', 'Frankfurt'], destination: ['AEDXB', 'Dubai'] },
  { mode: 'road', direction: 'export', origin: ['AEJEA', 'Jebel Ali'], destination: ['OMMCT', 'Muscat'] },
  { mode: 'sea_fcl', direction: 'import', origin: ['TRMER', 'Mersin'], destination: ['AEJEA', 'Jebel Ali'] },
  { mode: 'air', direction: 'export', origin: ['AEDXB', 'Dubai'], destination: ['GBLHR', 'London'] },
];

type Outcome = 'won' | 'lost' | 'expired' | 'open';
type Speed = 'fast' | 'medium' | 'slow';

/** The 34 October handovers: 8 hazardous, 6 oversize, the rest without a rate (the pipeline's wording). */
const HANDOVER_REASONS = [
  { upTo: 8, reason: 'Hazardous cargo' },
  { upTo: 14, reason: 'Oversize piece (320 × 240 × 210 cm)' },
  { upTo: Infinity, reason: 'No rate for this lane: priced by a person' },
];

interface Plan {
  outcome: Outcome;
  /** The request's day offset. */
  day: number;
  speed: Speed;
  handed: boolean;
  /** Why a person priced it (the Pricing Officer page's "hazardous, oversize or no rate"). */
  handedReason?: string;
  wonAfterFollowup?: boolean;
  lostReason?: string;
  /** Index into QUOTE_HISTORY.wonToday. */
  wonToday?: number;
}

/** Working days in [from, to], cycled to place `n` requests evenly. */
function spread(n: number, from: number, to: number): number[] {
  const days: number[] = [];
  for (let d = from; d <= to; d++) if (workday(d)) days.push(d);
  return Array.from({ length: n }, (_, i) => days[Math.floor((i * days.length) / Math.max(1, n))]!);
}

const GULF_STEEL_LANE: Pick<SeedQuote, 'mode' | 'direction' | 'origin' | 'destination'> = {
  mode: 'sea_fcl',
  direction: 'export',
  origin: ['AEJEA', 'Jebel Ali'],
  destination: ['SADMM', 'Dammam'],
};

export function quoteHistory(rng: Rng, existing: SeedQuote[]): SeedQuote[] {
  const fromRequest = existing.filter((q) => q.request);
  const count = (pred: (q: SeedQuote) => boolean) => fromRequest.filter(pred).length;
  const decidedIn = (m: 'oct' | 'sep', status: string) =>
    count((q) => q.status === status && q.outcomeAt !== undefined && month(q.outcomeAt) === m);
  const H = QUOTE_HISTORY;
  const octWon = H.octoberWon - decidedIn('oct', 'won');
  const octLost = Object.values(H.octoberLost).reduce((s, n) => s + n, 0) - decidedIn('oct', 'lost');
  const sepWon = H.septemberWon - decidedIn('sep', 'won');
  const sepLost = H.septemberLost - decidedIn('sep', 'lost');
  const octRequests = H.octoberRequests - count((q) => month(q.requestReceived) === 'oct');
  const sepRequests = H.septemberRequests - count((q) => month(q.requestReceived) === 'sep');
  // October requests: won + lost + expired (requested 1–19 Oct) + open; the rest of the October expiries
  // were requested 24–30 September. September requests cover September's decisions and those expiries.
  const octExpiredFromOct = octRequests - octWon - octLost - H.open;
  const octDecidedTotal = Math.round(H.octoberWon / 0.27);
  const octExpired =
    octDecidedTotal - H.octoberWon - (octLost + decidedIn('oct', 'lost')) - decidedIn('oct', 'expired');
  const octExpiredFromSep = octExpired - octExpiredFromOct;
  const sepExpired = sepRequests - sepWon - sepLost - octExpiredFromSep;
  if (octExpiredFromOct < 0 || octExpiredFromSep < 0 || sepExpired < 0)
    throw new Error('Quote history targets do not fit');

  const plans: Plan[] = [];
  const add = (n: number, outcome: Outcome, days: number[], extra: Partial<Plan> = {}) => {
    for (let i = 0; i < n; i++)
      plans.push({ outcome, day: days[i]!, speed: 'fast', handed: false, ...extra });
  };
  // October decisions: won and lost requested 1–24 Oct (decided within days), expiries from 1–19 Oct and
  // 24–30 Sep; a few still open from the last days.
  add(octWon, 'won', spread(octWon, OCT_1, -3));
  plans
    .filter((p) => p.outcome === 'won' && month(when(p.day, '12:00')) === 'oct')
    .slice(0, H.octoberWonAfterFollowup)
    .forEach((p) => {
      p.wonAfterFollowup = true;
      p.day = Math.min(p.day, -8);
    });
  plans
    // Taken from before week 43, whose request count gives its 97% same-day answer rate.
    .filter((p) => p.outcome === 'won' && !p.wonAfterFollowup && p.day < -8)
    .slice(-H.wonToday.length)
    .forEach((p, i) => {
      p.day = -1;
      p.wonToday = i;
    });
  const reasons = Object.entries(H.octoberLost).flatMap(([reason, n]) =>
    Array.from({ length: n }, () => reason),
  );
  add(octLost, 'lost', spread(octLost, OCT_1, -3));
  plans.filter((p) => p.outcome === 'lost').forEach((p, i) => (p.lostReason = reasons[i % reasons.length]));
  add(octExpiredFromOct, 'expired', spread(octExpiredFromOct, OCT_1, -8));
  add(octExpiredFromSep, 'expired', spread(octExpiredFromSep, OCT_1 - 7, OCT_1 - 1));
  add(H.open, 'open', spread(H.open, -4, -1));
  // September decisions (requested 1–23 Sep).
  add(sepWon, 'won', spread(sepWon, SEP_1, OCT_1 - 9));
  add(sepLost, 'lost', spread(sepLost, SEP_1, OCT_1 - 9));
  plans
    .filter((p) => p.outcome === 'lost' && !p.lostReason)
    .forEach((p, i) => (p.lostReason = i % 3 === 0 ? 'transit_time' : 'price'));
  add(sepExpired, 'expired', spread(sepExpired, SEP_1, OCT_1 - 8));

  // Reply speed among the quotes decided in October: 34% / 22% / 11% win rates by speed (09 §1.5).
  const octDecided = plans.filter(
    (p) => p.outcome !== 'open' && month(when(p.day + (p.outcome === 'expired' ? 7 : 2), '12:00')) === 'oct',
  );
  const bucket = (won: number, total: number, speed: Speed) => {
    const wins = octDecided
      .filter((p) => p.outcome === 'won' && p.speed === 'fast' && !p.handed)
      .slice(0, won);
    const others = octDecided
      .filter((p) => p.outcome !== 'won' && p.speed === 'fast' && !p.handed)
      .slice(0, total - won);
    for (const p of [...wins, ...others]) p.speed = speed;
  };
  // Targets over all of October's decisions (244 fast with 83 won, 50 medium with 11, 91 slow with 10),
  // less the story's own decisions in each band.
  const storyDecided = fromRequest.filter(
    (q) =>
      ['won', 'lost', 'expired'].includes(q.status) &&
      q.outcomeAt !== undefined &&
      month(q.outcomeAt) === 'oct',
  );
  const band = (lo: number, hi: number) =>
    storyDecided.filter((q) => (q.firstReplySeconds ?? 0) >= lo && (q.firstReplySeconds ?? 0) < hi);
  const storyWon = (qs: SeedQuote[]) => qs.filter((q) => q.status === 'won').length;
  const slowStory = band(7200, Infinity);
  const mediumStory = band(1800, 7200);
  bucket(10 - storyWon(slowStory), 91 - slowStory.length, 'slow');
  bucket(11 - storyWon(mediumStory), 50 - mediumStory.length, 'medium');
  // The slow replies: the 34 October requests handed to a person, then the slowest drafts.
  plans
    .filter((p) => p.speed === 'slow' && month(when(p.day, '12:00')) === 'oct')
    .slice(0, H.octoberHanded)
    .forEach((p, i) => {
      p.handed = true;
      p.handedReason = HANDOVER_REASONS.find((r) => i < r.upTo)!.reason;
    });
  // September is slower overall (its requests decided in October keep October's bands).
  const decidedInOct = new Set(octDecided);
  plans
    .filter((p) => month(when(p.day, '12:00')) === 'sep' && !decidedInOct.has(p))
    .forEach((p, i) => (p.speed = i % 4 === 0 ? 'medium' : i % 9 === 0 ? 'slow' : p.speed));

  // First replies: fast ones balanced around 14 minutes within week 43 and within the rest of October, so
  // both medians are exactly 840 s (09 §1.5); the story's October quotes join the balance.
  const seconds = new Map<Plan, number>();
  const balance = (group: Plan[], existingSeconds: number[]) => {
    const below = existingSeconds.filter((s) => s < 840).length;
    const above = existingSeconds.filter((s) => s > 840).length;
    const slow = group.filter((p) => p.speed !== 'fast');
    const fast = group.filter((p) => p.speed === 'fast');
    // Slow and medium replies are above 14 minutes; fast ones fill the rest to balance.
    let need = above + slow.length - below; // how many more fast values below than above
    const pinned = Math.min(fast.length, 2 + ((fast.length - need) % 2 === 1 ? 1 : 0));
    fast.forEach((p, i) => {
      if (i < pinned) seconds.set(p, 840);
      else if (need > 0) {
        seconds.set(p, 240 + ((i * 37) % 590));
        need--;
      } else if (need < 0) {
        seconds.set(p, 860 + ((i * 53) % 900));
        need++;
      } else seconds.set(p, i % 2 === 0 ? 240 + ((i * 37) % 590) : 860 + ((i * 53) % 900));
    });
    for (const p of slow) {
      seconds.set(
        p,
        p.speed === 'medium'
          ? 1_900 + rng.int(0, 5_200)
          : p.handed
            ? 7_400 + rng.int(0, 18_000)
            : 7_300 + rng.int(0, 6_000),
      );
    }
  };
  const isOct = (p: Plan) => month(when(p.day, '12:00')) === 'oct';
  const week = plans.filter((p) => isOct(p) && inWeek43(when(p.day, '12:00')));
  const restOct = plans.filter((p) => isOct(p) && !inWeek43(when(p.day, '12:00')));
  const storyOct = fromRequest.filter(
    (q) => q.sent && month(q.sent) === 'oct' && q.firstReplySeconds !== undefined,
  );
  balance(
    week,
    storyOct.filter((q) => inWeek43(q.sent!)).map((q) => q.firstReplySeconds!),
  );
  // 97% answered the same day in week 43: a few slow ones go out the next morning (~20 h).
  const storyWeek = fromRequest.filter((q) => inWeek43(q.requestReceived));
  const storyNextDay = storyWeek.filter(
    (q) => q.sent && wallClock(q.sent).day !== wallClock(q.requestReceived).day,
  ).length;
  const total = week.length + storyWeek.length;
  let nextDay = 0;
  while (Math.round(((total - nextDay - 1) / total) * 100) >= 97 && nextDay < total) nextDay++;
  week
    .filter((p) => p.speed === 'slow')
    .slice(0, Math.max(0, nextDay - storyNextDay))
    .forEach((p) => seconds.set(p, 72_000));
  balance(
    restOct,
    storyOct.filter((q) => !inWeek43(q.sent!)).map((q) => q.firstReplySeconds!),
  );
  plans
    .filter((p) => !isOct(p))
    .forEach((p) =>
      seconds.set(
        p,
        p.speed === 'fast'
          ? 300 + rng.int(0, 1_400)
          : p.speed === 'medium'
            ? 2_000 + rng.int(0, 5_000)
            : 8_000 + rng.int(0, 20_000),
      ),
    );

  // Numbers before today's (Q-1171 on), skipping the story's.
  const taken = new Set(existing.map((q) => q.number));
  const pool: string[] = [];
  for (let n = 360; pool.length < plans.length; n++) if (!taken.has(`Q-${n}`)) pool.push(`Q-${n}`);
  plans.sort((a, b) => a.day - b.day);
  // Al Majid's own history is the story's (its customer context: 31 quotes this year, 12 won).
  const customers = BACKGROUND_CUSTOMER_KEYS.filter((k) => k !== 'al_majid');
  // Al Noor's (the first) was booked last, so it leads the Won column.
  const TODAY_TIMES = ['09:35', '08:05', '08:20', '08:40', '09:00', '09:15'];
  // Two of the open quotes are the Quotes pipeline's story cards (09 §1.5): Desert Rose's air quote to
  // Almaty sent yesterday, and Gulf Steel's breakbulk quote whose buyer asked for a second option.
  const open = plans.filter((p) => p.outcome === 'open');
  const desertRose = open[open.length - 1];
  const gulfSteel = open.find((p) => p.day <= -3);
  return plans.map((p, i) => {
    const alNoor = p.wonToday === 0;
    const lane =
      p === desertRose
        ? LANES[4]!
        : p === gulfSteel
          ? GULF_STEEL_LANE
          : alNoor
            ? LANES[2]!
            : LANES[i % LANES.length]!;
    const drawn = customers[rng.int(0, customers.length - 1)]!;
    const customer =
      p === desertRose ? 'desert_rose' : p === gulfSteel ? 'gulf_steel' : alNoor ? 'al_noor' : drawn;
    const org = ALL_DEMO_ORGANIZATIONS.find((o) => o.key === customer)!;
    // Requests between 07:30 and 13:30 on working days, so replies land the same day (97% in week 43).
    const received: AnchorOffset = when(
      p.day,
      `${String(7 + rng.int(0, 5)).padStart(2, '0')}:${String(30 + rng.int(0, 29)).padStart(2, '0')}`,
    );
    const reply = seconds.get(p)!;
    const sent: AnchorOffset = { minutes: minutesOf(received) + Math.round(reply / 60) };
    const lag =
      p.outcome === 'expired'
        ? 7 * DAY
        : p.wonAfterFollowup
          ? (3 + rng.int(0, 3)) * DAY
          : (1 + rng.int(0, 1)) * DAY;
    const outcomeAt: AnchorOffset | undefined =
      p.wonToday !== undefined
        ? when(0, TODAY_TIMES[p.wonToday]!)
        : p.outcome === 'open'
          ? undefined
          : p.outcome === 'expired'
            ? { minutes: minutesOf(sent) + lag }
            : afterWorkdays(sent, lag / DAY);
    const followed =
      p.wonToday !== undefined ? false : p.outcome === 'open' ? minutesOf(sent) < -2 * DAY : lag > 2 * DAY;
    // Sell totals are whole dirhams (D1).
    const drawnTotal = Math.round((rng.int(12, 180) * 100 + rng.int(0, 99)) / 10) * 100;
    const total =
      p.wonToday !== undefined ? H.wonToday[p.wonToday]! : p === desertRose ? 314_000 : drawnTotal;
    const drawnOption = p.outcome === 'won' ? rng.int(0, 1) : 0;
    return {
      number: pool[i]!,
      customer,
      contactName: org.contacts?.[0]?.name ?? org.name,
      ...lane,
      status: p.outcome === 'open' ? 'sent' : p.outcome,
      requestReceived: received,
      sent,
      firstReplySeconds: reply,
      request: {
        subject: `Rate request: ${lane.origin[1]} to ${lane.destination[1]}`,
        fromName: org.contacts?.[0]?.name ?? org.name,
        fromAddress: org.contacts?.[0]?.email ?? org.emails?.[0] ?? `info@${customer}.example`,
        mailbox: 'quotes' as const,
        received,
        classification: 'quote_request' as const,
        organization: customer,
      },
      options: [
        { id: 'A', label: 'Option A', transitDays: 3, totalMinor: total, currency: 'AED' },
        {
          id: 'B',
          label: 'Option B',
          transitDays: 6,
          totalMinor: Math.round((total * 0.9) / 100) * 100,
          currency: 'AED',
        },
      ],
      cargo: p === gulfSteel ? { packageType: 'breakbulk', commodity: 'Steel beams' } : {},
      ...(p === gulfSteel
        ? {
            replies: [
              {
                subject: `RE: Rate request: ${lane.origin[1]} to ${lane.destination[1]}`,
                fromName: org.contacts?.[0]?.name ?? org.name,
                fromAddress: org.contacts?.[0]?.email ?? org.emails?.[0] ?? `info@${customer}.example`,
                mailbox: 'quotes' as const,
                received: when(0, '08:12'),
                classification: 'customer_query' as const,
                summary: 'Customer asked for 2nd option',
                bodyText:
                  'Thanks for the quote. Can you also give us a second option with a later sailing? We are flexible by a week if the price is better.',
                organization: customer,
              },
            ],
          }
        : {}),
      validUntil: { minutes: minutesOf(sent) + 7 * DAY },
      ...(outcomeAt ? { outcomeAt } : {}),
      ...(p.outcome === 'won' ? { selectedOptionIndex: p.wonToday !== undefined ? 0 : drawnOption } : {}),
      ...(p.lostReason && p.outcome === 'lost' ? { outcomeReason: p.lostReason } : {}),
      ...(p.handed && p.handedReason ? { handedToPerson: p.handedReason } : {}),
      ...(followed
        ? {
            followupCount: 1 + (p.outcome === 'expired' ? 1 : 0),
            lastFollowupAt: { minutes: minutesOf(sent) + 2 * DAY },
          }
        : {}),
    } satisfies SeedQuote;
  });
}

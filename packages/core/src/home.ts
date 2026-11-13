import type { Mode, Role, ShipmentStage } from './enums';
import { nearDay } from './geo/route-badge';
import type { CatchKind, TaskKind } from './live';
import { shortOrganizationName } from './names';
import { needsAttention, type KeyDate, type ShipmentState } from './shipments';
import { addDays, localDateString } from './time';
import { freeTimeEnds, type FreeTimeChip } from './tracking/free-time';

// Home's words and numbers (FEATURES-WOW §7), all from data: the three doors (decisions waiting, shipments
// that need attention by the Shipments tab's own rule, money protected as the sum of linked catches), what
// is coming up, and the crew's last tasks. Nothing here estimates anything.

/** The three doors, in the order a role sees them: the owner looks at money first (§7, per role). */
export type HomeDoor = 'decide' | 'watch' | 'protected';

const DOOR_ORDER: Record<Role, HomeDoor[]> = {
  owner: ['protected', 'decide', 'watch'],
  manager: ['decide', 'watch', 'protected'],
  staff: ['decide', 'watch', 'protected'],
  operator: ['decide', 'watch', 'protected'],
};

export function doorOrder(role: Role): HomeDoor[] {
  return DOOR_ORDER[role];
}

/** "1 h", "25 min", "2 days": how long the oldest decision has waited. */
export function waitedText(minutes: number): string {
  if (minutes < 60) return `${Math.max(1, minutes)} min`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)} h`;
  return `${Math.floor(minutes / (24 * 60))} days`;
}

export interface DoorWords {
  /** The quiet state: nothing to do behind this door. */
  quiet: boolean;
  /** Small words before the number ("All"). */
  before: string | null;
  value: string;
  /** Small words after the number ("waiting", "of 142"). */
  unit: string | null;
  /** The line under the number, desktop and phone. */
  label: string;
  phoneLabel: string;
  /** The muted end of that line ("oldest 1 h", "138 on track"). */
  sub: string | null;
}

/** Decide: "7 waiting · decisions for you · oldest 1 h", or "All caught up". */
export function decideDoor(pending: Array<{ createdAt: Date }>, now: Date): DoorWords {
  if (pending.length === 0)
    return {
      quiet: true,
      before: null,
      value: 'All caught up',
      unit: null,
      label: 'nothing waits for your decision',
      phoneLabel: 'nothing waits for your decision',
      sub: null,
    };
  const oldest = Math.min(...pending.map((p) => p.createdAt.getTime()));
  const minutes = Math.max(0, Math.floor((now.getTime() - oldest) / 60_000));
  const label = pending.length === 1 ? 'decision for you' : 'decisions for you';
  return {
    quiet: false,
    before: null,
    value: pending.length.toLocaleString('en-US'),
    unit: 'waiting',
    label,
    phoneLabel: label,
    sub: `oldest ${waitedText(minutes)}`,
  };
}

/** Shipments on track: the active ones that do not need attention (the Shipments tab's own rule). */
export function onTrack(states: Array<Pick<ShipmentState, 'urgency'>>): {
  active: number;
  onTrack: number;
  attention: number;
} {
  const attention = states.filter(needsAttention).length;
  return { active: states.length, onTrack: states.length - attention, attention };
}

/** Watch: "4 of 142 · shipments need attention · 138 on track", or "All 142 on track". */
export function watchDoor(track: { active: number; onTrack: number; attention: number }): DoorWords {
  const n = (v: number) => v.toLocaleString('en-US');
  if (track.active === 0)
    return {
      quiet: true,
      before: null,
      value: '0',
      unit: 'shipments',
      label: 'no active shipments',
      phoneLabel: 'no active shipments',
      sub: null,
    };
  if (track.attention === 0)
    return {
      quiet: true,
      before: 'All',
      value: n(track.active),
      unit: 'on track',
      label: 'nothing needs attention',
      phoneLabel: 'nothing needs attention',
      sub: null,
    };
  const one = track.attention === 1;
  return {
    quiet: false,
    before: null,
    value: n(track.attention),
    unit: `of ${n(track.active)}`,
    label: one ? 'shipment needs attention' : 'shipments need attention',
    phoneLabel: one ? 'needs attention' : 'need attention',
    sub: `${n(track.onTrack)} on track`,
  };
}

type AttentionState = Pick<ShipmentState, 'urgency' | 'tone'>;

/** A shipment's status colour: urgent red, to check amber, waiting on you blue. */
export function attentionTone(state: AttentionState): 'crit' | 'warn' | 'info' {
  if (state.urgency === 3) return 'info';
  return state.tone === 'crit' ? 'crit' : 'warn';
}

export interface Catch {
  kind: CatchKind;
  /** In the tenant's base currency, minor units, as code computed it. */
  amountMinor: number;
  at: Date;
  /** Where the catch is: the invoice or the shipment. */
  href: string;
  /** What was caught ("invoice:<id>", "approval:<id>"): the live stream never counts it twice. */
  source: string;
  /** "Accounts Payable Officer flagged INV-20931 · Gulf Line Haulage" (code's words). */
  caption: string;
  /** For the Results list: what was caught, from whom, and where it stands now. */
  title?: string;
  party?: string | null;
  ref?: string | null;
  status?: string;
}

export interface MoneyProtected {
  today: number;
  month: number;
  /** One total per local day of this month, the 1st first, ending today (the sparkline). */
  daily: Array<{ date: string; amountMinor: number }>;
  /** Today's catches, newest first: what today's figure is the sum of, each with its link. */
  items: Catch[];
}

/** Money protected: today's and this month's totals and the month by day, each the plain sum of its catches. */
export function moneyProtected(catches: Catch[], now: Date, timeZone: string): MoneyProtected {
  const today = localDateString(now, timeZone);
  const month = today.slice(0, 7);
  const perDay = new Map<string, number>();
  let todayTotal = 0;
  let monthTotal = 0;
  const items: Catch[] = [];
  for (const c of catches) {
    // A catch after the business clock's now (a demo clock behind real time) happened today.
    const local = localDateString(c.at, timeZone);
    const date = local > today ? today : local;
    if (date.slice(0, 7) !== month) continue;
    perDay.set(date, (perDay.get(date) ?? 0) + c.amountMinor);
    monthTotal += c.amountMinor;
    if (date === today) {
      todayTotal += c.amountMinor;
      items.push(c);
    }
  }
  const days = Number(today.slice(8, 10));
  return {
    today: todayTotal,
    month: monthTotal,
    daily: Array.from({ length: days }, (_, i) => {
      const date = addDays(`${month}-01`, i);
      return { date, amountMinor: perDay.get(date) ?? 0 };
    }),
    items: items.sort((a, b) => b.at.getTime() - a.at.getTime()),
  };
}

export interface SparkBox {
  /** The SVG's height: the area under the line fills down to it. */
  height: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** The design's 250 × 92 sparkline box, with room above the last point for its ring. */
export const SPARK_BOX: SparkBox = { height: 92, left: 4, right: 244, top: 14, bottom: 82 };

/** The phone's 108 × 56 box (PhoneHome). */
export const PHONE_SPARK_BOX: SparkBox = { height: 56, left: 2, right: 104, top: 8, bottom: 50 };

/**
 * The month so far as a rising line: the running total day by day, scaled so the last point (the month's
 * figure) sits at the top. A month with nothing caught is a flat line along the bottom.
 */
export function monthSpark(
  daily: Array<{ amountMinor: number }>,
  box: SparkBox = SPARK_BOX,
): { line: string; area: string; end: { x: number; y: number } } {
  let sum = 0;
  const totals = daily.map((d) => (sum += d.amountMinor));
  if (totals.length === 0) totals.push(0);
  if (totals.length === 1) totals.unshift(0);
  const max = totals.at(-1)! || 1;
  const step = (box.right - box.left) / (totals.length - 1);
  const r = (v: number) => Math.round(v * 10) / 10;
  const points = totals.map((t, i) => ({
    x: r(box.left + i * step),
    y: r(box.bottom - (t / max) * (box.bottom - box.top)),
  }));
  const line = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x} ${p.y}`).join(' ');
  const end = points.at(-1)!;
  return { line, area: `${line} L${end.x} ${box.height} L${points[0]!.x} ${box.height} Z`, end };
}

/** A shipment as Coming up reads it (the Shipments rows, with the quote for one still being quoted). */
export interface ComingRow {
  id: string;
  ref: string;
  mode: Mode;
  stage: ShipmentStage;
  keyDate: Pick<KeyDate, 'kind' | 'at'>;
  state: AttentionState;
  destinationName: string | null;
  customerName: string | null;
  freeTime: FreeTimeChip | null;
  quote: { number: string; href: string } | null;
}

export interface ComingItem {
  key: string;
  tone: 'crit' | 'warn' | 'info';
  /** Set in bold: the ref, container or quote number. */
  subject: string;
  text: string;
  when: string;
  /** The "when" is a deadline (free time), set in the warning colour. */
  deadline: boolean;
  href: string;
}

const DAY_MS = 86_400_000;

/**
 * Coming up (§7): the next arrivals and sailings, quote cargo-ready dates and free-time warnings of the
 * next week. Order: what is urgent (red), then free time ending (orange), then movements of shipments
 * that need attention, then cargo-ready dates of open quotes, then every other movement; soonest first
 * within each.
 */
export function comingUp(
  rows: ComingRow[],
  now: Date,
  timeZone: string,
  { limit = 4, horizonDays = 7 }: { limit?: number; horizonDays?: number } = {},
): ComingItem[] {
  const horizon = now.getTime() + horizonDays * DAY_MS;
  const today = localDateString(now, timeZone);
  const ranked: Array<ComingItem & { rank: number; at: number }> = [];
  for (const r of rows) {
    const href = `/app/shipments/${r.ref}`;
    const ft = r.freeTime;
    if (ft && ft.tone !== 'muted') {
      const days = ft.daysLeft ?? null;
      ranked.push({
        key: `ft-${r.id}`,
        tone: ft.tone,
        subject: ft.container ?? r.ref,
        text: days !== null && days < 0 ? 'free time ended' : 'free time ends',
        when: days !== null ? freeTimeEnds(days) : ft.label,
        deadline: true,
        href,
        rank: ft.tone === 'crit' ? 0 : 1,
        at: now.getTime() + (days ?? 0) * DAY_MS,
      });
    }
    const at = r.keyDate.at?.getTime();
    if (at === undefined || at >= horizon) continue;
    // A cargo-ready date is a day, still coming up all that day; arrivals and sailings are moments.
    if (r.keyDate.kind === 'ready' ? localDateString(r.keyDate.at!, timeZone) < today : at < now.getTime())
      continue;
    const when = nearDay(r.keyDate.at!, now, timeZone);
    if (r.keyDate.kind === 'ready') {
      const customer = r.customerName ? `${shortOrganizationName(r.customerName)} ` : '';
      ranked.push({
        key: `rd-${r.id}`,
        tone: 'info',
        subject: r.quote?.number ?? r.ref,
        text: `${customer}cargo ready`,
        when,
        deadline: false,
        href: r.quote?.href ?? href,
        rank: 3,
        at,
      });
      continue;
    }
    // Only ETAs and ETDs are left with a date here (a road position has none).
    const attention = needsAttention(r.state);
    const crit = attention && attentionTone(r.state) === 'crit';
    const place = r.destinationName ?? '';
    const verb =
      r.keyDate.kind === 'eta'
        ? 'arrives'
        : r.mode === 'sea_fcl' || r.mode === 'sea_lcl'
          ? 'sails to'
          : 'leaves for';
    ranked.push({
      key: `kd-${r.id}`,
      tone: crit ? 'crit' : 'info',
      subject: r.ref,
      text: `${verb} ${place}`.trim(),
      when,
      deadline: false,
      href,
      rank: crit ? 0 : attention ? 2 : 4,
      at,
    });
  }
  return ranked
    .sort((a, b) => a.rank - b.rank || a.at - b.at || a.subject.localeCompare(b.subject))
    .slice(0, limit)
    .map(({ rank: _rank, at: _at, ...item }) => item);
}

/** "Your crew is quiet right now" once the last task finished more than an hour ago (or none did). */
export function crewQuiet(lastFinishedAt: Date | null, now: Date): boolean {
  return lastFinishedAt === null || now.getTime() - lastFinishedAt.getTime() > 60 * 60_000;
}

const FINISHED_VERB: Record<TaskKind, string> = {
  'message.process': 'read',
  'document.check': 'checked',
  'invoice.check': 'checked',
  'quote.draft': 'drafted',
  'requirements.scan': 'checked',
  'rates.request': 'requested rates for',
  'followup.draft': 'drafted a follow-up for',
  'whatsapp.answer': 'answered',
  'reminder.draft': 'drafted a reminder for',
  'brief.send': 'sent',
  'report.compose': 'wrote',
  'margin.scan': 'checked the margins of',
  'tender.price': 'priced',
  'knowledge.answer': 'answered',
  'milestone.record': 'recorded',
  'free_time.check': 'checked free time on',
  'delay.warn': 'drafted a delay warning for',
  'ratesheet.read': 'read',
};

// Titles that open with a plain noun read lower-case after the verb; refs and names keep their case.
const COMMON_FIRST =
  /^(Supplier|Draft|Quote|Rate|Rates|Follow-up|Reminder|Weekly|Morning|Tender|Message|Email|Document|Documents|Invoice|Arrival|Delay|Free|Question|Report|Brief|Milestone|Margin|Margins)\b/;

/** "drafted Q-1194 · Al Majid Trading · Air DXB → FRA": a finished task in the code's own words. */
export function finishedLine(task: { kind: string; title: string; status: string }): string {
  const title = COMMON_FIRST.test(task.title)
    ? task.title.charAt(0).toLowerCase() + task.title.slice(1)
    : task.title;
  if (task.status === 'failed') return `stopped on ${title}`;
  const verb = FINISHED_VERB[task.kind as TaskKind] ?? 'finished';
  return `${verb} ${title}`;
}

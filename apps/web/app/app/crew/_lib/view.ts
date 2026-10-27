import {
  CREW,
  CREW_ROLE_KEYS,
  SCHEDULED_ROLES,
  isRoleInPackage,
  type CrewRoleKey,
  type Package,
} from '@marsa/core/crew';
import type { CrewMode } from '@marsa/core/enums';
import { formatMoney } from '@marsa/core/format';
import { clockTime, countWord, formatDuration, weekdaysLabel } from '@marsa/core/metrics';

// The Crew page's words (02 §2.10): groups, status chips and each role's two figures. Pure, so the
// figures' wording is tested without a database.

export type CrewStatus = 'working' | 'scheduled' | 'paused' | 'attention' | 'not_hired';

export const STATUS_CHIP: Record<CrewStatus, { label: string; tone: 'ok' | 'muted' | 'warn' }> = {
  working: { label: 'Working', tone: 'ok' },
  scheduled: { label: 'Scheduled', tone: 'ok' },
  paused: { label: 'Paused', tone: 'muted' },
  attention: { label: 'Needs attention', tone: 'warn' },
  not_hired: { label: 'Not hired', tone: 'muted' },
};

/** Groups follow the packages, as in the mockup: Core is operations, Growth is sales, Full the rest. */
export const GROUPS: ReadonlyArray<{ package: Package; title: string; chip: string }> = [
  { package: 'core', title: 'Operations', chip: 'Core' },
  { package: 'growth', title: 'Sales', chip: 'Growth' },
  { package: 'full', title: 'Finance and extras', chip: 'Full package' },
];

export function rolesOfGroup(pkg: Package): CrewRoleKey[] {
  return CREW_ROLE_KEYS.filter((key) => CREW[key].package === pkg);
}

export const PACKAGE_LABEL: Record<Package, string> = {
  core: 'Core package',
  growth: 'Growth package',
  full: 'Full package',
};

export interface CrewRow {
  roleKey: CrewRoleKey;
  enabled: boolean;
  mode: CrewMode;
}

/**
 * A card's chip: hired members work unless paused; a failed job in the last 30 minutes needs attention.
 * Scheduled crew (the Chief of Staff) read "Scheduled", as Mission Control leaves them out of "working" (B35).
 */
export function crewStatus(
  role: CrewRoleKey,
  input: { package: Package; row: CrewRow | undefined; attention: ReadonlySet<CrewRoleKey> },
): CrewStatus {
  if (!isRoleInPackage(role, input.package) || !input.row?.enabled) return 'not_hired';
  if (input.row.mode === 'off') return 'paused';
  if (input.attention.has(role)) return 'attention';
  return SCHEDULED_ROLES.includes(role) ? 'scheduled' : 'working';
}

/** The phone header beside the hired count: "crew members hired · 8 working today", as Mission Control counts. */
export function hiredLine(hired: number, workingToday: number): string {
  const noun = hired === 1 ? 'crew member hired' : 'crew members hired';
  return workingToday > 0 ? `${noun} · ${workingToday} working today` : noun;
}

/** "Nine crew members assist your teams today." */
export function assistLine(hired: number): string {
  if (hired === 0) return 'No crew member is working yet. Your operator switches them on with you.';
  return hired === 1
    ? 'One crew member assists your teams today. It learns from every correction your staff make.'
    : `${countWord(hired, { capitalize: true })} crew members assist your teams today. Each one learns from every correction your staff make.`;
}

/** "Nawfel · your Marsa operator", or the plain role when no operator is named. */
export function operatorLine(name: string | undefined): { line: string; initials: string } {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { line: 'Your Marsa operator', initials: 'M' };
  const initials = parts
    .slice(0, 2)
    .map((p) => p.charAt(0).toUpperCase())
    .join('');
  return { line: `${parts[0]} · your Marsa operator`, initials };
}

/** The operator's WhatsApp link with a short opening message, when the tenant has a support number. */
export function talkToOperatorHref(number: string | undefined, tenantName: string): string | null {
  if (!number) return null;
  const text = `Hello, this is ${tenantName}. We would like to talk about hiring more crew members.`;
  return `https://wa.me/${number.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
}

export interface CrewFigures {
  currency: string;
  timeZone: string;
  /** "Oct": the month the monthly figures count. */
  monthShort: string;
  linking: { linkedToday: number; accuracyPercent: number | null };
  checked: { documents: number; invoices: number; mismatches: number };
  chasesToday: number;
  documentsRecovered: number;
  apFlaggedMonthMinor: number;
  brief: { enabled: boolean; time: string; sentAt: Date | null; weeklyReportDay: string };
  quotesToday: number;
  pricingUneditedPercent: number | null;
  partners: { openRequests: number; partnersAsked: number; medianReplyMinutes: number | null };
  followupsToday: number;
  wonAfterFollowup: number;
  chats: { chats: number; handedOver: number };
  money: { unbilledMinor: number; shipmentsScanned: number };
  collections: { followedUpMinor: number; collectedMinor: number };
  tenders: { openTenders: number; lanesPriced: number };
  knowledge: { answered: number; didntKnowPercent: number | null };
  unbilledHintMinor: number;
}

export interface CrewStat {
  label: string;
  value: string;
  /** Tabular figures for numbers; plain text for words such as "Sent 07:30". */
  numeric: boolean;
}

const num = (n: number) => n.toLocaleString('en-US');
const plural = (n: number, one: string, many: string) => `${num(n)} ${n === 1 ? one : many}`;
const percent = (p: number | null) => (p === null ? '—' : `${p}%`);

function briefStatus(f: CrewFigures): string {
  if (f.brief.sentAt) return `Sent ${clockTime(f.brief.sentAt, f.timeZone)}`;
  return f.brief.enabled ? `Due ${f.brief.time}` : 'Off';
}

/** A card's two figures (the 02 §2.10 table). */
export function roleStats(role: CrewRoleKey, f: CrewFigures): [CrewStat, CrewStat] {
  const money = (minor: number) => formatMoney(minor, f.currency, { decimals: 'auto' });
  const stat = (label: string, value: string, numeric = true): CrewStat => ({ label, value, numeric });
  switch (role) {
    case 'operations_coordinator':
      return [
        stat('Today', plural(f.linking.linkedToday, 'email linked', 'emails linked')),
        stat('Accuracy, 7 days', percent(f.linking.accuracyPercent)),
      ];
    case 'documentation_officer':
      return [
        stat('Today', plural(f.checked.documents, 'document', 'documents')),
        stat('Mismatches caught', num(f.checked.mismatches)),
      ];
    case 'shipment_controller':
      return [
        stat('Today', plural(f.chasesToday, 'chase drafted', 'chases drafted')),
        stat('Documents recovered, 7 days', num(f.documentsRecovered)),
      ];
    case 'accounts_payable_officer':
      return [
        stat('Today', plural(f.checked.invoices, 'invoice', 'invoices')),
        stat('Flagged this month', money(f.apFlaggedMonthMinor)),
      ];
    case 'chief_of_staff':
      return [
        stat('Morning brief', briefStatus(f), false),
        stat('Weekly report', weekdaysLabel(f.brief.weeklyReportDay), false),
      ];
    case 'pricing_officer':
      return [
        stat('Today', plural(f.quotesToday, 'quote drafted', 'quotes drafted')),
        stat('Approved without edits', percent(f.pricingUneditedPercent)),
      ];
    case 'procurement_officer':
      return [
        stat(
          'Open requests',
          f.partners.openRequests === 0
            ? 'None'
            : `${num(f.partners.openRequests)} to ${plural(f.partners.partnersAsked, 'partner', 'partners')}`,
        ),
        stat(
          'Median partner reply',
          f.partners.medianReplyMinutes === null ? '—' : formatDuration(f.partners.medianReplyMinutes * 60),
        ),
      ];
    case 'sales_coordinator':
      return [
        stat('Follow-ups today', num(f.followupsToday)),
        stat(`Won after follow-up, ${f.monthShort}`, plural(f.wonAfterFollowup, 'quote', 'quotes')),
      ];
    case 'customer_service_officer':
      return [stat('Chats today', num(f.chats.chats)), stat('Handed to staff', num(f.chats.handedOver))];
    case 'cost_controller':
      return [
        stat('Unbilled found this month', money(f.money.unbilledMinor)),
        stat('Shipments scanned', num(f.money.shipmentsScanned)),
      ];
    case 'credit_controller':
      return [
        stat('Overdue followed up', money(f.collections.followedUpMinor)),
        stat('Collected after reminder', money(f.collections.collectedMinor)),
      ];
    case 'tender_analyst':
      return [
        stat('Open tenders', num(f.tenders.openTenders)),
        stat(`Lanes priced, ${f.monthShort}`, num(f.tenders.lanesPriced)),
      ];
    case 'knowledge_officer':
      return [
        stat('Questions answered, 7 days', num(f.knowledge.answered)),
        stat('"Didn\'t know" rate', percent(f.knowledge.didntKnowPercent)),
      ];
  }
}

/** The phone list's one line per crew member ("312 emails linked today · 99.1% accuracy"). */
export function roleLine(role: CrewRoleKey, f: CrewFigures): string {
  const money = (minor: number) => formatMoney(minor, f.currency, { decimals: 'auto' });
  switch (role) {
    case 'operations_coordinator':
      return `${plural(f.linking.linkedToday, 'email', 'emails')} linked today · ${percent(f.linking.accuracyPercent)} accuracy`;
    case 'documentation_officer':
      return `${plural(f.checked.documents, 'document', 'documents')} today · ${plural(f.checked.mismatches, 'mismatch', 'mismatches')} caught`;
    case 'shipment_controller':
      return `${plural(f.chasesToday, 'chase', 'chases')} drafted today · ${plural(f.documentsRecovered, 'document', 'documents')} recovered in 7 days`;
    case 'accounts_payable_officer':
      return `${plural(f.checked.invoices, 'invoice', 'invoices')} today · ${money(f.apFlaggedMonthMinor)} flagged this month`;
    case 'chief_of_staff':
      return `Morning brief ${briefStatus(f).toLowerCase()} · weekly report on ${weekdaysLabel(f.brief.weeklyReportDay)}`;
    case 'pricing_officer':
      return `${plural(f.quotesToday, 'quote', 'quotes')} drafted today · ${percent(f.pricingUneditedPercent)} approved without edits`;
    case 'procurement_officer':
      return `${plural(f.partners.openRequests, 'request', 'requests')} to ${plural(f.partners.partnersAsked, 'partner', 'partners')} · median reply ${
        f.partners.medianReplyMinutes === null ? '—' : formatDuration(f.partners.medianReplyMinutes * 60)
      }`;
    case 'sales_coordinator':
      return `${plural(f.followupsToday, 'follow-up', 'follow-ups')} today · ${plural(f.wonAfterFollowup, 'quote', 'quotes')} won after follow-up in ${f.monthShort}`;
    case 'customer_service_officer':
      return `${plural(f.chats.chats, 'WhatsApp chat', 'WhatsApp chats')} today · ${num(f.chats.handedOver)} handed to staff`;
    case 'cost_controller':
      return `${money(f.money.unbilledMinor)} unbilled found this month · ${plural(f.money.shipmentsScanned, 'shipment', 'shipments')} scanned`;
    case 'credit_controller':
      return `${money(f.collections.followedUpMinor)} followed up · ${money(f.collections.collectedMinor)} collected`;
    case 'tender_analyst':
      return `${plural(f.tenders.openTenders, 'open tender', 'open tenders')} · ${plural(f.tenders.lanesPriced, 'lane', 'lanes')} priced in ${f.monthShort}`;
    case 'knowledge_officer':
      return `${plural(f.knowledge.answered, 'question', 'questions')} answered in 7 days · ${percent(f.knowledge.didntKnowPercent)} didn't know`;
  }
}

/**
 * A not-hired card's teaser from data the hired crew already produce (02 §2.10): only the Cost
 * Controller has one, from the unbilled costs the Accounts Payable Officer noticed this week.
 */
export function teaser(role: CrewRoleKey, f: CrewFigures, short = false): string | null {
  if (role !== 'cost_controller' || f.unbilledHintMinor <= 0) return null;
  const spotted = `Already spotted ${formatMoney(f.unbilledHintMinor, f.currency, { decimals: 'auto' })} this week`;
  return short ? spotted : `${spotted} through your invoices.`;
}

/** "Reminds customers about overdue invoices": a pitch as a sentence (the phone's not-hired rows). */
export function pitchSentence(role: CrewRoleKey): string {
  const pitch = CREW[role].pitch;
  return pitch.charAt(0).toUpperCase() + pitch.slice(1);
}

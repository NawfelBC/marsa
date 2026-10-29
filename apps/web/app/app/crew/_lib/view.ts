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
import { clockTime, formatDuration, weekdaysLabel } from '@marsa/core/metrics';

// The Crew page's words (02 §2.10, design/screens/Crew): groups, statuses and each role's two figures.
// Pure, so the figures' wording is tested without a database.

export type CrewStatus = 'working' | 'scheduled' | 'paused' | 'attention' | 'not_hired';

export const STATUS: Record<CrewStatus, { label: string; tone: 'ok' | 'info' | 'muted' | 'warn' }> = {
  working: { label: 'Working', tone: 'ok' },
  scheduled: { label: 'Scheduled', tone: 'info' },
  paused: { label: 'Paused', tone: 'muted' },
  attention: { label: 'Needs attention', tone: 'warn' },
  not_hired: { label: 'Not hired', tone: 'muted' },
};

/** Groups follow the packages, as in the design: Core is operations, Growth is sales, Full the rest. */
export const GROUPS: ReadonlyArray<{ package: Package; title: string; badge: string }> = [
  { package: 'core', title: 'Operations', badge: 'Core' },
  { package: 'growth', title: 'Sales', badge: 'Growth' },
  { package: 'full', title: 'Finance and more', badge: 'Full package' },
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
 * A crew member's status: hired members work unless paused; a failed job in the last 30 minutes needs
 * attention. Scheduled crew (the Chief of Staff) read "Scheduled", as Home leaves them out of "working" (B35).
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

/** The phone's line above the groups: "9 crew members · 8 working today", as Home counts. */
export function hiredLine(hired: number, workingToday: number): string {
  const noun = `${hired.toLocaleString('en-US')} ${hired === 1 ? 'crew member' : 'crew members'}`;
  return workingToday > 0 ? `${noun} · ${workingToday.toLocaleString('en-US')} working today` : noun;
}

/** "9 crew members assist your teams. Each one learns from every correction your staff make." */
export function assistLine(hired: number): string {
  if (hired === 0) return 'No crew member is working yet. Your operator switches them on with you.';
  return hired === 1
    ? '1 crew member assists your teams. It learns from every correction your staff make.'
    : `${hired.toLocaleString('en-US')} crew members assist your teams. Each one learns from every correction your staff make.`;
}

/** "Supervised by Nawfel · quality review on Thursdays", or the operator's role when none is named. */
export function operatorLine(name: string | undefined, reviewDay: string): string {
  const first = (name ?? '').trim().split(/\s+/)[0];
  const who = first ? `Supervised by ${first}` : 'Supervised by your Marsa operator';
  return `${who} · quality review on ${weekdaysLabel(reviewDay)}`;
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

/** A figure as the table shows it: the value in bold, what it counts below ("312" / "emails linked"). */
export interface CrewFigure {
  value: string;
  label: string;
}

const num = (n: number) => n.toLocaleString('en-US');
const plural = (n: number, one: string, many: string) => `${num(n)} ${n === 1 ? one : many}`;
const percent = (p: number | null) => (p === null ? '—' : `${p}%`);
const fig = (value: string, label: string): CrewFigure => ({ value, label });
const count = (n: number, one: string, many: string) => fig(num(n), n === 1 ? one : many);

function briefFigure(f: CrewFigures): CrewFigure {
  if (f.brief.sentAt) return fig(clockTime(f.brief.sentAt, f.timeZone), 'morning brief sent');
  return f.brief.enabled ? fig(f.brief.time, 'morning brief due') : fig('Off', 'morning brief');
}

const reply = (f: CrewFigures) =>
  f.partners.medianReplyMinutes === null ? '—' : formatDuration(f.partners.medianReplyMinutes * 60);

/** A crew member's two figures (the 02 §2.10 table): what it did today and its track record. */
export function roleFigures(role: CrewRoleKey, f: CrewFigures): { today: CrewFigure; record: CrewFigure } {
  const money = (minor: number) => formatMoney(minor, f.currency, { decimals: 'auto' });
  switch (role) {
    case 'operations_coordinator':
      return {
        today: count(f.linking.linkedToday, 'email linked', 'emails linked'),
        record: fig(percent(f.linking.accuracyPercent), 'accuracy, 7 days'),
      };
    case 'documentation_officer':
      return {
        today: count(f.checked.documents, 'document checked', 'documents checked'),
        record: count(f.checked.mismatches, 'mismatch caught today', 'mismatches caught today'),
      };
    case 'shipment_controller':
      return {
        today: count(f.chasesToday, 'chase drafted', 'chases drafted'),
        record: count(f.documentsRecovered, 'document recovered, 7 days', 'documents recovered, 7 days'),
      };
    case 'accounts_payable_officer':
      return {
        today: count(f.checked.invoices, 'invoice checked', 'invoices checked'),
        record: fig(money(f.apFlaggedMonthMinor), 'flagged this month'),
      };
    case 'chief_of_staff':
      return { today: briefFigure(f), record: fig(weekdaysLabel(f.brief.weeklyReportDay), 'weekly report') };
    case 'pricing_officer':
      return {
        today: count(f.quotesToday, 'quote drafted', 'quotes drafted'),
        record: fig(percent(f.pricingUneditedPercent), 'approved without edits'),
      };
    case 'procurement_officer':
      return {
        today:
          f.partners.openRequests === 0
            ? fig('None', 'open requests')
            : fig(
                num(f.partners.openRequests),
                `${f.partners.openRequests === 1 ? 'open request' : 'open requests'} to ${plural(f.partners.partnersAsked, 'partner', 'partners')}`,
              ),
        record: fig(reply(f), 'median partner reply'),
      };
    case 'sales_coordinator':
      return {
        today: count(f.followupsToday, 'follow-up', 'follow-ups'),
        record: fig(plural(f.wonAfterFollowup, 'quote', 'quotes'), `won after follow-up, ${f.monthShort}`),
      };
    case 'customer_service_officer':
      return {
        today: count(f.chats.chats, 'chat', 'chats'),
        record: fig(num(f.chats.handedOver), 'handed to staff today'),
      };
    case 'cost_controller':
      return {
        today: fig(money(f.money.unbilledMinor), 'unbilled found this month'),
        record: count(f.money.shipmentsScanned, 'shipment scanned', 'shipments scanned'),
      };
    case 'credit_controller':
      return {
        today: fig(money(f.collections.followedUpMinor), 'overdue followed up'),
        record: fig(money(f.collections.collectedMinor), 'collected after reminder'),
      };
    case 'tender_analyst':
      return {
        today: count(f.tenders.openTenders, 'open tender', 'open tenders'),
        record: fig(num(f.tenders.lanesPriced), `lanes priced, ${f.monthShort}`),
      };
    case 'knowledge_officer':
      return {
        today: fig(num(f.knowledge.answered), 'questions answered, 7 days'),
        record: fig(percent(f.knowledge.didntKnowPercent), '"didn\'t know" rate'),
      };
  }
}

/** The phone list's one line per crew member (design/screens/PhoneCrew: "186 documents · 4 mismatches"). */
export function roleLine(role: CrewRoleKey, f: CrewFigures): string {
  const money = (minor: number) => formatMoney(minor, f.currency, { decimals: 'auto' });
  switch (role) {
    case 'operations_coordinator':
      return `${plural(f.linking.linkedToday, 'email', 'emails')} linked today`;
    case 'documentation_officer':
      return `${plural(f.checked.documents, 'document', 'documents')} · ${plural(f.checked.mismatches, 'mismatch', 'mismatches')}`;
    case 'shipment_controller':
      return `${plural(f.chasesToday, 'chase', 'chases')} drafted today`;
    case 'accounts_payable_officer':
      return `${plural(f.checked.invoices, 'invoice', 'invoices')} checked today`;
    case 'chief_of_staff':
      if (f.brief.sentAt) return `Morning brief sent ${clockTime(f.brief.sentAt, f.timeZone)}`;
      return f.brief.enabled ? `Morning brief due ${f.brief.time}` : 'Morning brief off';
    case 'pricing_officer':
      return `${plural(f.quotesToday, 'quote', 'quotes')} drafted`;
    case 'procurement_officer':
      return f.partners.openRequests === 0
        ? 'No open requests'
        : `${plural(f.partners.openRequests, 'open request', 'open requests')} to ${plural(f.partners.partnersAsked, 'partner', 'partners')}`;
    case 'sales_coordinator':
      return `${plural(f.followupsToday, 'follow-up', 'follow-ups')} today`;
    case 'customer_service_officer':
      return `${plural(f.chats.chats, 'chat', 'chats')} · ${num(f.chats.handedOver)} handed to staff`;
    case 'cost_controller':
      return `${money(f.money.unbilledMinor)} unbilled found this month`;
    case 'credit_controller':
      return `${money(f.collections.followedUpMinor)} overdue followed up`;
    case 'tender_analyst':
      return plural(f.tenders.openTenders, 'open tender', 'open tenders');
    case 'knowledge_officer':
      return `${plural(f.knowledge.answered, 'question', 'questions')} answered in 7 days`;
  }
}

/**
 * What a not-hired Cost Controller would bring, from data the hired crew already produce (02 §2.10): the
 * unbilled costs the Accounts Payable Officer noticed this week, as money ("AED 600"), or null.
 */
export function unbilledHint(role: CrewRoleKey, f: CrewFigures): string | null {
  if (role !== 'cost_controller' || f.unbilledHintMinor <= 0) return null;
  return formatMoney(f.unbilledHintMinor, f.currency, { decimals: 'auto' });
}

/** "Reminds customers about overdue invoices": a pitch as a sentence (a not-hired row). */
export function pitchSentence(role: CrewRoleKey): string {
  const pitch = CREW[role].pitch;
  return pitch.charAt(0).toUpperCase() + pitch.slice(1);
}

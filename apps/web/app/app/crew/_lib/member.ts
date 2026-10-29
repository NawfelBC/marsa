import type { CrewRoleKey } from '@marsa/core/crew';
import { formatMoney } from '@marsa/core/format';
import { clockTime, formatDuration, weekdaysLabel } from '@marsa/core/metrics';
import { HANDOVER_LABEL, handoverCategory, type HandoverCategory } from '@marsa/core/quotes';
import type { Rules } from '@marsa/core/rules';
import { addDays } from '@marsa/core/time';

// The crew member page's words (02 §2.10): the approval chip, the rules it follows, its rate sheets and
// learned rules, and the Pricing Officer's month. Pure, tested without a database.

/** The header's line on how its work goes out (approvals, or a policy the operator allowed). */
export function approvalChip(role: CrewRoleKey, rules: Rules): string {
  const policies = rules.approvals.policies;
  switch (role) {
    case 'operations_coordinator':
      return 'Links it is unsure about go to a person';
    case 'documentation_officer':
      return 'A person approves every correction';
    case 'shipment_controller':
      return policies.autoSendRoutineChases
        ? 'Routine chases sent by policy'
        : 'A person approves every chase';
    case 'accounts_payable_officer':
      return policies.autoPostCleanInvoices
        ? 'Clean invoices posted by policy'
        : 'A person approves every posting';
    case 'chief_of_staff':
      return 'Writes to your own people only';
    case 'pricing_officer':
      return 'A person approves every quote';
    case 'procurement_officer':
      return 'A person approves every rate request';
    case 'sales_coordinator':
      return 'A person approves every follow-up';
    case 'customer_service_officer':
      return 'Staff approve every WhatsApp reply';
    case 'cost_controller':
      return 'A person approves every billing';
    case 'credit_controller':
      return 'A person approves every reminder';
    case 'tender_analyst':
      return 'A person approves every submission';
    case 'knowledge_officer':
      return 'Answers your staff only';
  }
}

/** "Assists your pricing team. Turns quote requests into priced draft replies from your own rates." */
export function profileLine(assists: string, job: string): string {
  return `${assists.charAt(0).toUpperCase()}${assists.slice(1)}. ${job}.`;
}

export interface RuleItem {
  label: string;
  value: string;
}

export interface RoleRules {
  items: RuleItem[];
  /** The settings section where they are changed. */
  href: string;
}

const yesNo = (b: boolean) => (b ? 'Yes' : 'No');
const hours = (n: number) => (n === 1 ? '1 hour' : `${n} hours`);
const days = (n: number) => (n === 1 ? '1 day' : `${n} days`);

/** The settings a crew member follows (the "Rules it follows" tab), read from the tenant's rules. */
export function roleRules(role: CrewRoleKey, rules: Rules): RoleRules {
  const money = (minor: number) => formatMoney(minor, rules.general.currency, { decimals: 'auto' });
  const d = rules.documents;
  const p = rules.pricing;
  switch (role) {
    case 'operations_coordinator':
      return {
        href: '/app/settings/connections',
        items: [
          {
            label: 'Working days',
            value: rules.general.workingDays.map((w) => w.slice(0, 1).toUpperCase() + w.slice(1)).join(', '),
          },
          { label: 'Working hours', value: `${rules.general.workdayStart} to ${rules.general.workdayEnd}` },
          {
            label: 'Reply in the customer’s language',
            value: yesNo(rules.general.languages.replyInCustomerLanguage),
          },
        ],
      };
    case 'documentation_officer':
      return {
        href: '/app/settings/documents',
        items: [
          {
            label: 'Weight tolerance',
            value: `${d.weightTolerance.percent}% or ${d.weightTolerance.absoluteKg} kg`,
          },
          {
            label: 'Volume tolerance',
            value: `${d.volumeTolerance.percent}% or ${d.volumeTolerance.absoluteCbm} cbm`,
          },
          { label: 'Piece count must match exactly', value: yesNo(d.pieceCountExact) },
          { label: 'Document checklists', value: `${d.requirementTemplates.length} templates` },
        ],
      };
    case 'shipment_controller':
      return {
        href: '/app/settings/documents',
        items: [
          { label: 'Chase before arrival', value: hours(d.chaseLeadTimeHours.beforeEta) },
          { label: 'Chase before departure', value: hours(d.chaseLeadTimeHours.beforeEtd) },
          {
            label: 'Routine chases sent by policy',
            value: yesNo(rules.approvals.policies.autoSendRoutineChases),
          },
        ],
      };
    case 'accounts_payable_officer':
      return {
        href: '/app/settings/invoices',
        items: [
          { label: 'VAT rate', value: `${rules.invoices.vatRatePercent}%` },
          {
            label: 'Supplier tax number required (UAE)',
            value: yesNo(rules.invoices.requireSupplierTrnForUae),
          },
          { label: 'Flag differences above', value: money(rules.invoices.flagDifferencesAboveMinor) },
          { label: 'Clean invoices batched daily at', value: rules.invoices.invoiceBatchTime },
        ],
      };
    case 'chief_of_staff':
      return {
        href: '/app/settings/brief',
        items: [
          {
            label: 'Morning brief',
            value: rules.brief.enabled ? `${rules.brief.time} on working days` : 'Off',
          },
          { label: 'Sent by', value: rules.brief.channel === 'whatsapp' ? 'WhatsApp' : 'Email' },
          { label: 'Weekly report', value: weekdaysLabel(rules.brief.weeklyReportDay) },
        ],
      };
    case 'pricing_officer':
      return {
        href: '/app/settings/pricing',
        items: [
          { label: 'Default margin', value: `${p.defaultMarkupPercent}%` },
          { label: 'Minimum margin, needs a manager below', value: `${p.minimumMarginPercent}%` },
          { label: 'Quotes valid for', value: days(p.quoteValidityDays) },
          {
            label: 'Options per quote',
            value: `Up to ${p.maxOptions}, ${p.defaultOptionOrder === 'cheapest_first' ? 'cheapest' : 'fastest'} first`,
          },
          { label: 'Air volumetric divisor', value: p.airVolumetricDivisor.toLocaleString('en-US') },
          { label: '"All-in" next to every price', value: yesNo(p.allInWording) },
          { label: 'Hazardous cargo', value: 'Handed to a person' },
        ],
      };
    case 'procurement_officer':
      return {
        href: '/app/settings/pricing',
        items: [
          { label: 'Partners asked per request', value: String(rules.procurement.partnersPerRequest) },
          {
            label: 'Reply deadline',
            value: `${rules.procurement.responseDeadlineBusinessHours} business hours`,
          },
          { label: 'Quote once this many replied', value: String(rules.procurement.minResponsesToProceed) },
        ],
      };
    case 'sales_coordinator':
      return {
        href: '/app/settings/approvals',
        items: [
          { label: 'First follow-up after', value: `${rules.sales.followUpAfterBusinessDays} business days` },
          {
            label: 'Second follow-up after',
            value: `${rules.sales.secondFollowUpAfterBusinessDays} business days`,
          },
          { label: 'Follow-ups per quote', value: String(rules.sales.maxFollowUps) },
        ],
      };
    case 'customer_service_officer':
      return {
        href: '/app/settings/approvals',
        items: [
          { label: 'Every reply approved by staff', value: 'Yes' },
          { label: 'Answers questions in its FAQ', value: `${rules.concierge.faq.length} answers` },
          { label: 'Quiet hours', value: '20:00 to 08:00' },
        ],
      };
    case 'cost_controller':
      return {
        href: '/app/settings/invoices',
        items: [
          { label: 'Minimum margin', value: `${p.minimumMarginPercent}%` },
          { label: 'Unbilled costs flagged from', value: money(rules.invoices.unbilledMinimumMinor) },
        ],
      };
    case 'credit_controller':
      return {
        href: '/app/settings/invoices',
        items: [
          { label: 'Reminders, days overdue', value: rules.collections.cadenceDaysOverdue.join(', ') },
          { label: 'Statement attached', value: yesNo(rules.collections.attachStatement) },
          { label: 'Escalate after the last reminder', value: yesNo(rules.collections.escalateAfterFinal) },
        ],
      };
    case 'tender_analyst':
      return {
        href: '/app/settings/pricing',
        items: [
          { label: 'Default margin', value: `${p.defaultMarkupPercent}%` },
          {
            label: 'Submission approved by',
            value: rules.approvals.limits.submit_tender.requiredRole === 'owner' ? 'The owner' : 'A manager',
          },
        ],
      };
    case 'knowledge_officer':
      return {
        href: '/app/settings/knowledge',
        items: [{ label: 'Answers only from your documents, with sources', value: 'Yes' }],
      };
  }
}

export interface RateSheetRow {
  name: string;
  validTo: string | null;
  status: string;
  routeCount: number | null;
}

/** "valid to 31 Oct · 214 routes" with Current / Renew soon (within 7 days) / Expired (02 §2.10). */
export function rateSheetView(s: RateSheetRow, today: string) {
  const routes =
    s.routeCount === null
      ? null
      : `${s.routeCount.toLocaleString('en-US')} ${s.routeCount === 1 ? 'route' : 'routes'}`;
  const day = (iso: string) =>
    new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(
      new Date(`${iso}T00:00:00Z`),
    );
  let validity: string;
  let chip: { label: string; tone: 'ok' | 'warn' | 'muted' };
  if (s.status === 'expired' || (s.validTo !== null && s.validTo < today)) {
    validity = s.validTo ? `expired ${day(s.validTo)}` : 'expired';
    chip = { label: 'Expired', tone: 'muted' };
  } else if (s.validTo === null) {
    validity = 'no expiry';
    chip = { label: 'Current', tone: 'ok' };
  } else if (s.validTo <= addDays(today, 7)) {
    const left = Math.round(
      (Date.parse(`${s.validTo}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000,
    );
    validity = left === 0 ? 'expires today' : `expires in ${days(left)}`;
    chip = { label: 'Renew soon', tone: 'warn' };
  } else {
    validity = `valid to ${day(s.validTo)}`;
    chip = { label: 'Current', tone: 'ok' };
  }
  return { line: [validity, routes].filter(Boolean).join(' · '), chip };
}

/** "Rule since 9 Oct · confirmed by Faisal", or "Off since …" when switched off. */
export function ruleLine(
  rule: { confirmedAt: Date | null; confirmedByName: string | null; active: boolean },
  timeZone: string,
): string {
  const since = rule.confirmedAt
    ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone }).format(rule.confirmedAt)
    : null;
  const by = rule.confirmedByName ? ` · confirmed by ${rule.confirmedByName.split(' ')[0]}` : '';
  return `${rule.active ? 'Rule' : 'Switched off · rule'}${since ? ` since ${since}` : ''}${by}`;
}

/** What code does with a rule, shown next to it ("Applied by code: cheapest option first"). */
export function codeActionLine(action: unknown): string | null {
  if (!action || typeof action !== 'object') return null;
  const a = action as { optionOrder?: unknown; quoteCurrency?: unknown };
  const parts = [
    a.optionOrder === 'cheapest_first'
      ? 'cheapest option first'
      : a.optionOrder === 'fastest_first'
        ? 'fastest option first'
        : null,
    typeof a.quoteCurrency === 'string' ? `quoted in ${a.quoteCurrency}` : null,
  ].filter(Boolean);
  return parts.length ? `Applied by code: ${parts.join(', ')}` : null;
}

export interface PricingMonth {
  requests: number;
  handovers: Array<{ reason: string; count: number }>;
  medianDraftSeconds: number | null;
  unedited: number | null;
}

export interface MonthFact {
  label: string;
  /** The phone's three-across label ("No edits"). */
  shortLabel: string;
  value: string;
  note?: string;
}

/** The Pricing Officer's month (02 §2.10): drafted of requests, without edits, time to draft, handed over. */
export function pricingOverview(m: PricingMonth): MonthFact[] {
  const handed = m.handovers.reduce((n, h) => n + h.count, 0);
  const byCategory = new Map<HandoverCategory, number>();
  for (const h of m.handovers) {
    const c = handoverCategory(h.reason);
    byCategory.set(c, (byCategory.get(c) ?? 0) + h.count);
  }
  const order: HandoverCategory[] = ['hazardous', 'oversize', 'no_rate', 'other'];
  const reasons = order
    .filter((c) => byCategory.has(c))
    .map((c) => `${byCategory.get(c)} ${HANDOVER_LABEL[c]}`);
  return [
    {
      label: 'Quotes drafted',
      shortLabel: 'Drafted',
      value: Math.max(0, m.requests - handed).toLocaleString('en-US'),
      note: `of ${m.requests.toLocaleString('en-US')} requests`,
    },
    {
      label: 'Approved without edits',
      shortLabel: 'No edits',
      value: m.unedited === null ? '—' : `${m.unedited}%`,
      note: 'sent as drafted',
    },
    {
      label: 'Median time to draft',
      shortLabel: 'To draft',
      value: m.medianDraftSeconds === null ? '—' : formatDuration(m.medianDraftSeconds),
      note: 'from email arrival',
    },
    {
      label: 'Handed to a person',
      shortLabel: 'Handed over',
      value: handed.toLocaleString('en-US'),
      note: reasons.length ? reasons.join(' · ') : 'none this month',
    },
  ];
}

/** When an activity entry happened: the time today ("09:42"), the day before that ("27 Oct"). */
export function activityWhen(at: Date, now: Date, timeZone: string): string {
  const day = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(d);
  if (day(at) === day(now)) return clockTime(at, timeZone);
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone }).format(at);
}

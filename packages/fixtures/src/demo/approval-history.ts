import type { AnchorOffset } from '@marsa/core/anchor';
import type { ApprovalKind, Department } from '@marsa/core/enums';
import type { CrewRoleKey } from '@marsa/core/crew';
import type { Rng } from './rng';
import { minutesOf, wallClock } from './time';
import type { SeedApproval, UserKey } from './types';

// October's decided approvals before today (09 §1.6 "~3,000 decided in October"): what the crew drafted
// each working day and who decided it. They drive the approval percentages: the Pricing Officer's
// October "approved without edits" is tuned to 84% with today's decisions included (09 §1.5).

interface Flow {
  role: CrewRoleKey;
  kind: ApprovalKind;
  title: string;
  department: Department;
  workday: number;
  weekend: number;
  editedRate: number;
  rejectedRate: number;
  deciders: UserKey[];
}

const FLOWS: Flow[] = [
  {
    role: 'customer_service_officer',
    kind: 'send_whatsapp',
    title: 'WhatsApp reply to a customer',
    department: 'sales',
    workday: 64,
    weekend: 14,
    editedRate: 0.1,
    rejectedRate: 0.01,
    deciders: ['sara', 'faisal'],
  },
  {
    role: 'shipment_controller',
    kind: 'send_chase',
    title: 'Chase: document missing',
    department: 'operations',
    workday: 48,
    weekend: 6,
    editedRate: 0.14,
    rejectedRate: 0.03,
    deciders: ['imran', 'faisal'],
  },
  {
    role: 'pricing_officer',
    kind: 'send_quote',
    title: 'Quote ready',
    department: 'sales',
    workday: 16,
    weekend: 3,
    editedRate: 0.16,
    rejectedRate: 0,
    deciders: ['faisal', 'sara'],
  },
  {
    role: 'sales_coordinator',
    kind: 'send_followup',
    title: 'Follow-up drafted',
    department: 'sales',
    workday: 9,
    weekend: 0,
    editedRate: 0.08,
    rejectedRate: 0.05,
    deciders: ['sara'],
  },
  {
    role: 'accounts_payable_officer',
    kind: 'post_supplier_invoice',
    title: 'Post checked invoices',
    department: 'finance',
    workday: 3,
    weekend: 0,
    editedRate: 0.05,
    rejectedRate: 0.04,
    deciders: ['reema'],
  },
  {
    role: 'documentation_officer',
    kind: 'resolve_mismatch',
    title: 'Mismatch: ask the shipper to correct',
    department: 'operations',
    workday: 2,
    weekend: 0,
    editedRate: 0.2,
    rejectedRate: 0.05,
    deciders: ['imran'],
  },
  {
    role: 'procurement_officer',
    kind: 'send_rate_requests',
    title: 'Partner rate requests',
    department: 'sales',
    workday: 2,
    weekend: 0,
    editedRate: 0.1,
    rejectedRate: 0,
    deciders: ['faisal'],
  },
];

const PRICING_OCTOBER_UNEDITED = 0.84;

/** Days since 1 October at the canonical anchor (Tuesday 27 October): -26 … -1. */
const OCTOBER_DAYS = Array.from({ length: 26 }, (_, i) => -(26 - i));
const isWeekend = (day: number) => {
  const weekday = (((2 + day) % 7) + 7) % 7;
  return weekday === 0 || weekday === 6;
};

export function approvalHistory(rng: Rng, today: SeedApproval[]): SeedApproval[] {
  const out: SeedApproval[] = [];
  for (const flow of FLOWS) {
    const rows: SeedApproval[] = [];
    for (const day of OCTOBER_DAYS) {
      const n = isWeekend(day) ? flow.weekend : flow.workday;
      for (let i = 0; i < n; i++) {
        const created: AnchorOffset = {
          minutes: day * 1440 + 7 * 60 + Math.floor((i * 11 * 60) / Math.max(1, n)) - (9 * 60 + 46),
          seconds: rng.int(0, 59),
        };
        const rejected = rng.next() < flow.rejectedRate;
        rows.push({
          key: `hist-${flow.role}-${day}-${i}`,
          crewRoleKey: flow.role,
          kind: flow.kind,
          title: flow.title,
          summary: flow.title,
          priority: 'normal',
          status: rejected ? 'rejected' : 'executed',
          created,
          decided: { minutes: minutesOf(created) + rng.int(3, 90) },
          decidedBy: rng.pick(flow.deciders),
          decisionNote: rejected ? 'reason:not_needed' : undefined,
          edited: !rejected && rng.next() < flow.editedRate,
          department: flow.department,
          payload: {},
        });
      }
    }
    if (flow.role === 'pricing_officer') tunePricing(rows, today);
    out.push(...rows);
  }
  return out;
}

/** Edits on the history so October's Pricing Officer decisions, today's included, read 84% unedited. */
function tunePricing(rows: SeedApproval[], today: SeedApproval[]) {
  const decidedToday = today.filter(
    (a) =>
      a.crewRoleKey === 'pricing_officer' &&
      a.decided &&
      wallClock(a.decided).day === 0 &&
      minutesOf(a.decided) <= 0 &&
      ['executed', 'copied', 'rejected'].includes(a.status),
  );
  const decided = rows.length + decidedToday.length;
  const uneditedToday = decidedToday.filter((a) => a.status !== 'rejected' && !a.edited).length;
  const target = Math.round(decided * PRICING_OCTOBER_UNEDITED) - uneditedToday;
  rows.forEach((r, i) => {
    r.status = 'executed';
    r.decisionNote = undefined;
    r.edited = i >= target;
  });
  // Spread the edits through the month instead of bunching them at the end.
  const edited = rows.filter((r) => r.edited).length;
  rows.forEach((r, i) => {
    r.edited = Math.floor(((i + 1) * edited) / rows.length) > Math.floor((i * edited) / rows.length);
  });
}

import type { CrewRoleKey } from './crew';
import type { CrewMode } from './enums';

// Who may switch a crew member's mode (D9, 02 §2.10): owners and managers switch between Paused and
// Drafts only, or down from Active; Active needs the operator and a passing golden test for the company.
// Demo companies are exempt from the test.

export const MODE_LABEL: Record<CrewMode, string> = {
  normal: 'Active',
  draft_only: 'Drafts only',
  off: 'Paused',
};

/** The golden suites a company's test runs for each crew member before it may be Active. */
export const CREW_PROMPTS: Record<CrewRoleKey, readonly string[]> = {
  operations_coordinator: ['message.classify', 'message.link_shipment'],
  documentation_officer: [
    'document.identify_type',
    'document.extract.bill_of_lading',
    'document.extract.commercial_invoice',
  ],
  shipment_controller: ['chase.draft'],
  accounts_payable_officer: ['invoice.extract'],
  chief_of_staff: ['brief.write', 'brief.parse_owner_reply'],
  pricing_officer: ['quote.extract_request', 'quote.draft_reply'],
  procurement_officer: ['rates.draft_request', 'rates.parse_reply'],
  sales_coordinator: ['followup.draft', 'quote.classify_outcome'],
  customer_service_officer: ['concierge.reply'],
  cost_controller: ['invoice.extract'],
  credit_controller: ['reminder.draft', 'payment.read_reply'],
  tender_analyst: ['tender.map_columns', 'tender.normalize_locations'],
  knowledge_officer: ['knowledge.answer', 'knowledge.rewrite_query'],
};

export type ModeDecision = { ok: true } | { ok: false; reason: string };

export function canSwitchMode(input: {
  from: CrewMode;
  to: CrewMode;
  actor: 'owner' | 'manager' | 'staff' | 'operator';
  isDemo: boolean;
  /** Every suite of the crew member passed for this company in the last 30 days. */
  goldenPassed: boolean;
}): ModeDecision {
  if (input.from === input.to) return { ok: false, reason: `Already ${MODE_LABEL[input.to].toLowerCase()}.` };
  if (input.actor === 'staff') return { ok: false, reason: 'Only managers and the owner can change this.' };
  if (input.to !== 'normal') return { ok: true };
  if (input.isDemo) return { ok: true };
  if (input.actor !== 'operator') return { ok: false, reason: 'Ask your operator to activate.' };
  return input.goldenPassed
    ? { ok: true }
    : { ok: false, reason: "Run this company's golden test first: it has not passed in the last 30 days." };
}

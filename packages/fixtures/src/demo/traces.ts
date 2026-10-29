import type { AnchorOffset } from '@marsa/core/anchor';
import type { CrewRoleKey } from '@marsa/core/crew';
import { FIELD_LABELS } from '@marsa/core/crosscheck';
import { documentLabel } from '@marsa/core/crosscheck-sources';
import { airChargeable } from '@marsa/core/freight';
import type { TaskKind } from '@marsa/core/live';
import {
  chargeableLabel,
  checksLabel,
  classifiedLabel,
  fieldsMatchLabel,
  foundCargoLabel,
  invoiceGapLabel,
  invoiceSumLabel,
  linkedLabel,
  matchingLabel,
  newMessageLabel,
  newMessageTitle,
  ratesLabel,
  readingLabel,
  referencesLabel,
  requirementsLabel,
} from '@marsa/core/step-labels';
import { ago } from './time';

// The recorded traces of the crew's latest tasks this morning (FEATURES-WOW §0.1): what Live shows in each
// lane, Home's crew cards and "Just finished", and what Replay plays back. The steps are the ones each
// pipeline records, worded by the same core functions from the demo's own facts (D: a label never says
// what the data does not). Five tasks wait on the decisions in the Approvals queue.

export interface SeedTraceStep {
  label: string;
  stage: string;
  /** Seconds after the task started. */
  after: number;
  /** The task's request message, for "where it came from". */
  message?: true;
}

export interface SeedTrace {
  role: CrewRoleKey;
  kind: TaskKind;
  title: string;
  start: AnchorOffset;
  /** Seconds from start to finish. */
  seconds: number;
  steps: SeedTraceStep[];
  status: 'done' | 'waiting_approval';
  summary: string;
  /** The pending approval the task waits on (by seed key). */
  approval?: string;
  /** What the task was about. */
  subject?: { type: 'quote' | 'shipment' | 'supplier_invoice'; ref: string };
  href?: string;
}

/** Q-1194's facts as the request states them (09 §1.5): 3 pallets 120×80×100 cm, 420 kg, ready Thursday. */
const Q1194 = {
  pieces: 3,
  packageType: 'pallets',
  l: 120,
  w: 80,
  h: 100,
  grossKg: 420,
  readyDay: 'Thursday',
};

export function demoTraces(): SeedTrace[] {
  const air = airChargeable({
    grossKg: Q1194.grossKg,
    pieces: [{ qty: Q1194.pieces, l: Q1194.l, w: Q1194.w, h: Q1194.h, unit: 'cm' }],
    divisor: 6000,
  });
  return [
    // The Pricing Officer drafting Q-1194: 09:41:20 → 09:42:01 (the Replay screen's 41 s).
    {
      role: 'pricing_officer',
      kind: 'quote.draft',
      title: 'Q-1194 · Al Majid Trading · Air DXB → FRA',
      start: ago(4, 40),
      seconds: 41,
      steps: [
        { label: readingLabel('email', 'Hassan Al Majid'), stage: 'read', after: 0, message: true },
        {
          label: foundCargoLabel({
            pieces: Q1194.pieces,
            packageType: Q1194.packageType,
            dimensions: [{ l: Q1194.l, w: Q1194.w, h: Q1194.h, unit: 'cm' }],
            grossKg: Q1194.grossKg,
            readyDay: Q1194.readyDay,
          }),
          stage: 'extract',
          after: 13,
        },
        { label: chargeableLabel(air.chargeableKg, air.formula), stage: 'compute', after: 24 },
        {
          label: ratesLabel({ sheet: 'Air rate sheet Oct v3', from: 'DXB', to: 'FRA', options: 2 }),
          stage: 'rule',
          after: 28,
        },
        {
          label: checksLabel([
            { result: 'pass' },
            { result: 'pass' },
            { result: 'pass' },
            { result: 'pass', kind: 'margin_floor' },
          ]),
          stage: 'check',
          after: 38,
        },
      ],
      status: 'waiting_approval',
      summary: 'Quote ready for your approval',
      approval: 'q1194',
      subject: { type: 'quote', ref: 'Q-1194' },
    },
    // The Operations Coordinator reading MSC's draft B/L email at 09:24 and handing it on.
    {
      role: 'operations_coordinator',
      kind: 'message.process',
      title: newMessageTitle('email', 'MSC', 'Draft B/L MEDU8810342 for approval', 1),
      start: ago(22, 0),
      seconds: 9,
      steps: [
        {
          label: newMessageLabel('email', 'MSC', 'Draft B/L MEDU8810342 for approval'),
          stage: 'read',
          after: 0,
        },
        { label: referencesLabel(['MEDU8810342']), stage: 'extract', after: 3 },
        { label: classifiedLabel('document submission', true), stage: 'rule', after: 5 },
        { label: linkedLabel('KCS-10342', null), stage: 'link', after: 7 },
        { label: 'Handed to Documentation Officer', stage: 'send', after: 9 },
      ],
      status: 'done',
      summary: 'Linked to KCS-10342',
      subject: { type: 'shipment', ref: 'KCS-10342' },
      href: '/app/shipments/KCS-10342',
    },
    // The Documentation Officer comparing the draft B/L with the packing list and invoice.
    {
      role: 'documentation_officer',
      kind: 'document.check',
      title: 'KCS-10342 · 3 documents',
      start: ago(12, 36),
      seconds: 36,
      steps: [
        { label: `Reading ${documentLabel('bill_of_lading', true)}`, stage: 'read', after: 0 },
        {
          label: matchingLabel([
            documentLabel('packing_list', false),
            documentLabel('commercial_invoice', false),
            'the shipment record',
          ]),
          stage: 'extract',
          after: 9,
        },
        { label: fieldsMatchLabel(11, 12), stage: 'check', after: 24 },
        { label: `${FIELD_LABELS.gross_weight}: Digits swapped on B/L`, stage: 'check', after: 26 },
        { label: 'Correction drafted for the sender', stage: 'draft', after: 34 },
      ],
      status: 'waiting_approval',
      summary: 'Waiting for you to send the correction request',
      approval: 'mismatch10342',
      subject: { type: 'shipment', ref: 'KCS-10342' },
    },
    // The Accounts Payable Officer finding INV-20931's total AED 2,150 above its lines.
    {
      role: 'accounts_payable_officer',
      kind: 'invoice.check',
      title: 'Supplier invoice · INV-20931 · Gulf Line Haulage',
      start: ago(25, 28),
      seconds: 28,
      steps: [
        { label: 'Reading INV-20931 from Gulf Line Haulage', stage: 'read', after: 0 },
        { label: '3 lines found · compared with the quoted costs', stage: 'extract', after: 8 },
        { label: invoiceSumLabel(317_000, 15_850, 332_850, 'AED'), stage: 'compute', after: 15 },
        { label: invoiceGapLabel(547_850, 215_000, 'AED'), stage: 'check', after: 19 },
        { label: "Total doesn't match lines", stage: 'check', after: 22 },
        { label: 'Held for your review', stage: 'draft', after: 27 },
      ],
      status: 'waiting_approval',
      summary: 'Waiting for you: total does not match its lines',
      approval: 'inv20931',
      subject: { type: 'supplier_invoice', ref: 'INV-20931' },
    },
    // The Shipment Controller chasing KCS-10318's commercial invoice before arrival.
    {
      role: 'shipment_controller',
      kind: 'requirements.scan',
      title: 'KCS-10318 · documents for customs',
      start: ago(31, 14),
      seconds: 14,
      steps: [
        { label: requirementsLabel(7, 'customs'), stage: 'read', after: 0 },
        { label: 'Commercial invoice still missing', stage: 'check', after: 5 },
        { label: 'Arrives Jebel Ali Thu 29 Oct', stage: 'rule', after: 8 },
        { label: 'Chase drafted to Ningbo Hengda Export Co.', stage: 'draft', after: 13 },
      ],
      status: 'waiting_approval',
      summary: 'Waiting for you to approve the chase',
      approval: 'chase10318',
      subject: { type: 'shipment', ref: 'KCS-10318' },
    },
  ];
}

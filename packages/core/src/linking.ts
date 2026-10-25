import type { LinkMethod, MessageClassification } from './enums';
import type { LinkDecision, RefKind } from './ref-extract';

// How the Operations Coordinator decides which shipment an email belongs to (02 §3.1 steps 4, 5 and 7):
// a thread inherits its link, a strong reference wins over the thread (a forwarded chain that moved on
// to a new booking, edge case 3), and the AI fallback is only for shipment-related messages that code
// could not place. Pure: the pipeline gathers the inputs and applies the outcome.

/** Fixed confidences for code links (02 §3.1). */
export const THREAD_CONFIDENCE = 0.98;
export const REFERENCE_CONFIDENCE = 0.97;

export type CodeLink =
  | {
      kind: 'link';
      shipmentId: string;
      method: Extract<LinkMethod, 'thread' | 'reference_match'>;
      confidence: number;
      alsoMentioned: string[];
    }
  /** Several shipments at the top strength: a person chooses (`link_message` approval). */
  | { kind: 'ambiguous'; candidates: string[] }
  | { kind: 'none' };

export function decideCodeLink(threadShipmentId: string | null, refs: LinkDecision): CodeLink {
  if (refs.decision === 'link') {
    return {
      kind: 'link',
      shipmentId: refs.shipmentId,
      method: 'reference_match',
      confidence: REFERENCE_CONFIDENCE,
      alsoMentioned: refs.alsoMentioned,
    };
  }
  if (refs.decision === 'ambiguous') {
    // The thread settles a tie between shipments it already names.
    if (threadShipmentId && refs.candidates.includes(threadShipmentId)) {
      return {
        kind: 'link',
        shipmentId: threadShipmentId,
        method: 'thread',
        confidence: THREAD_CONFIDENCE,
        alsoMentioned: refs.candidates.filter((c) => c !== threadShipmentId),
      };
    }
    return { kind: 'ambiguous', candidates: refs.candidates };
  }
  if (threadShipmentId) {
    return {
      kind: 'link',
      shipmentId: threadShipmentId,
      method: 'thread',
      confidence: THREAD_CONFIDENCE,
      alsoMentioned: [],
    };
  }
  return { kind: 'none' };
}

/** Classifications about an existing shipment, for which the AI link fallback runs (step 7). */
export const SHIPMENT_RELATED: readonly MessageClassification[] = [
  'booking',
  'shipment_update',
  'document_submission',
  'supplier_invoice',
  'customer_query',
  'complaint',
];

export function isShipmentRelated(c: MessageClassification): boolean {
  return SHIPMENT_RELATED.includes(c);
}

/** The AI's reference kinds (06 §10 RefKind) for what the regexes found. */
export function aiRefKind(
  kind: RefKind,
): 'job_ref' | 'container' | 'mbl' | 'awb' | 'booking' | 'quote_number' | 'other' {
  switch (kind) {
    case 'shipment_ref':
      return 'job_ref';
    case 'bl':
      return 'mbl';
    case 'quote':
      return 'quote_number';
    case 'custom':
      return 'other';
    default:
      return kind;
  }
}

/** Message ids named by In-Reply-To and References, for the thread match (step 4). */
export function replyToIds(headers: Record<string, string | undefined>): string[] {
  const get = (name: string) => Object.entries(headers).find(([k]) => k.toLowerCase() === name)?.[1] ?? '';
  const ids = `${get('in-reply-to')} ${get('references')}`.match(/<[^<>\s]+>/g) ?? [];
  return [...new Set(ids)];
}

import type { MessageClassification, MessageLanguage } from '@marsa/core/enums';

/** One golden email (10-testing §4.1); the generator writes it as a `message.classify` case folder. */
export interface GoldenEmail {
  slug: string;
  /** The receiving mailbox's purpose (biases classification, 02 §3.1 settings). */
  purpose: 'quotes' | 'operations' | 'accounts' | 'general' | 'sales' | null;
  from: [address: string, name: string];
  subject: string;
  body: string;
  attachments?: Array<[filename: string, mimeType: string, sizeBytes: number]>;
  expect: {
    classification: MessageClassification;
    language: MessageLanguage;
    isAutoReply?: boolean;
    /** When present, the references the model must list (exact set, normalised). */
    references?: string[];
  };
}

/** One golden case for `message.link_shipment` (10-testing §4.1: 40 cases). */
export interface GoldenLink {
  slug: string;
  message: {
    subject: string | null;
    summary: string;
    from: [address: string, name: string];
    references?: Array<{
      kind: 'container' | 'mbl' | 'awb' | 'booking' | 'job_ref' | 'other';
      value: string;
    }>;
  };
  /** Candidate keys from LINK_SHIPMENTS; the expected answer is a key or null. */
  candidates: string[];
  expect: string | null;
  tags?: string[];
}

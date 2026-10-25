import type { MessageClassification } from '@marsa/core/enums';
import type { PromptInput } from './prompts/definitions';

// The M3 smoke prompt (11-milestones M3): a few messy, realistic messages classified end to end. The
// same inputs drive the live check, the recordings for offline mode and the replay test, so a recorded
// answer always exists for each of them.

export interface SmokeCase {
  name: string;
  input: PromptInput<'message.classify'>;
  /** What a sensible model answers; the live check reports disagreements, it does not fail on them. */
  expected: MessageClassification;
}

export const SMOKE_CASES: SmokeCase[] = [
  {
    name: 'quote request (email)',
    expected: 'quote_request',
    input: {
      channel: 'email',
      mailboxPurpose: 'sales',
      from: { address: 'procurement@gulfhomeware.ae', name: 'Rashid Al Mansoori' },
      subject: 'RFQ - 2x40HC Shanghai to Jebel Ali',
      bodyText:
        'Dear team,\n\nPlease quote ocean freight for 2 x 40HC, FOB Shanghai to Jebel Ali, ready 5 Nov. ' +
        'Cargo is ceramic tableware, approx 18 tons per container. We also need customs clearance and ' +
        'delivery to our warehouse in Al Quoz.\n\nBest regards,\nRashid',
      attachments: [],
      regexReferences: [],
    },
  },
  {
    name: 'arrival update with a container number (mixed Arabic)',
    expected: 'shipment_update',
    input: {
      channel: 'email',
      mailboxPurpose: 'operations',
      from: { address: 'noreply@carrier-notices.com', name: 'Carrier Notices' },
      subject: 'Arrival notice MSKU 123456-5 / B/L MAEU245678901',
      bodyText:
        'Vessel MAERSK KENSINGTON 442W ETA Jebel Ali 29 Oct 2026. Container MSKU1234565 is ' +
        'discharged on arrival. يرجى ترتيب التخليص الجمركي قبل نهاية فترة السماح.',
      attachments: [{ filename: 'arrival-notice.pdf', mimeType: 'application/pdf', sizeBytes: 84_211 }],
      regexReferences: [
        { kind: 'container', value: 'MSKU1234565' },
        { kind: 'mbl', value: 'MAEU245678901' },
      ],
    },
  },
  {
    name: 'out-of-office reply',
    expected: 'other',
    input: {
      channel: 'email',
      mailboxPurpose: 'operations',
      from: { address: 'sana@bluewave-logistics.in', name: 'Sana Iyer' },
      subject: 'Automatic reply: KCS-10318 documents',
      bodyText:
        'I am out of the office until 2 November with limited access to email. For urgent matters ' +
        'please contact ops@bluewave-logistics.in.',
      attachments: [],
      regexReferences: [{ kind: 'job_ref', value: 'KCS-10318' }],
    },
  },
];

import { describe, expect, it } from 'vitest';
import { checkBriefDraft, checkChaseDraft, checkOwnerReply, checkReportNarrative } from './chief-checks';

// Post-checks of the Shipment Controller's and Chief of Staff's prompts (06 §6 step 10, §4.6).

const chaseInput = {
  recipient: {
    name: 'Ningbo Hengda Export Co.',
    contactName: 'Ms. Chen',
    role: 'shipper' as const,
    language: 'en' as const,
  },
  shipments: [
    {
      ref: 'KCS-10318',
      route: 'Ningbo → Jebel Ali',
      keyDate: 'arrives in Jebel Ali on Thursday 29 October',
      keyRefs: ['container MSCU6612083'],
      missingDocs: ['signed commercial invoice'],
      reason: 'to clear customs',
    },
  ],
  chaseNumber: 1,
  channel: 'email' as const,
  signature: 'Kanzara Cargo Services',
};

describe('checkChaseDraft', () => {
  it('accepts the mockup chase and sets the tone from the chase number', () => {
    const r = checkChaseDraft(
      {
        subject: 'KCS-10318: signed commercial invoice needed',
        body: 'Dear Ms. Chen, Our container MSCU6612083 arrives in Jebel Ali on 29 October. We still need the signed commercial invoice to clear customs. Could you send it today?',
        tone: 'urgent',
        notes: null,
      },
      chaseInput,
    );
    expect(r).toMatchObject({ ok: true, data: { tone: 'polite' } });
  });
  it('refuses a number it was not given', () => {
    expect(
      checkChaseDraft(
        { subject: 'KCS-10318', body: 'arrives on 30 October', tone: 'polite', notes: null },
        chaseInput,
      ),
    ).toEqual({ ok: false, reason: 'Numbers not in the input: 30' });
  });
  it('puts back a shipment reference the subject left out', () => {
    const r = checkChaseDraft(
      { subject: 'Signed commercial invoice needed', body: 'Dear Ms. Chen', tone: 'polite', notes: null },
      chaseInput,
    );
    expect(r).toMatchObject({ ok: true, data: { subject: 'KCS-10318: Signed commercial invoice needed' } });
  });
  it('WhatsApp: no subject, at most 700 characters', () => {
    const wa = { ...chaseInput, channel: 'whatsapp' as const };
    expect(
      checkChaseDraft({ subject: 'x', body: 'Hello Ms. Chen', tone: 'polite', notes: null }, wa),
    ).toMatchObject({
      ok: true,
      data: { subject: null },
    });
    expect(
      checkChaseDraft({ subject: null, body: 'a'.repeat(701), tone: 'polite', notes: null }, wa).ok,
    ).toBe(false);
  });
});

describe('checkBriefDraft', () => {
  const input = {
    ownerSalutation: 'Mr. Khalid',
    language: 'en' as const,
    periodLabel: 'Yesterday',
    metrics: { quoteRequests: 23 },
    decisions: [
      { index: 1, facts: 'Q-1194 for Al Majid Trading, AED 5,816' },
      { index: 2, facts: 'INV-5521 from Desert Logistics: no TRN' },
    ],
    highlights: [],
  };
  it('keeps grounded titles, drops the others (code then uses the facts)', () => {
    expect(
      checkBriefDraft(
        {
          decisionTitles: ['Al Majid quote, AED 5,861', 'Desert Logistics invoice has no tax number'],
          highlight: 'Busiest day: 23 requests',
          notes: null,
        },
        input,
      ),
    ).toEqual({
      decisionTitles: ['', 'Desert Logistics invoice has no tax number'],
      highlight: 'Busiest day: 23 requests',
      notes: null,
    });
    expect(
      checkBriefDraft({ decisionTitles: [], highlight: '99 requests', notes: null }, input),
    ).toMatchObject({
      decisionTitles: ['', ''],
      highlight: null,
    });
  });
});

describe('checkOwnerReply', () => {
  const input = {
    message: 'Approve the Al Majid quote',
    language: 'en' as const,
    briefDecisions: [
      { index: 1, title: 'Al Majid quote, AED 5,816' },
      { index: 2, title: 'KCS-10318 invoice still missing' },
    ],
    pendingConfirmation: null,
  };
  it('an index outside the brief means nothing; an unspecific approval with several items is unsure', () => {
    expect(
      checkOwnerReply(
        { intent: 'approve', decisionIndex: 1, question: null, confidence: 0.95, notes: null },
        input,
      ),
    ).toMatchObject({ decisionIndex: 1, confidence: 0.95 });
    expect(
      checkOwnerReply(
        { intent: 'approve', decisionIndex: 7, question: null, confidence: 0.95, notes: null },
        input,
      ),
    ).toMatchObject({ decisionIndex: null, confidence: 0.5 });
  });
  it('a yes with nothing to confirm is not a yes', () => {
    expect(
      checkOwnerReply(
        { intent: 'confirm_yes', decisionIndex: null, question: null, confidence: 0.99, notes: null },
        input,
      ).intent,
    ).toBe('other');
    expect(
      checkOwnerReply(
        { intent: 'confirm_yes', decisionIndex: null, question: null, confidence: 0.99, notes: null },
        { ...input, pendingConfirmation: { question: 'Reply YES to send Q-1194' } },
      ).intent,
    ).toBe('confirm_yes');
  });
});

describe('checkReportNarrative', () => {
  const input = {
    period: { kind: 'week' as const, label: 'Week 43 · 19 to 25 October' },
    metrics: { tasks: '3,412', hours: '~186 h', caught: 'AED 6,910' },
    previousMetrics: null,
    baseline: { reply: '3 h 20 min' },
    perCrew: [{ crew: 'Operations Coordinator', tasks: '1,840' }],
    notableItems: [],
  };
  const narrative = (text: string) => ({ headline: text, paragraphs: ['ok'], highlights: [] });
  it('both languages may only use the figures given', () => {
    expect(
      checkReportNarrative(
        {
          en: narrative('The crew handled 3,412 tasks'),
          ar: narrative('أنجز الفريق 3,412 مهمة'),
          notes: null,
        },
        input,
      ),
    ).toEqual({ ok: true });
    expect(
      checkReportNarrative(
        { en: narrative('3,412 tasks'), ar: narrative('أنجز الفريق ٣٥٠٠ مهمة'), notes: null },
        input,
      ),
    ).toEqual({ ok: false, reason: 'Arabic: Numbers not in the input: 3500' });
  });
});

import { describe, expect, it } from 'vitest';
import { checkConciergeReply, checkFollowupDraft, checkQuoteOutcome } from './sales-checks';

describe('follow-up drafts', () => {
  const input = {
    kind: 'quote_followup' as const,
    channel: 'email' as const,
    customer: { name: 'Bluewave Textiles', contactName: 'Ms. Nair', language: 'en' as const },
    followupNumber: 1,
    quote: {
      number: 'Q-1182',
      route: 'Road freight Jebel Ali → Riyadh',
      bestOption: 'Option A · direct, 3 days: AED 6,100',
      validUntil: 'Friday 30 October',
      sent: 'on Saturday',
    },
    history: null,
    signature: 'Reema\nKanzara Cargo Services',
  };
  it('names the quote and uses only the numbers given', () => {
    const ok = checkFollowupDraft(
      {
        subject: 'Q-1182: shall we book?',
        body: 'Dear Ms. Nair, our quote Q-1182 (AED 6,100) is valid until Friday 30 October.',
        notes: null,
      },
      input,
    );
    expect(ok.ok).toBe(true);
    expect(
      checkFollowupDraft({ subject: 'Q-1182', body: 'Now AED 5,900 for you.', notes: null }, input),
    ).toEqual({
      ok: false,
      reason: 'Numbers not in the input: 5900',
    });
    expect(
      checkFollowupDraft({ subject: 'Following up', body: 'Shall we book the truck?', notes: null }, input),
    ).toEqual({
      ok: false,
      reason: 'The follow-up must name the quote Q-1182',
    });
  });
  it('WhatsApp: no subject, short', () => {
    const wa = { ...input, channel: 'whatsapp' as const };
    const r = checkFollowupDraft({ subject: 'x', body: 'Hi, any news on Q-1182?', notes: null }, wa);
    expect(r.ok && r.data.subject).toBeNull();
    expect(checkFollowupDraft({ subject: null, body: `Q-1182 ${'x'.repeat(700)}`, notes: null }, wa).ok).toBe(
      false,
    );
  });
});

describe('quote outcomes', () => {
  const input = {
    quote: {
      number: 'Q-1194',
      options: [
        { label: 'Option A · direct, 1 day', sellTotal: 'AED 6,692' },
        { label: 'Option B · via Doha, 2 days', sellTotal: 'AED 5,816' },
      ],
      validUntil: 'Saturday 31 October',
    },
    reply: { from: 'hassan@almajidtrading.ae', bodyText: 'Thanks, please go ahead with option B.' },
    language: 'en' as const,
  };
  const base = {
    outcome: 'won' as const,
    chosenOptionLabel: 'Option B · via Doha, 2 days',
    lostReason: null,
    reasonQuote: 'please go ahead with option B',
    confidence: 0.95,
    notes: null,
  };
  it('keeps a grounded answer', () => {
    expect(checkQuoteOutcome(base, input).confidence).toBe(0.95);
  });
  it('an option the quote did not offer, or words not in the reply, lower the confidence', () => {
    const wrong = checkQuoteOutcome({ ...base, chosenOptionLabel: 'Option C' }, input);
    expect(wrong.data.chosenOptionLabel).toBeNull();
    expect(wrong.confidence).toBeLessThan(0.85);
    const invented = checkQuoteOutcome({ ...base, reasonQuote: 'we accept the offer' }, input);
    expect(invented.data.reasonQuote).toBeNull();
    expect(invented.confidence).toBeLessThanOrEqual(0.6);
  });
});

describe('WhatsApp replies', () => {
  const input = {
    customer: { name: 'Horizon Foods', contactName: 'Daniel Costa', language: 'en' as const, verified: true },
    message: 'Hi, where is my reefer container from Santos?',
    recentConversation: [],
    customerShipments: [
      {
        ref: 'KCS-10301',
        route: 'Santos → Jebel Ali',
        stage: 'in transit',
        eta: 'ETA Monday 2 November',
        lastEvent: 'Departed Santos',
        missingFromCustomer: [],
      },
    ],
    faq: ['Office hours: Monday to Friday, 08:00 to 18:00'],
    instantPriceLanes: [],
    outsideOfficeHours: false,
    handoverContact: 'Sara',
  };
  const base = {
    intent: 'shipment_status' as const,
    confidence: 0.94,
    reply: 'Hello Daniel, KCS-10301 from Santos is in transit, ETA Monday 2 November.',
    language: 'en' as const,
    needsHandover: false,
    handoverReason: null,
    referencedShipmentRefs: ['KCS-10301'],
    notes: null,
  };
  it('a status answer from the customer’s own shipment passes', () => {
    expect(checkConciergeReply(base, input)).toEqual({ ok: true, data: base });
  });
  it('an invented date fails; someone else’s shipment and complaints go to a person', () => {
    expect(checkConciergeReply({ ...base, reply: 'ETA 5 November.' }, input).ok).toBe(false);
    const foreign = checkConciergeReply({ ...base, referencedShipmentRefs: ['KCS-10342'] }, input);
    expect(foreign.ok && foreign.data).toMatchObject({ needsHandover: true, referencedShipmentRefs: [] });
    const complaint = checkConciergeReply(
      { ...base, intent: 'complaint', referencedShipmentRefs: [] },
      input,
    );
    expect(complaint.ok && complaint.data).toMatchObject({
      needsHandover: true,
      handoverReason: 'Complaint',
    });
    expect(checkConciergeReply({ ...base, reply: 'x'.repeat(1001) }, input).ok).toBe(false);
  });
});

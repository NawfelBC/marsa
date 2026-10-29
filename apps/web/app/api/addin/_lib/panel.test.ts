import { describe, expect, it } from 'vitest';
import { messageHeader, quotePanel } from './panel';

// Q-1194 in the Outlook pane (09 §1.5, OutlookPanel mockup).

const q1194 = {
  id: 'q1',
  number: 'Q-1194',
  originName: 'Dubai',
  destinationName: 'Frankfurt',
  mode: 'air' as const,
  originCode: 'AEDXB',
  destinationCode: 'DEFRA',
  customerName: 'Al Majid Trading',
  cargo: { pieces: 3, packageType: 'pallets', commodity: 'spare parts', readyDate: '2026-10-29' },
  chargeableWeightKg: '480',
  options: [
    {
      id: 'B',
      label: 'Option B · via Doha, 2 days',
      totalMinor: 581_600,
      marginMinor: 71_400,
      markupPercent: 14,
      currency: 'AED',
      recommended: true,
    },
    {
      id: 'A',
      label: 'Option A · direct, 1 day',
      totalMinor: 669_200,
      marginMinor: 82_200,
      markupPercent: 14,
      currency: 'AED',
      recommended: false,
    },
  ],
};

describe('Outlook pane', () => {
  it('Q-1194 reads as in the mockup', () => {
    const panel = quotePanel(q1194, {
      approval: {
        id: 'a1',
        status: 'pending',
        payload: { message: { body: 'Dear Mr. Hassan,' } },
        confidence: 0.96,
        createdAt: new Date('2026-10-27T05:42:01Z'),
      },
      receivedAt: new Date('2026-10-27T05:41:20Z'),
      checks: [{ result: 'pass', message: 'Not hazardous; no special handling' }],
    });
    expect(panel.crewLine).toBe('Pricing Officer · drafted in 41 s');
    expect(panel.title).toBe('Air freight, Dubai → Frankfurt');
    expect(panel.number).toBe('Q-1194');
    expect(panel.customerLine).toBe('Al Majid Trading · confidence 96%');
    expect(panel.fields).toEqual([
      { label: 'Pieces', value: '3 pallets' },
      { label: 'Chargeable', value: '480 kg', accent: true },
      { label: 'Commodity', value: 'Spare parts' },
      { label: 'Ready', value: 'Thu 29 Oct' },
    ]);
    expect(panel.options[0]).toEqual({
      id: 'B',
      label: 'B · Via Doha, 2 days',
      margin: 'Margin 714 · 14%',
      total: 'AED 5,816',
      recommended: true,
    });
    expect(panel.draft).toBe('Dear Mr. Hassan,');
    expect(panel.approval).toEqual({ id: 'a1', status: 'pending' });
  });

  it('a quote without an approval or cargo details still reads', () => {
    const panel = quotePanel(
      { ...q1194, cargo: { pieces: 1, packageType: 'pallets' }, chargeableWeightKg: null },
      { approval: null, receivedAt: null, checks: [] },
    );
    expect(panel.crewLine).toBe('Pricing Officer');
    expect(panel.fields).toEqual([{ label: 'Pieces', value: '1 pallet' }]);
    expect(panel.draft).toBeNull();
    // Without place names the route falls back to the codes.
    expect(
      quotePanel(
        { ...q1194, originName: null, destinationName: null },
        { approval: null, receivedAt: null, checks: [] },
      ).title,
    ).toBe('Air freight, DXB → FRA');
  });

  it('the header names the email, and marketing is nothing for the crew', () => {
    expect(messageHeader({ id: 'm', classification: 'quote_request', subject: 'x' })).toMatchObject({
      label: 'Quote request',
      nothingForCrew: false,
    });
    expect(messageHeader({ id: 'm', classification: 'marketing', subject: 'x' }).nothingForCrew).toBe(true);
    expect(messageHeader({ id: 'm', classification: null, subject: null }).label).toBe('Unsure');
  });

  it('the email card shows the sender, the time today or the day before, and one line of the body', () => {
    const at = { now: new Date('2026-10-27T08:00:00Z'), timeZone: 'Asia/Dubai' };
    const email = {
      id: 'm',
      classification: 'quote_request',
      subject: 'RFQ',
      fromName: 'Hassan Al Majid',
      fromAddress: 'hassan@almajid.ae',
      receivedAt: new Date('2026-10-27T05:41:00Z'),
      bodyText: 'Hi, pls quote air freight\n\nDXB to Frankfurt',
    };
    expect(messageHeader(email, at)).toMatchObject({
      from: 'Hassan Al Majid',
      when: '09:41',
      snippet: 'Hi, pls quote air freight DXB to Frankfurt',
    });
    // 23:30 Dubai the evening before is "Mon 26 Oct", not a clock time.
    expect(messageHeader({ ...email, receivedAt: new Date('2026-10-26T19:30:00Z') }, at).when).toBe(
      'Mon 26 Oct',
    );
    expect(messageHeader({ ...email, fromName: ' ', bodyText: null }, at)).toMatchObject({
      from: 'hassan@almajid.ae',
      snippet: 'RFQ',
    });
    expect(messageHeader(email).when).toBeNull();
  });
});

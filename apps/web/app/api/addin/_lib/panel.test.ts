import { describe, expect, it } from 'vitest';
import { messageHeader, quotePanel } from './panel';

// Q-1194 in the Outlook pane (09 §1.5, OutlookPanel mockup).

const q1194 = {
  id: 'q1',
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
    expect(panel.title).toBe('Air · DXB → FRA');
    expect(panel.customerLine).toBe('Al Majid Trading · confidence 96%');
    expect(panel.fields).toEqual([
      { label: 'Pieces', value: '3 pallets' },
      { label: 'Chargeable', value: '480 kg', accent: true },
      { label: 'Commodity', value: 'Spare parts' },
      { label: 'Ready', value: 'Thu 29 Oct' },
    ]);
    expect(panel.options[0]).toEqual({
      id: 'B',
      label: 'B · via Doha, 2 days',
      margin: 'margin AED 714 · 14%',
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
  });

  it('the header names the email, and marketing is nothing for the crew', () => {
    expect(messageHeader({ id: 'm', classification: 'quote_request', subject: 'x' })).toMatchObject({
      label: 'Quote request',
      nothingForCrew: false,
    });
    expect(messageHeader({ id: 'm', classification: 'marketing', subject: 'x' }).nothingForCrew).toBe(true);
    expect(messageHeader({ id: 'm', classification: null, subject: null }).label).toBe('Unsure');
  });
});

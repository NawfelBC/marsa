import { CREW_ROLE_KEYS } from '@marsa/core/crew';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { describe, expect, it } from 'vitest';
import {
  activityWhen,
  approvalChip,
  codeActionLine,
  pricingOverview,
  profileLine,
  rateSheetView,
  roleRules,
  ruleLine,
} from './member';

// The crew member page's words, checked against 09 §1.5's Pricing Officer page.

describe('crew member page', () => {
  it('every role has an approval chip and rules with a settings link', () => {
    for (const role of CREW_ROLE_KEYS) {
      expect(approvalChip(role, DEFAULT_RULES).length).toBeGreaterThan(5);
      const r = roleRules(role, DEFAULT_RULES);
      expect(r.items.length).toBeGreaterThan(0);
      expect(r.href).toMatch(/^\/app\/settings\//);
    }
  });

  it('a policy the operator allowed shows on the chip', () => {
    const rules = {
      ...DEFAULT_RULES,
      approvals: {
        ...DEFAULT_RULES.approvals,
        policies: {
          ...DEFAULT_RULES.approvals.policies,
          allowPolicyApprovals: true,
          autoSendRoutineChases: true,
        },
      },
    };
    expect(approvalChip('shipment_controller', rules)).toBe('Routine chases sent by policy');
    expect(approvalChip('pricing_officer', rules)).toBe('A person approves every quote');
  });

  it('the Pricing Officer follows the margin settings', () => {
    expect(roleRules('pricing_officer', DEFAULT_RULES).items.slice(0, 2)).toEqual([
      { label: 'Default margin', value: '14%' },
      { label: 'Minimum margin, needs a manager below', value: '10%' },
    ]);
  });

  it('the profile line joins "assists" and the job', () => {
    expect(profileLine('assists your pricing team', 'Turns quote requests into priced draft replies')).toBe(
      'Assists your pricing team. Turns quote requests into priced draft replies.',
    );
  });

  it.each([
    [
      { name: 'Air', validTo: '2026-10-31', status: 'active', routeCount: 214 },
      'expires in 4 days · 214 routes',
      'Renew soon',
    ],
    [
      { name: 'Air Nov', validTo: '2026-11-30', status: 'active', routeCount: 214 },
      'valid to 30 Nov · 214 routes',
      'Current',
    ],
    [
      { name: 'MSC', validTo: '2026-11-02', status: 'active', routeCount: 88 },
      'expires in 6 days · 88 routes',
      'Renew soon',
    ],
    [{ name: 'Gulf', validTo: null, status: 'active', routeCount: 36 }, 'no expiry · 36 routes', 'Current'],
    [
      { name: 'Old', validTo: '2026-10-03', status: 'active', routeCount: 1 },
      'expired 3 Oct · 1 route',
      'Expired',
    ],
    [
      { name: 'Today', validTo: '2026-10-27', status: 'active', routeCount: null },
      'expires today',
      'Renew soon',
    ],
  ])('rate sheet %#', (sheet, line, chip) => {
    const v = rateSheetView(sheet, '2026-10-27');
    expect(v.line).toBe(line);
    expect(v.chip.label).toBe(chip);
  });

  it('a confirmed rule says since when and by whom', () => {
    const at = new Date('2026-10-09T08:00:00Z');
    expect(ruleLine({ confirmedAt: at, confirmedByName: 'Faisal Rahman', active: true }, 'Asia/Dubai')).toBe(
      'Rule since 9 Oct · confirmed by Faisal',
    );
    expect(ruleLine({ confirmedAt: at, confirmedByName: null, active: false }, 'Asia/Dubai')).toBe(
      'Switched off · rule since 9 Oct',
    );
  });

  it('what code applies is named', () => {
    expect(codeActionLine({ optionOrder: 'cheapest_first' })).toBe('Applied by code: cheapest option first');
    expect(codeActionLine({ optionOrder: 'fastest_first', quoteCurrency: 'USD' })).toBe(
      'Applied by code: fastest option first, quoted in USD',
    );
    expect(codeActionLine(null)).toBeNull();
    expect(codeActionLine({})).toBeNull();
  });

  it("the Pricing Officer's October: 352 of 386, 84%, 41 s, 34 handed over with the reasons", () => {
    const stats = pricingOverview({
      requests: 386,
      handovers: [
        { reason: 'Hazardous cargo', count: 8 },
        { reason: 'Oversize piece (320 × 240 × 210 cm)', count: 6 },
        { reason: 'No rate for this lane: priced by a person', count: 20 },
      ],
      medianDraftSeconds: 41,
      unedited: 84,
    });
    expect(stats.map((s) => [s.label, s.value, s.note ?? null])).toEqual([
      ['Quotes drafted', '352', 'of 386 requests'],
      ['Approved without edits', '84%', 'sent as drafted'],
      ['Median time to draft', '41 s', 'from email arrival'],
      ['Handed to a person', '34', '8 hazardous · 6 oversize · 20 no rate'],
    ]);
    expect(
      pricingOverview({ requests: 0, handovers: [], medianDraftSeconds: null, unedited: null })[3]!.note,
    ).toBe('none this month');
  });

  it('activity reads the time today and the day before that, in the tenant timezone', () => {
    const now = new Date('2026-10-27T10:00:00Z');
    expect(activityWhen(new Date('2026-10-27T05:42:00Z'), now, 'Asia/Dubai')).toBe('09:42');
    expect(activityWhen(new Date('2026-10-26T19:30:00Z'), now, 'Asia/Dubai')).toBe('26 Oct');
    // 21:00 UTC on the 26th is already the 27th in Dubai.
    expect(activityWhen(new Date('2026-10-26T21:00:00Z'), now, 'Asia/Dubai')).toBe('01:00');
  });
});

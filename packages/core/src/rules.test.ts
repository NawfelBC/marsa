import { describe, expect, it } from 'vitest';
import { AE_REQUIREMENT_TEMPLATES } from './country/ae';
import {
  DEFAULT_MINUTES_PER_TASK,
  DEFAULT_RULES,
  diffSettings,
  isOperatorOnlyPath,
  debugLoggingActive,
  parseRules,
  policyOn,
  unavailableSettingsIn,
  TASK_ACTIONS,
} from './rules';

describe('RulesSchema defaults (02 §2.2)', () => {
  it('fills every default from an empty object', () => {
    expect(DEFAULT_RULES.general).toMatchObject({
      timezone: 'Asia/Dubai',
      currency: 'AED',
      workingDays: ['mon', 'tue', 'wed', 'thu', 'fri'],
      workdayStart: '07:00',
      workdayEnd: '19:00',
    });
    expect(DEFAULT_RULES.documents.weightTolerance).toEqual({ percent: 0.5, absoluteKg: 5 });
    expect(DEFAULT_RULES.documents.nameMatch).toEqual({ matchAt: 0.92, warnAt: 0.75 });
    expect(DEFAULT_RULES.pricing).toMatchObject({
      defaultMarkupPercent: 14,
      minimumMarginPercent: 10,
      roundSellTo: 1,
      quoteValidityDays: 7,
      airVolumetricDivisor: 6000,
    });
    expect(DEFAULT_RULES.invoices).toMatchObject({
      vatRatePercent: 5,
      arithmeticToleranceMinor: 100,
      invoiceBatchTime: '16:00',
      flagDifferencesAboveMinor: 5000,
      unbilledMinimumMinor: 5000,
    });
    expect(DEFAULT_RULES.invoices.fx.rates).toEqual({ USD: 3.6725 });
    expect(DEFAULT_RULES.approvals.limits.send_quote).toEqual({
      staffMaxMinor: 5_000_000,
      managerMaxMinor: 20_000_000,
    });
    expect(DEFAULT_RULES.approvals.limits.submit_tender).toEqual({ requiredRole: 'manager' });
    expect(DEFAULT_RULES.approvals.expiryHours).toEqual({
      send_quote: 72,
      send_chase: 48,
      send_followup: 72,
      default: 168,
    });
    expect(DEFAULT_RULES.brief).toMatchObject({ time: '07:30', channel: 'whatsapp', weeklyReportDay: 'mon' });
    expect(DEFAULT_RULES.collections.cadenceDaysOverdue).toEqual([3, 10, 20]);
    expect(DEFAULT_RULES.dataRetention).toEqual({ aiCallInputsDays: 90, rawEmailDays: 730 });
  });

  it('keeps every approval policy off and locked by default (D7)', () => {
    expect(Object.values(DEFAULT_RULES.approvals.policies).every((v) => v === false)).toBe(true);
  });

  it('has default minutes for every task action', () => {
    expect(Object.keys(DEFAULT_RULES.timeSaved.minutesPerTask).sort()).toEqual([...TASK_ACTIONS].sort());
    expect(DEFAULT_MINUTES_PER_TASK['quote.drafted']).toBe(12);
  });

  it('merges partial settings with defaults', () => {
    const result = parseRules({
      pricing: { defaultMarkupPercent: 18 },
      timeSaved: { minutesPerTask: { 'quote.drafted': 15 } },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rules.pricing.defaultMarkupPercent).toBe(18);
    expect(result.rules.pricing.minimumMarginPercent).toBe(10);
    expect(result.rules.timeSaved.minutesPerTask['quote.drafted']).toBe(15);
    expect(result.rules.timeSaved.minutesPerTask['invoice.checked']).toBe(5);
  });

  it.each([
    [{ pricing: { defaultMarkupPercent: -1 } }, 'pricing.defaultMarkupPercent'],
    [{ general: { workingDays: ['mon', 'funday'] } }, 'general.workingDays.1'],
    [{ general: { workingDays: [] } }, 'general.workingDays'],
    [{ general: { timezone: 'Mars/Olympus' } }, 'general.timezone'],
    [{ general: { workdayStart: '25:00' } }, 'general.workdayStart'],
    [{ general: { workdayStart: '19:00', workdayEnd: '07:00' } }, 'general.workdayEnd'],
    [{ pricing: { roundSellTo: 3 } }, 'pricing.roundSellTo'],
    [{ documents: { nameMatch: { matchAt: 0.7, warnAt: 0.8 } } }, 'documents.nameMatch.warnAt'],
    [
      { approvals: { limits: { send_quote: { staffMaxMinor: 30_000_000, managerMaxMinor: 20_000_000 } } } },
      'approvals.limits.send_quote.staffMaxMinor',
    ],
    [{ approvals: { policies: { autoPostCleanInvoices: true } } }, 'approvals.policies.allowPolicyApprovals'],
    [{ collections: { cadenceDaysOverdue: [10, 3] } }, 'collections.cadenceDaysOverdue'],
    [{ invoices: { flagDifferencesAboveMinor: 12.5 } }, 'invoices.flagDifferencesAboveMinor'],
    [{ operator: { whatsappSupportNumber: '0501234567' } }, 'operator.whatsappSupportNumber'],
    [{ pricing: { defaultMarkupPrcent: 5 } }, 'pricing.defaultMarkupPrcent'],
    [{ pricng: { defaultMarkupPercent: 5 } }, 'pricng'],
  ])('rejects %j with a field error at %s', (input, path) => {
    const result = parseRules(input);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.map((e) => e.path)).toContain(path);
    expect(result.errors.every((e) => e.message.length > 0)).toBe(true);
  });

  it('allows policies only after the operator switch', () => {
    const result = parseRules({
      approvals: { policies: { allowPolicyApprovals: true, autoPostCleanInvoices: true } },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(policyOn(result.rules, 'autoPostCleanInvoices')).toBe(true);
    expect(policyOn(result.rules, 'autoSendRoutineChases')).toBe(false);
    expect(policyOn(DEFAULT_RULES, 'autoPostCleanInvoices')).toBe(false);
  });
});

describe('requirement templates (03 §8, D26)', () => {
  it('generates the 7 KCS-10318 requirements for an insured sea import that needs a CoO, which we booked', () => {
    const rows = AE_REQUIREMENT_TEMPLATES.filter(
      (t) =>
        t.mode === 'sea' &&
        t.direction === 'import' &&
        t.addedAtStage === null &&
        ['always', 'insured', 'requires_certificate_of_origin', 'we_booked_main_freight'].includes(
          t.condition,
        ),
    );
    expect(rows.map((r) => r.docType).sort()).toEqual(
      [
        'arrival_notice',
        'bill_of_lading',
        'booking_confirmation',
        'certificate_of_origin',
        'commercial_invoice',
        'insurance_certificate',
        'packing_list',
      ].sort(),
    );
    expect(rows.find((r) => r.docType === 'commercial_invoice')?.due).toEqual({
      anchor: 'eta',
      offsetHours: -72,
    });
  });

  it('adds the delivery order only at the arrived stage', () => {
    const dO = AE_REQUIREMENT_TEMPLATES.find(
      (t) => t.mode === 'sea' && t.direction === 'import' && t.docType === 'delivery_order',
    );
    expect(dO?.addedAtStage).toBe('arrived');
    expect(dO?.due).toEqual({ anchor: 'ata', offsetHours: 24 });
  });

  it('marks the road export declaration as missing-able customs paperwork (KCS-10291)', () => {
    const road = AE_REQUIREMENT_TEMPLATES.filter((t) => t.mode === 'road' && t.direction === 'export');
    expect(road.map((r) => r.docType)).toEqual([
      'commercial_invoice',
      'packing_list',
      'certificate_of_origin',
      'road_consignment_note',
      'export_declaration',
    ]);
  });

  it('only uses valid stages and has templates for every mode and direction', () => {
    for (const mode of ['sea', 'air', 'road'] as const) {
      for (const direction of ['import', 'export'] as const) {
        expect(AE_REQUIREMENT_TEMPLATES.some((t) => t.mode === mode && t.direction === direction)).toBe(true);
      }
    }
  });
});

describe('diffSettings', () => {
  it('lists only changed leaf paths', () => {
    const before = DEFAULT_RULES;
    const after = {
      ...before,
      pricing: { ...before.pricing, defaultMarkupPercent: 16 },
      brief: { ...before.brief, days: ['mon'] },
    };
    expect(diffSettings(before, after)).toEqual([
      { path: 'brief.days', before: ['mon', 'tue', 'wed', 'thu', 'fri'], after: ['mon'] },
      { path: 'pricing.defaultMarkupPercent', before: 14, after: 16 },
    ]);
    expect(diffSettings(before, before)).toEqual([]);
  });

  it('reports added and removed keys', () => {
    expect(diffSettings({ a: 1 }, { b: 2 })).toEqual([
      { path: 'a', before: 1, after: undefined },
      { path: 'b', before: undefined, after: 2 },
    ]);
  });

  it('identifies operator-only paths', () => {
    expect(isOperatorOnlyPath('approvals.policies.autoPostCleanInvoices')).toBe(true);
    expect(isOperatorOnlyPath('invoices.fx.rates')).toBe(true);
    expect(isOperatorOnlyPath('operator')).toBe(true);
    expect(isOperatorOnlyPath('approvals.limits.send_quote')).toBe(false);
    expect(isOperatorOnlyPath('pricing.defaultMarkupPercent')).toBe(false);
  });
});

describe('settings that cannot take effect in this version (B90)', () => {
  it.each([
    [{ display: { bilingualDrafts: true } }, 'display.bilingualDrafts'],
    [{ concierge: { regularRoutesInstantPrice: true } }, 'concierge.regularRoutesInstantPrice'],
    [
      { approvals: { policies: { allowPolicyApprovals: true, 'concierge.instantPrices': true } } },
      'approvals.policies.concierge.instantPrices',
    ],
  ])('%j: read as off, refused when switched on', (settings, path) => {
    const parsed = parseRules(settings);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.rules.display.bilingualDrafts).toBe(false);
      expect(parsed.rules.concierge.regularRoutesInstantPrice).toBe(false);
      expect(parsed.rules.approvals.policies['concierge.instantPrices']).toBe(false);
    }
    expect(unavailableSettingsIn(settings).map((e) => e.path)).toEqual([path]);
  });
});

describe('debugLoggingActive (07 §2.2)', () => {
  const now = new Date('2026-10-27T08:00:00Z');
  const at = (debugLogging: boolean, until: string | null) => ({
    ...DEFAULT_RULES,
    operator: { ...DEFAULT_RULES.operator, debugLogging, debugLoggingUntil: until },
  });
  it.each([
    [true, '2026-10-27T20:00:00.000Z', true],
    [true, '2026-10-27T07:59:00.000Z', false],
    // Never longer than a day, whatever was stored.
    [true, '2026-10-29T08:00:00.000Z', false],
    [true, null, false],
    [false, '2026-10-27T20:00:00.000Z', false],
  ] as const)('on %s until %s → %s', (on, until, active) =>
    expect(debugLoggingActive(at(on, until), now)).toBe(active),
  );
});

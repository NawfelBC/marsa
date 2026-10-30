import { describe, expect, it } from 'vitest';
import { setupSteps, type SetupFacts } from './steps';

const fresh: SetupFacts = {
  mailboxesConnected: 0,
  activeRateSheets: 0,
  pricesQuotes: true,
  marginRules: 0,
  hiredCrew: 9,
  goldenPassed: 0,
  isDemo: false,
  activeUsers: 2,
  signedInUsers: 1,
  crewActive: 0,
  pastEmails: { imported: false, rates: 0, days: 90 },
};

describe('onboarding checklist', () => {
  it('a new company has everything to do, and no margin rule is flagged (02 §3.6 edge case 16)', () => {
    const steps = setupSteps(fresh);
    expect(steps.map((s) => s.id)).toEqual([
      'mailbox',
      'rates',
      'history',
      'rules',
      'golden',
      'team',
      'live',
    ]);
    expect(steps.find((s) => s.id === 'history')!.title).toBe('Past emails imported (90 days)');
    expect(steps.every((s) => !s.done)).toBe(true);
    expect(steps.find((s) => s.id === 'rules')!.detail).toBe(
      'No margin rule yet: quotes use the default margin',
    );
  });

  it('the demo company is set up', () => {
    const steps = setupSteps({
      ...fresh,
      mailboxesConnected: 3,
      activeRateSheets: 3,
      marginRules: 8,
      isDemo: true,
      activeUsers: 6,
      signedInUsers: 6,
      crewActive: 9,
      pastEmails: { imported: true, rates: 41, days: 90 },
    });
    expect(steps.every((s) => s.done)).toBe(true);
    expect(steps.find((s) => s.id === 'history')!.detail).toBe('41 rates found in your past emails');
    expect(steps.find((s) => s.id === 'golden')!.detail).toBe('Not needed for the demo company');
  });

  it('without the Pricing Officer there are no rate sheet steps', () => {
    expect(setupSteps({ ...fresh, pricesQuotes: false }).map((s) => s.id)).toEqual([
      'mailbox',
      'golden',
      'team',
      'live',
    ]);
  });

  it('a one-person company has trained its team once that person signed in', () => {
    expect(
      setupSteps({ ...fresh, activeUsers: 1, signedInUsers: 1 }).find((s) => s.id === 'team')!.done,
    ).toBe(true);
  });

  it('counts what is left', () => {
    const golden = setupSteps({ ...fresh, goldenPassed: 4 }).find((s) => s.id === 'golden')!;
    expect(golden).toMatchObject({ done: false, detail: '4 of 9 crew members passed on your own examples' });
  });
});

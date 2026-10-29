import { DEFAULT_RULES } from '@marsa/core/rules';
import { clocksFromFacts, type StoredMilestone } from '@marsa/core/tracking';
import { describe, expect, it } from 'vitest';
import { buildDemoDataset } from './build';
import { DEMO_DEMURRAGE_PER_DAY_AED, FREE_TIME_DAYS_LEFT } from './tracking';

// The demo's tracking facts give the free-time story through the real engine: one container two days
// from the end of its free time with the rate known, one with free time unknown (FEATURES-WOW §6).

const NOW = new Date('2026-10-27T05:46:00Z'); // Tue 27 Oct 09:46 Dubai, the canonical anchor
const TZ = 'Asia/Dubai';
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
const minutes = (o: unknown) => (o as { minutes: number }).minutes;

const data = buildDemoDataset();
const tracked = data.shipments.filter((s) => s.milestones?.length);

function clocks(ref: string) {
  const s = data.shipments.find((x) => x.ref === ref)!;
  const milestones: StoredMilestone[] = s.milestones!.map((m) => ({
    kind: m.kind,
    classifier: m.classifier,
    at: at(minutes(m.at)),
    dateOnly: false,
    source: m.source,
    locationCode: m.location[0],
    locationName: m.location[1],
    containerNumber: m.container ?? null,
    vessel: null,
    voyage: null,
    flight: null,
    evidence: { quote: m.quote },
    receivedAt: at(minutes(m.received)),
  }));
  const notice = [...s.requirements.map((r) => r.document), ...s.otherDocuments].find(
    (d) => d?.docType === 'arrival_notice' && d.extraction,
  )?.extraction as
    { freeTimeDays: { value: number }; charges: Array<Record<string, { value: unknown }>> } | undefined;
  return clocksFromFacts({
    containers: s.containers.map((c) => c.number),
    customerId: null,
    carrierId: null,
    milestones,
    destination: { code: s.destination[0], name: s.destination[1] },
    notice: notice
      ? {
          freeTimeDays: notice.freeTimeDays.value,
          charges: notice.charges.map((c) => ({
            description: c.description!.value as string,
            amount: c.amount!.value as number,
            currency: c.currency!.value as string,
          })),
        }
      : null,
    tracking: DEFAULT_RULES.tracking,
    now: NOW,
    timeZone: TZ,
  }).filter((c) => c.kind === 'demurrage');
}

describe('demo tracking', () => {
  it('every milestone quotes words its own email carries', () => {
    expect(tracked.length).toBeGreaterThanOrEqual(4);
    for (const s of tracked)
      for (const m of s.milestones!) {
        const mail = s.messages.find((x) => x.key === m.message);
        expect(mail?.bodyText).toContain(m.quote);
        expect(minutes(m.received)).toBeGreaterThanOrEqual(minutes(m.at));
        expect(minutes(m.received)).toBeLessThan(0);
      }
  });

  it('one container two days from the end of its free time, the per-day rate from the notice', () => {
    const ending = tracked.find((s) => s.freeTimeAlerts?.some((a) => a.threshold === 3))!;
    for (const c of clocks(ending.ref)) {
      expect(c).toMatchObject({ status: 'running', daysLeft: FREE_TIME_DAYS_LEFT, daysOver: 0 });
      expect(c.freeDays?.source).toBe('arrival_notice');
      expect(c.rate).toMatchObject({ amountMinor: DEMO_DEMURRAGE_PER_DAY_AED * 100, currency: 'AED' });
    }
    expect(ending.freeTimeAlerts?.every((a) => a.threshold === 3)).toBe(true);
  });

  it('one discharged import with no free days known: unknown, never assumed', () => {
    const unknown = tracked.find((s) => s.freeTimeAlerts?.some((a) => a.threshold === -1))!;
    for (const c of clocks(unknown.ref)) expect(c).toMatchObject({ status: 'unknown', daysLeft: null });
    expect(unknown.freeTimeAlerts?.every((a) => a.threshold === -1)).toBe(true);
  });
});

import { DEFAULT_RULES } from '@marsa/core/rules';
import type { StoredMilestone } from '@marsa/core/tracking';
import { describe, expect, it } from 'vitest';
import { latestMilestone, shipmentFacts, statusReply, trackingFacts } from './facts';

const TZ = 'Asia/Dubai';
const m = (over: Partial<StoredMilestone>): StoredMilestone => ({
  kind: 'departed',
  classifier: 'actual',
  at: new Date('2026-10-21T10:00:00Z'),
  dateOnly: false,
  source: 'carrier_email',
  locationCode: 'CNNGB',
  locationName: 'Ningbo',
  containerNumber: null,
  vessel: null,
  voyage: null,
  flight: null,
  evidence: { quote: 'x' },
  receivedAt: new Date('2026-10-25T06:00:00Z'),
  ...over,
});
const shipment = {
  id: 's1',
  ref: 'KCS-10318',
  originName: 'Ningbo',
  destinationName: 'Jebel Ali',
  mode: 'sea_fcl',
  stage: 'in_transit',
  eta: new Date('2026-10-29T12:00:00Z'),
  ata: null,
  lastEvent: null,
  missingFromCustomer: [],
};

describe('"where is my shipment" facts (FEATURES-WOW §6.2)', () => {
  it('names the milestone, its source and its age', () => {
    expect(
      trackingFacts(m({}), shipment.eta, new Date('2026-10-26T06:00:00Z'), DEFAULT_RULES.tracking, 'en', TZ),
    ).toEqual({
      tracking: 'Departed Ningbo on Wednesday 21 October (from the carrier email, 24 h ago)',
    });
  });

  it('says so when the data is older than 48 h at sea or 12 h near arrival', () => {
    const atSea = trackingFacts(
      m({}),
      new Date('2026-11-10T00:00:00Z'),
      new Date('2026-10-28T06:00:00Z'),
      DEFAULT_RULES.tracking,
      'en',
      TZ,
    );
    expect(atSea.trackingStale).toBe(
      'That is our latest update; we are checking with the carrier for a newer one.',
    );
    const near = trackingFacts(
      m({}),
      new Date('2026-10-26T20:00:00Z'),
      new Date('2026-10-25T20:00:00Z'),
      DEFAULT_RULES.tracking,
      'en',
      TZ,
    );
    expect(near.trackingStale).toBeDefined();
    const fresh = trackingFacts(
      m({}),
      new Date('2026-10-26T20:00:00Z'),
      new Date('2026-10-25T16:00:00Z'),
      DEFAULT_RULES.tracking,
      'en',
      TZ,
    );
    expect(fresh.trackingStale).toBeUndefined();
  });

  it('prefers what happened over an estimate, the newest first', () => {
    const est = m({ kind: 'arrived', classifier: 'estimated', at: new Date('2026-10-29T12:00:00Z') });
    const dep = m({});
    expect(latestMilestone([est, dep])).toBe(dep);
    expect(latestMilestone([est])).toBe(est);
    expect(latestMilestone([])).toBeNull();
  });

  it('a shipment without a milestone reads exactly as before (no tracking key at all)', () => {
    const facts = shipmentFacts(shipment, 'en', TZ, {
      milestones: [],
      now: new Date(),
      rules: DEFAULT_RULES.tracking,
    });
    expect('tracking' in facts).toBe(false);
  });

  it('the code-written status reply carries the line, and the note when stale', () => {
    const facts = shipmentFacts(shipment, 'en', TZ, {
      milestones: [m({})],
      now: new Date('2026-10-28T06:00:00Z'),
      rules: DEFAULT_RULES.tracking,
    });
    expect(statusReply(facts, 'en')).toBe(
      'KCS-10318 (Ningbo → Jebel Ali): in transit. Departed Ningbo on Wednesday 21 October (from the carrier email, 3 days ago). ETA Thursday 29 October. That is our latest update; we are checking with the carrier for a newer one.',
    );
  });
});

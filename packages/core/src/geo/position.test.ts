import { describe, expect, it } from 'vitest';
import type { StoredMilestone } from '../tracking/milestones';
import { clusterLanes, mapPosition } from './position';

const TZ = 'Asia/Dubai';
const now = new Date('2026-10-27T05:46:00Z');
const base = {
  milestones: [] as StoredMilestone[],
  etd: new Date('2026-10-21T00:00:00Z'),
  eta: new Date('2026-10-29T00:00:00Z'),
  atd: null,
  ata: null,
  originName: 'Ningbo',
  destinationName: 'Jebel Ali',
  now,
  timeZone: TZ,
};
const departed: StoredMilestone = {
  kind: 'departed',
  classifier: 'actual',
  at: new Date('2026-10-21T06:00:00Z'),
  dateOnly: false,
  source: 'carrier_email',
  locationCode: 'CNNGB',
  locationName: 'Ningbo',
  containerNumber: null,
  vessel: null,
  voyage: null,
  flight: null,
  evidence: { quote: 'x' },
  receivedAt: new Date('2026-10-21T07:00:00Z'),
};

describe('map position: latest milestone, else the schedule, always labelled', () => {
  it('a departure milestone with the schedule estimate between', () => {
    const p = mapPosition({ ...base, milestones: [departed], atd: departed.at });
    expect(p.kind).toBe('estimate');
    expect(p.label).toBe('Departed Ningbo 21 Oct · estimated position');
    expect(p.progress).toBeCloseTo(
      (now.getTime() - departed.at.getTime()) / (base.eta.getTime() - departed.at.getTime()),
    );
  });

  it('arrived: at the end, with the time and the source', () => {
    const arrived = {
      ...departed,
      kind: 'arrived' as const,
      at: new Date('2026-10-27T05:40:00Z'),
      locationName: 'Jebel Ali',
    };
    expect(mapPosition({ ...base, milestones: [departed, arrived] })).toEqual({
      kind: 'arrived',
      progress: 1,
      label: 'Arrived Jebel Ali 09:40 · from the carrier email',
    });
  });

  it('not departed yet; no data at all; a live position wins', () => {
    expect(
      mapPosition({ ...base, etd: new Date('2026-10-30T00:00:00Z'), eta: new Date('2026-11-05T00:00:00Z') }),
    ).toMatchObject({
      kind: 'planned',
      progress: 0,
      label: 'Not departed · ETD 30 Oct',
    });
    expect(mapPosition({ ...base, etd: null, eta: null })).toMatchObject({ kind: 'unknown', progress: null });
    expect(
      mapPosition({ ...base, live: { progress: 0.4, at: new Date(now.getTime() - 12 * 60_000) } }),
    ).toEqual({
      kind: 'live',
      progress: 0.4,
      label: 'live · 12 min ago',
    });
  });
});

describe('lane clustering above 60 shipments', () => {
  it('groups by lane and mode family, biggest lane first', () => {
    const items = Array.from({ length: 61 }, (_, i) => ({
      id: String(i),
      originCode: i % 2 ? 'CNNGB' : 'AEJEA',
      destinationCode: i % 2 ? 'AEJEA' : 'INMUN',
      mode: (i % 3 === 0 ? 'sea_lcl' : 'sea_fcl') as 'sea_fcl' | 'sea_lcl',
    }));
    const c = clusterLanes(items);
    expect(c.clustered).toBe(true);
    expect(c.lanes.map((l) => [l.key, l.items.length])).toEqual([
      ['AEJEA>INMUN>sea', 31],
      ['CNNGB>AEJEA>sea', 30],
    ]);
    expect(clusterLanes(items.slice(0, 60)).clustered).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { fakeVesselPositions } from './vessel-position';

describe('vessel positions (interface and fake only)', () => {
  it('answers for a known vessel, null otherwise', async () => {
    const at = new Date('2026-10-27T05:34:00Z');
    const p = fakeVesselPositions({ 'MSC AURORA': { lat: 12.1, lon: 61.4, at } });
    expect(await p.positionOf({ vessel: 'msc aurora' })).toEqual({ lat: 12.1, lon: 61.4, at });
    expect(await p.positionOf({ vessel: 'UNKNOWN' })).toBeNull();
    expect(await p.positionOf({ vessel: null })).toBeNull();
  });
});

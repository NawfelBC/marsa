// Live ship positions (FEATURES-WOW §5): later and optional. Ships broadcast their position over radio
// (AIS) and feeds such as aisstream.io exist, but they do not allow browser connections, so a real
// provider would run server-side. Only the interface and a fake exist now: no keys, no sign-ups. When a
// provider exists, its position overrides the schedule estimate and the map says "live · 12 min ago".

export interface VesselQuery {
  vessel: string | null;
  imo?: string | null;
  mmsi?: string | null;
}

export interface VesselPosition {
  lat: number;
  lon: number;
  at: Date;
}

export interface VesselPositionProvider {
  readonly name: string;
  /** The latest known position, or null when the vessel is unknown to the provider. */
  positionOf(query: VesselQuery): Promise<VesselPosition | null>;
}

/** The tests' provider: fixed positions by vessel name. */
export function fakeVesselPositions(positions: Record<string, VesselPosition>): VesselPositionProvider {
  return {
    name: 'fake',
    positionOf: async (q) => (q.vessel ? (positions[q.vessel.toUpperCase()] ?? null) : null),
  };
}

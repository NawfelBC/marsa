// Freight terms explained in plain words (M15): shown as tooltips wherever a pricing manager may meet
// them, because not every user of a forwarder knows them.

export const FREIGHT_TERMS = {
  allIn: 'Every charge in one price: freight, surcharges and the local charges.',
  freight: 'The base price for carrying the cargo by sea, air or road, before surcharges.',
  surcharge: 'A charge added to the freight: fuel (BAF), dangerous goods, war risk and others.',
  localCharges:
    'Charges at the ports or airports at each end, apart from the freight: THC, documents, handling.',
  thc: 'Terminal handling charge: what the port terminal charges to move a container on or off the ship.',
  baf: 'Bunker adjustment factor: the fuel surcharge on sea freight.',
  freeDays:
    'Days a container can stay at the port or with the customer before demurrage and detention start.',
  demurrage: 'Charged by the shipping line when a full container stays in the port after its free days.',
  detention: 'Charged when the customer keeps the line’s container outside the port after its free days.',
  transshipment:
    'The cargo changes ship or plane at a port on the way, for example Salalah, Jeddah or Hong Kong.',
  truckingLeg:
    'Road transport between ports, for example Khor Fakkan to Jebel Ali when the ship cannot reach Jebel Ali.',
  dg: 'Dangerous goods: cargo with a UN number and a hazard class, accepted only by some carriers and vessels.',
  nvocc:
    'A company that sells space on shipping lines’ ships under its own bill of lading, without owning ships.',
  warRisk:
    'A surcharge carriers add on routes through conflict areas, such as the Gulf since the Hormuz closure.',
  validity: 'The last day the supplier’s price holds. Our quote can’t be valid longer.',
  passThrough: 'Charged to the customer exactly as the carrier charges it, with no margin added on top.',
  advisory:
    'A carrier’s notice of a change: a new surcharge, a port switched, bookings stopped, free time or schedules changed.',
} as const;

export type FreightTerm = keyof typeof FREIGHT_TERMS;

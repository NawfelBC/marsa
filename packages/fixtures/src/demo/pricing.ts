import type { Mode, ShipmentDirection, VatCategory } from '@marsa/core/enums';
import { createRng } from './rng';

// The demo tenant's prices (09 §1.5–1.6, D3): three rate sheets ("Air rates, October v3" with 214 routes
// including the exact Q-1194 rows, "MSC FCL, Q4" with 88 routes expiring at anchor + 6 days, "Gulf
// trucking tariff" with 36 routes and no expiry), about 40 local charges (AEDXB air export has exactly the
// AED 350 origin handling row), and the margin rules (default 14%, floor 10%, 7 customer rules).
// Dates are day offsets from the anchor date; amounts are minor units.

export interface SeedRateBreak {
  minQty: number;
  priceMinor: number;
}

export interface SeedSurcharge {
  code: string;
  name: string;
  basis: 'per_kg' | 'per_container' | 'per_shipment' | 'percent_of_freight' | 'per_cbm' | 'per_wm';
  amountMinor: number;
  percent?: number;
  currency: string;
}

export interface SeedRate {
  originCode: string;
  destinationCode: string;
  viaCode: string | null;
  /** Organization key of the carrier. */
  carrier: string;
  service: string;
  routing: string | null;
  transitDays: number;
  unit: 'per_kg' | 'per_cbm' | 'per_wm' | 'per_20' | 'per_40' | 'per_40hc' | 'per_shipment';
  breaks: SeedRateBreak[];
  minChargeMinor: number | null;
  currency: string;
  surcharges: SeedSurcharge[];
  notes?: string;
}

export interface SeedRateSheet {
  key: string;
  name: string;
  mode: Mode;
  direction: ShipmentDirection | null;
  currency: string;
  /** Organization key of the carrier when the sheet is one carrier's. */
  carrier: string | null;
  validFromDay: number;
  /** Null: no expiry (the sheet), with the rates valid for ten years. */
  validToDay: number | null;
  routeCount: number;
  rates: SeedRate[];
}

export interface SeedLocalCharge {
  locationCode: string;
  mode: Mode;
  direction: ShipmentDirection;
  code: string;
  name: string;
  basis: 'per_shipment' | 'per_container' | 'per_kg' | 'per_cbm' | 'per_document';
  amountMinor: number;
  minChargeMinor?: number;
  amountByContainer?: Record<string, number>;
  currency: string;
  vatCategory: VatCategory;
}

export interface SeedMarginRule {
  scope: 'default' | 'mode' | 'customer' | 'lane';
  /** Organization key for a customer rule. */
  customer: string | null;
  mode: Mode | null;
  markupPercent: number;
  floorPercent: number | null;
  priority: number;
}

const FSC = (aed: number): SeedSurcharge => ({
  code: 'FSC',
  name: 'Fuel surcharge',
  basis: 'per_kg',
  amountMinor: Math.round(aed * 100),
  currency: 'AED',
});
const SSC = (aed: number): SeedSurcharge => ({
  code: 'SSC',
  name: 'Security surcharge',
  basis: 'per_kg',
  amountMinor: Math.round(aed * 100),
  currency: 'AED',
});
const AIR_SURCHARGES = [FSC(1.85), SSC(0.45)];
const aed = (v: number) => Math.round(v * 100);

/** The two Q-1194 rows, exactly as 09 §1.5 lists them (D3). */
export const Q1194_RATES: SeedRate[] = [
  {
    originCode: 'AEDXB',
    destinationCode: 'DEFRA',
    viaCode: null,
    carrier: 'lufthansa',
    service: 'direct',
    routing: 'direct',
    transitDays: 1,
    unit: 'per_kg',
    breaks: [
      { minQty: 0, priceMinor: 1580 },
      { minQty: 45, priceMinor: 1240 },
      { minQty: 100, priceMinor: 1060 },
      { minQty: 300, priceMinor: 920 },
      { minQty: 500, priceMinor: 890 },
      { minQty: 1000, priceMinor: 840 },
    ],
    minChargeMinor: aed(350),
    currency: 'AED',
    surcharges: AIR_SURCHARGES,
  },
  {
    originCode: 'AEDXB',
    destinationCode: 'DEFRA',
    viaCode: 'QADOH',
    carrier: 'qatar',
    service: 'transshipment',
    routing: 'via Doha',
    transitDays: 2,
    unit: 'per_kg',
    breaks: [
      { minQty: 0, priceMinor: 1390 },
      { minQty: 45, priceMinor: 1080 },
      { minQty: 100, priceMinor: 890 },
      { minQty: 300, priceMinor: 760 },
      { minQty: 500, priceMinor: 735 },
      { minQty: 1000, priceMinor: 695 },
    ],
    minChargeMinor: aed(300),
    currency: 'AED',
    surcharges: AIR_SURCHARGES,
  },
];

// Airports by distance band from Dubai (the +300 kg rate grows with distance). DEFRA is Q-1194's alone.
const AIRPORTS: Array<[string, number]> = [
  ['GBLHR', 3],
  ['FRCDG', 3],
  ['NLAMS', 3],
  ['ITMXP', 3],
  ['ESMAD', 3],
  ['TRIST', 2],
  ['CHZRH', 3],
  ['ATVIE', 3],
  ['BEBRU', 3],
  ['DKCPH', 3],
  ['SEARN', 3],
  ['PLWAW', 3],
  ['CZPRG', 3],
  ['GRATH', 2],
  ['USJFK', 5],
  ['USORD', 5],
  ['USLAX', 5],
  ['USMIA', 5],
  ['CAYYZ', 5],
  ['BRGRU', 5],
  ['INBOM', 1],
  ['INDEL', 1],
  ['INMAA', 1],
  ['INBLR', 1],
  ['INCCU', 2],
  ['PKKHI', 1],
  ['PKLHE', 1],
  ['BDDAC', 2],
  ['LKCMB', 2],
  ['NPKTM', 2],
  ['SGSIN', 3],
  ['THBKK', 2],
  ['MYKUL', 3],
  ['IDCGK', 3],
  ['PHMNL', 3],
  ['HKHKG', 3],
  ['CNPVG', 3],
  ['CNPEK', 3],
  ['CNCAN', 3],
  ['CNSZX', 3],
  ['KRICN', 4],
  ['JPNRT', 4],
  ['AUSYD', 5],
  ['AUMEL', 5],
  ['ZAJNB', 3],
  ['KENBO', 2],
  ['ETADD', 2],
  ['NGLOS', 4],
  ['EGCAI', 2],
  ['MACMN', 4],
  ['KZALA', 2],
  ['UZTAS', 2],
  ['AZGYD', 2],
  ['GETBS', 2],
  ['BHBAH', 1],
  ['KWKWI', 1],
  ['OMMCT', 1],
  ['SARUH', 1],
  ['SAJED', 1],
  ['SADMM', 1],
  ['JOAMM', 1],
  ['LBBEY', 1],
];
const BAND_PRICE = [0, 4.2, 6.1, 8.4, 11.6, 14.9];
const AIR_CARRIERS = ['emirates', 'qatar', 'lufthansa', 'turkish'];
const VIA: Record<string, [string, string]> = {
  qatar: ['QADOH', 'via Doha'],
  turkish: ['TRIST', 'via Istanbul'],
  lufthansa: ['DEFRA', 'via Frankfurt'],
};
// The Lufthansa row's ratios to the +300 band (09 §1.5), so every row keeps the same shape.
const RATIOS: Array<[number, number]> = [
  [0, 1.717],
  [45, 1.348],
  [100, 1.152],
  [300, 1],
  [500, 0.967],
  [1000, 0.913],
];

function airRates(): SeedRate[] {
  const rng = createRng(4401);
  const rows: SeedRate[] = [...Q1194_RATES];
  const breaks = (p300: number) =>
    RATIOS.map(([minQty, r]) => ({ minQty, priceMinor: Math.round((p300 * r) / 5) * 5 }));
  // Exports from Dubai: the home carrier direct, and a second carrier via its hub on most lanes.
  for (const [code, band] of AIRPORTS) {
    const p300 = aed(BAND_PRICE[band]! * (0.9 + rng.next() * 0.25));
    rows.push({
      originCode: 'AEDXB',
      destinationCode: code,
      viaCode: null,
      carrier: 'emirates',
      service: 'direct',
      routing: 'direct',
      transitDays: band,
      unit: 'per_kg',
      breaks: breaks(p300),
      minChargeMinor: aed(300 + band * 25),
      currency: 'AED',
      surcharges: AIR_SURCHARGES,
    });
    const second = AIR_CARRIERS[1 + (rows.length % 3)]!;
    const [via, routing] = VIA[second]!;
    if (via.endsWith(code.slice(2)) || code === via) continue;
    rows.push({
      originCode: 'AEDXB',
      destinationCode: code,
      viaCode: via,
      carrier: second,
      service: 'transshipment',
      routing,
      transitDays: band + 1,
      unit: 'per_kg',
      breaks: breaks(Math.round(p300 * 0.84)),
      minChargeMinor: aed(275 + band * 25),
      currency: 'AED',
      surcharges: AIR_SURCHARGES,
    });
  }
  // Imports into Dubai until the sheet holds 214 routes.
  for (let i = 0; rows.length < 214; i++) {
    const [code, band] = AIRPORTS[i % AIRPORTS.length]!;
    const carrier = AIR_CARRIERS[i % AIR_CARRIERS.length]!;
    rows.push({
      originCode: code,
      destinationCode: 'AEDXB',
      viaCode: null,
      carrier,
      service: 'direct',
      routing: 'direct',
      transitDays: band,
      unit: 'per_kg',
      breaks: breaks(aed(BAND_PRICE[band]! * (0.95 + rng.next() * 0.2))),
      minChargeMinor: aed(300 + band * 25),
      currency: 'AED',
      surcharges: AIR_SURCHARGES,
    });
  }
  return rows;
}

const SEA_PORTS: Array<[string, number]> = [
  ['CNSHA', 18],
  ['CNNGB', 19],
  ['CNSHK', 16],
  ['CNTAO', 21],
  ['CNTXG', 23],
  ['CNXMN', 17],
  ['KRPUS', 22],
  ['SGSIN', 12],
  ['MYPKG', 11],
  ['INNSA', 5],
  ['INMUN', 4],
  ['PKKHI', 4],
  ['LKCMB', 7],
  ['TRMER', 14],
  ['ITGOA', 17],
  ['ESVLC', 18],
  ['DEHAM', 22],
  ['NLRTM', 21],
  ['BEANR', 21],
  ['GBFXT', 23],
  ['USNYC', 30],
  ['USHOU', 34],
  ['BRSSZ', 32],
  ['ZADUR', 18],
  ['KEMBA', 12],
  ['TZDAR', 13],
  ['EGPSD', 11],
  ['SAJED', 7],
  ['SADMM', 3],
  ['OMSOH', 2],
  ['BDCGP', 15],
  ['VNSGN', 16],
  ['THLCH', 15],
  ['IDJKT', 15],
  ['PHMNL', 17],
  ['JPTYO', 24],
  ['TWKHH', 19],
  ['HKHKG', 16],
  ['GRPIR', 15],
  ['FRMRS', 18],
  ['PLGDN', 25],
  ['DJJIB', 8],
  ['MAPTM', 20],
  ['NGAPP', 26],
];

function fclRates(): SeedRate[] {
  const rng = createRng(4402);
  const rows: SeedRate[] = [];
  for (const [code, days] of SEA_PORTS) {
    for (const direction of ['import', 'export'] as const) {
      const base = Math.round((450 + days * 55) * (0.9 + rng.next() * 0.25));
      const [originCode, destinationCode] = direction === 'import' ? [code, 'AEJEA'] : ['AEJEA', code];
      // One route, three container sizes: the 40′ about 1.6 times the 20′, the high cube 5% more.
      const sizes: Array<[SeedRate['unit'], number]> = [
        ['per_20', base],
        ['per_40', Math.round(base * 1.6)],
        ['per_40hc', Math.round(base * 1.68)],
      ];
      for (const [unit, usd] of sizes) {
        rows.push({
          originCode,
          destinationCode,
          viaCode: null,
          carrier: 'msc',
          service: 'direct',
          routing: 'direct',
          transitDays: days,
          unit,
          breaks: [{ minQty: 0, priceMinor: usd * 100 }],
          minChargeMinor: null,
          currency: 'USD',
          surcharges: [
            {
              code: 'BAF',
              name: 'Bunker adjustment',
              basis: 'per_container',
              amountMinor: (unit === 'per_20' ? 120 : 220) * 100,
              currency: 'USD',
            },
          ],
        });
      }
    }
  }
  return rows;
}

const TRUCK_LANES: Array<[string, string, number, number, boolean]> = [
  // origin, destination, AED per 40′ flatbed, transit days, Saudi (Batha border)
  ['AEJEA', 'SARUH', 4800, 3, true],
  ['AEJEA', 'SADMM', 4200, 2, true],
  ['AEJEA', 'SAJED', 7600, 4, true],
  ['AEJEA', 'OMMCT', 2900, 2, false],
  ['AEJEA', 'OMSOH', 2400, 1, false],
  ['AEJEA', 'KWKWI', 6100, 3, true],
  ['AEJEA', 'BHBAH', 5200, 3, true],
  ['AEJEA', 'QADOH', 4600, 2, true],
  ['AEJEA', 'JOAMM', 9800, 5, true],
  ['AEDXB', 'SARUH', 4950, 3, true],
  ['AEDXB', 'OMMCT', 3000, 2, false],
  ['SARUH', 'AEJEA', 4600, 3, true],
];
const TRUCKS: Array<[string, number]> = [
  ['40ft flatbed', 1],
  ['40ft curtain-sider', 1.08],
  ['3-tonne pickup', 0.38],
];

function truckRates(): SeedRate[] {
  return TRUCK_LANES.flatMap(([originCode, destinationCode, price, days, saudi]) =>
    TRUCKS.map(([truck, factor]) => ({
      originCode,
      destinationCode,
      viaCode: null,
      carrier: 'al_sahra',
      service: truck,
      routing: saudi ? 'via Batha border' : 'direct',
      transitDays: days,
      unit: 'per_shipment' as const,
      breaks: [{ minQty: 0, priceMinor: aed(Math.round(price * factor)) }],
      minChargeMinor: null,
      currency: 'AED',
      surcharges: saudi
        ? [
            {
              code: 'BORDER',
              name: 'Batha border clearance',
              basis: 'per_shipment' as const,
              amountMinor: aed(450),
              currency: 'AED',
            },
          ]
        : [],
      ...(saudi ? { notes: 'Allow 1–2 days for Batha border clearance' } : {}),
    })),
  );
}

// B282: lanes live demo requests reached with no rate: LCL (Jebel Ali and Khalifa out, Shanghai and Nhava
// Sheva in), FCL out of Khalifa Port, and trucks out of Sharjah and Abu Dhabi and back from KSA. None is a
// lane of the scenarios or the Al Fajr tender (FCL into Jebel Ali and Khalifa Port).
const usd = (v: number) => Math.round(v * 100);
const LCL_LANES: Array<[string, string, number, number, string | null]> = [
  // origin, destination, USD per W/M, transit days, via
  ['AEJEA', 'INNSA', 28, 6, null],
  ['AEJEA', 'PKKHI', 32, 5, null],
  ['AEJEA', 'DEHAM', 68, 24, null],
  ['AEJEA', 'KEMBA', 55, 14, null],
  ['AEJEA', 'SADMM', 45, 4, null],
  ['AEJEA', 'OMSOH', 30, 3, null],
  ['AEJEA', 'EGSOK', 62, 16, 'SAJED'],
  ['AEKHL', 'SADMM', 48, 5, null],
  ['AEKHL', 'INNSA', 30, 7, null],
  ['CNSHA', 'AEJEA', 38, 20, null],
  ['CNNGB', 'AEJEA', 40, 21, null],
  ['INNSA', 'AEJEA', 30, 6, null],
];

function lclRates(): SeedRate[] {
  return LCL_LANES.map(([originCode, destinationCode, price, days, via]) => ({
    originCode,
    destinationCode,
    viaCode: via,
    carrier: 'sp_blueharbour',
    service: via ? 'transshipment' : 'direct',
    routing: via ? `via ${via}` : null,
    transitDays: days,
    unit: 'per_wm' as const,
    breaks: [{ minQty: 0, priceMinor: usd(price) }],
    minChargeMinor: usd(price),
    currency: 'USD',
    surcharges: [],
  }));
}

const KHALIFA_FCL: Array<[string, number, number, number]> = [
  // destination, USD per 20′, per 40′, transit days (40HC as the 40′ plus 50)
  ['INMUN', 520, 780, 6],
  ['INNSA', 540, 810, 7],
  ['SADMM', 610, 920, 4],
  ['PKKHI', 560, 840, 5],
  ['OMSOH', 380, 560, 2],
];

function khalifaFclRates(): SeedRate[] {
  return KHALIFA_FCL.flatMap(([destinationCode, twenty, forty, days]) =>
    (
      [
        ['per_20', twenty],
        ['per_40', forty],
        ['per_40hc', forty + 50],
      ] as const
    ).map(([unit, price]) => ({
      originCode: 'AEKHL',
      destinationCode,
      viaCode: null,
      carrier: 'sp_meridian',
      service: 'direct',
      routing: null,
      transitDays: days,
      unit,
      breaks: [{ minQty: 0, priceMinor: usd(price) }],
      minChargeMinor: null,
      currency: 'USD',
      surcharges: [],
    })),
  );
}

const MORE_TRUCK_LANES: Array<[string, string, number, number, boolean]> = [
  ['AESHJ', 'QADOH', 4700, 2, true],
  ['AESHJ', 'OMMCT', 2800, 2, false],
  ['AESHJ', 'SARUH', 4900, 3, true],
  ['AEKHL', 'KWKWI', 6300, 3, true],
  ['AEKHL', 'SADMM', 4100, 2, true],
  ['AEKHL', 'QADOH', 4300, 2, true],
  ['SARUH', 'AEDXB', 4650, 3, true],
  ['SADMM', 'AEJEA', 4000, 2, true],
];

function moreTruckRates(): SeedRate[] {
  return MORE_TRUCK_LANES.flatMap(([originCode, destinationCode, price, days, saudi]) =>
    TRUCKS.map(([truck, factor]) => ({
      originCode,
      destinationCode,
      viaCode: null,
      carrier: 'sp_hattaridge',
      service: truck,
      routing: saudi ? 'via the border post' : 'direct',
      transitDays: days,
      unit: 'per_shipment' as const,
      breaks: [{ minQty: 0, priceMinor: aed(Math.round(price * factor)) }],
      minChargeMinor: null,
      currency: 'AED',
      surcharges: [],
      ...(saudi ? { notes: 'Allow 1–2 days at the border' } : {}),
    })),
  );
}

export const DEMO_RATE_SHEETS: SeedRateSheet[] = [
  {
    key: 'air_oct_v3',
    name: 'Air rates, October v3',
    mode: 'air',
    direction: null,
    currency: 'AED',
    carrier: null,
    validFromDay: -26,
    validToDay: 4,
    routeCount: 214,
    rates: airRates(),
  },
  {
    key: 'msc_fcl_q4',
    name: 'MSC FCL, Q4',
    mode: 'sea_fcl',
    direction: null,
    currency: 'USD',
    carrier: 'msc',
    validFromDay: -26,
    validToDay: 6,
    routeCount: 88,
    rates: fclRates(),
  },
  {
    key: 'gulf_trucking',
    name: 'Gulf trucking tariff',
    mode: 'road',
    direction: 'export',
    currency: 'AED',
    carrier: 'al_sahra',
    validFromDay: -200,
    validToDay: null,
    routeCount: 36,
    rates: truckRates(),
  },
  // B282.
  {
    key: 'lcl_q4',
    name: 'Blue Harbour LCL, Q4',
    mode: 'sea_lcl',
    direction: null,
    currency: 'USD',
    carrier: 'sp_blueharbour',
    validFromDay: -14,
    validToDay: 76,
    routeCount: LCL_LANES.length,
    rates: lclRates(),
  },
  {
    key: 'khalifa_fcl_q4',
    name: 'Meridian FCL ex Khalifa Port, Q4',
    mode: 'sea_fcl',
    direction: 'export',
    currency: 'USD',
    carrier: 'sp_meridian',
    validFromDay: -14,
    validToDay: 76,
    routeCount: KHALIFA_FCL.length,
    rates: khalifaFclRates(),
  },
  {
    key: 'hatta_trucking',
    name: 'Hatta Ridge trucking tariff',
    mode: 'road',
    direction: null,
    currency: 'AED',
    carrier: 'sp_hattaridge',
    validFromDay: -60,
    validToDay: null,
    routeCount: MORE_TRUCK_LANES.length,
    rates: moreTruckRates(),
  },
];

const sizes = (twenty: number, forty: number) => ({ '20': aed(twenty), '40': aed(forty) });

export const DEMO_LOCAL_CHARGES: SeedLocalCharge[] = [
  // AEDXB air export: exactly one row (09 §1.5, D3).
  {
    locationCode: 'AEDXB',
    mode: 'air',
    direction: 'export',
    code: 'DOC',
    name: 'Origin handling and documents',
    basis: 'per_shipment',
    amountMinor: aed(350),
    currency: 'AED',
    vatCategory: 'zero',
  },
  // AEDXB air import.
  {
    locationCode: 'AEDXB',
    mode: 'air',
    direction: 'import',
    code: 'THC',
    name: 'Terminal handling (import)',
    basis: 'per_kg',
    amountMinor: aed(0.6),
    minChargeMinor: aed(150),
    currency: 'AED',
    vatCategory: 'standard',
  },
  {
    locationCode: 'AEDXB',
    mode: 'air',
    direction: 'import',
    code: 'DO',
    name: 'Delivery order',
    basis: 'per_shipment',
    amountMinor: aed(175),
    currency: 'AED',
    vatCategory: 'standard',
  },
  {
    locationCode: 'AEDXB',
    mode: 'air',
    direction: 'import',
    code: 'DOC',
    name: 'Import documentation',
    basis: 'per_shipment',
    amountMinor: aed(125),
    currency: 'AED',
    vatCategory: 'standard',
  },
  {
    locationCode: 'AEDXB',
    mode: 'air',
    direction: 'import',
    code: 'CUSTOMS_CLEARANCE',
    name: 'Customs clearance',
    basis: 'per_shipment',
    amountMinor: aed(350),
    currency: 'AED',
    vatCategory: 'standard',
  },
  {
    locationCode: 'AEDXB',
    mode: 'air',
    direction: 'import',
    code: 'STORAGE',
    name: 'Cargo terminal storage (first 48 h free)',
    basis: 'per_kg',
    amountMinor: aed(0.25),
    minChargeMinor: aed(60),
    currency: 'AED',
    vatCategory: 'standard',
  },
  {
    locationCode: 'AEDXB',
    mode: 'air',
    direction: 'import',
    code: 'GATE',
    name: 'Gate pass',
    basis: 'per_shipment',
    amountMinor: aed(45),
    currency: 'AED',
    vatCategory: 'standard',
  },
  // AEJEA sea FCL import.
  {
    locationCode: 'AEJEA',
    mode: 'sea_fcl',
    direction: 'import',
    code: 'THC',
    name: 'Terminal handling',
    basis: 'per_container',
    amountMinor: aed(650),
    amountByContainer: sizes(650, 950),
    currency: 'AED',
    vatCategory: 'standard',
  },
  {
    locationCode: 'AEJEA',
    mode: 'sea_fcl',
    direction: 'import',
    code: 'DO',
    name: 'Delivery order',
    basis: 'per_shipment',
    amountMinor: aed(450),
    currency: 'AED',
    vatCategory: 'standard',
  },
  {
    locationCode: 'AEJEA',
    mode: 'sea_fcl',
    direction: 'import',
    code: 'DOC',
    name: 'Import documentation',
    basis: 'per_shipment',
    amountMinor: aed(150),
    currency: 'AED',
    vatCategory: 'standard',
  },
  {
    locationCode: 'AEJEA',
    mode: 'sea_fcl',
    direction: 'import',
    code: 'CUSTOMS_CLEARANCE',
    name: 'Customs clearance',
    basis: 'per_shipment',
    amountMinor: aed(450),
    currency: 'AED',
    vatCategory: 'standard',
  },
  {
    locationCode: 'AEJEA',
    mode: 'sea_fcl',
    direction: 'import',
    code: 'GATE',
    name: 'Gate pass and token',
    basis: 'per_container',
    amountMinor: aed(85),
    currency: 'AED',
    vatCategory: 'standard',
  },
  {
    locationCode: 'AEJEA',
    mode: 'sea_fcl',
    direction: 'import',
    code: 'INSPECTION',
    name: 'Container inspection (if selected)',
    basis: 'per_container',
    amountMinor: aed(250),
    currency: 'AED',
    vatCategory: 'standard',
  },
  {
    locationCode: 'AEJEA',
    mode: 'sea_fcl',
    direction: 'import',
    code: 'DELIVERY',
    name: 'Delivery to Dubai warehouse',
    basis: 'per_container',
    amountMinor: aed(750),
    amountByContainer: sizes(750, 900),
    currency: 'AED',
    vatCategory: 'standard',
  },
  {
    locationCode: 'AEJEA',
    mode: 'sea_fcl',
    direction: 'import',
    code: 'WASHING',
    name: 'Container washing',
    basis: 'per_container',
    amountMinor: aed(60),
    currency: 'AED',
    vatCategory: 'standard',
  },
  // AEJEA sea FCL export.
  {
    locationCode: 'AEJEA',
    mode: 'sea_fcl',
    direction: 'export',
    code: 'THC',
    name: 'Terminal handling',
    basis: 'per_container',
    amountMinor: aed(600),
    amountByContainer: sizes(600, 900),
    currency: 'AED',
    vatCategory: 'zero',
  },
  {
    locationCode: 'AEJEA',
    mode: 'sea_fcl',
    direction: 'export',
    code: 'BL',
    name: 'Bill of lading fee',
    basis: 'per_document',
    amountMinor: aed(250),
    currency: 'AED',
    vatCategory: 'zero',
  },
  {
    locationCode: 'AEJEA',
    mode: 'sea_fcl',
    direction: 'export',
    code: 'DOC',
    name: 'Export documentation',
    basis: 'per_shipment',
    amountMinor: aed(150),
    currency: 'AED',
    vatCategory: 'zero',
  },
  {
    locationCode: 'AEJEA',
    mode: 'sea_fcl',
    direction: 'export',
    code: 'EXPORT_DECLARATION',
    name: 'Export declaration',
    basis: 'per_shipment',
    amountMinor: aed(200),
    currency: 'AED',
    vatCategory: 'zero',
  },
  {
    locationCode: 'AEJEA',
    mode: 'sea_fcl',
    direction: 'export',
    code: 'SEAL',
    name: 'Seal fee',
    basis: 'per_container',
    amountMinor: aed(35),
    currency: 'AED',
    vatCategory: 'zero',
  },
  {
    locationCode: 'AEJEA',
    mode: 'sea_fcl',
    direction: 'export',
    code: 'VGM',
    name: 'VGM declaration',
    basis: 'per_container',
    amountMinor: aed(50),
    currency: 'AED',
    vatCategory: 'zero',
  },
  {
    locationCode: 'AEJEA',
    mode: 'sea_fcl',
    direction: 'export',
    code: 'PICKUP',
    name: 'Pickup from Dubai warehouse',
    basis: 'per_container',
    amountMinor: aed(750),
    amountByContainer: sizes(750, 900),
    currency: 'AED',
    vatCategory: 'zero',
  },
  {
    locationCode: 'AEJEA',
    mode: 'sea_fcl',
    direction: 'export',
    code: 'COO',
    name: 'Certificate of origin (chamber)',
    basis: 'per_document',
    amountMinor: aed(150),
    currency: 'AED',
    vatCategory: 'zero',
  },
  // AEJEA sea LCL import.
  {
    locationCode: 'AEJEA',
    mode: 'sea_lcl',
    direction: 'import',
    code: 'CFS',
    name: 'CFS handling',
    basis: 'per_cbm',
    amountMinor: aed(45),
    minChargeMinor: aed(150),
    currency: 'AED',
    vatCategory: 'standard',
  },
  {
    locationCode: 'AEJEA',
    mode: 'sea_lcl',
    direction: 'import',
    code: 'DO',
    name: 'Delivery order',
    basis: 'per_shipment',
    amountMinor: aed(300),
    currency: 'AED',
    vatCategory: 'standard',
  },
  {
    locationCode: 'AEJEA',
    mode: 'sea_lcl',
    direction: 'import',
    code: 'DOC',
    name: 'Import documentation',
    basis: 'per_shipment',
    amountMinor: aed(125),
    currency: 'AED',
    vatCategory: 'standard',
  },
  {
    locationCode: 'AEJEA',
    mode: 'sea_lcl',
    direction: 'import',
    code: 'CUSTOMS_CLEARANCE',
    name: 'Customs clearance',
    basis: 'per_shipment',
    amountMinor: aed(400),
    currency: 'AED',
    vatCategory: 'standard',
  },
  {
    locationCode: 'AEJEA',
    mode: 'sea_lcl',
    direction: 'import',
    code: 'GATE',
    name: 'Gate pass',
    basis: 'per_shipment',
    amountMinor: aed(45),
    currency: 'AED',
    vatCategory: 'standard',
  },
  {
    locationCode: 'AEJEA',
    mode: 'sea_lcl',
    direction: 'import',
    code: 'STORAGE',
    name: 'CFS storage (first 5 days free)',
    basis: 'per_cbm',
    amountMinor: aed(12),
    currency: 'AED',
    vatCategory: 'standard',
  },
  // AEJEA sea LCL export.
  {
    locationCode: 'AEJEA',
    mode: 'sea_lcl',
    direction: 'export',
    code: 'CFS',
    name: 'CFS handling',
    basis: 'per_cbm',
    amountMinor: aed(40),
    minChargeMinor: aed(140),
    currency: 'AED',
    vatCategory: 'zero',
  },
  {
    locationCode: 'AEJEA',
    mode: 'sea_lcl',
    direction: 'export',
    code: 'BL',
    name: 'Bill of lading fee',
    basis: 'per_document',
    amountMinor: aed(200),
    currency: 'AED',
    vatCategory: 'zero',
  },
  {
    locationCode: 'AEJEA',
    mode: 'sea_lcl',
    direction: 'export',
    code: 'DOC',
    name: 'Export documentation',
    basis: 'per_shipment',
    amountMinor: aed(125),
    currency: 'AED',
    vatCategory: 'zero',
  },
  {
    locationCode: 'AEJEA',
    mode: 'sea_lcl',
    direction: 'export',
    code: 'EXPORT_DECLARATION',
    name: 'Export declaration',
    basis: 'per_shipment',
    amountMinor: aed(200),
    currency: 'AED',
    vatCategory: 'zero',
  },
  {
    locationCode: 'AEJEA',
    mode: 'sea_lcl',
    direction: 'export',
    code: 'PICKUP',
    name: 'Pickup from Dubai warehouse',
    basis: 'per_shipment',
    amountMinor: aed(350),
    currency: 'AED',
    vatCategory: 'zero',
  },
  // Road from Jebel Ali.
  {
    locationCode: 'AEJEA',
    mode: 'road',
    direction: 'export',
    code: 'EXPORT_DECLARATION',
    name: 'Export declaration',
    basis: 'per_shipment',
    amountMinor: aed(200),
    currency: 'AED',
    vatCategory: 'zero',
  },
  {
    locationCode: 'AEJEA',
    mode: 'road',
    direction: 'export',
    code: 'DOC',
    name: 'Transit documents',
    basis: 'per_shipment',
    amountMinor: aed(150),
    currency: 'AED',
    vatCategory: 'zero',
  },
  {
    locationCode: 'AEJEA',
    mode: 'road',
    direction: 'export',
    code: 'LOADING',
    name: 'Loading at warehouse',
    basis: 'per_shipment',
    amountMinor: aed(250),
    currency: 'AED',
    vatCategory: 'zero',
  },
  {
    locationCode: 'AEDXB',
    mode: 'road',
    direction: 'export',
    code: 'EXPORT_DECLARATION',
    name: 'Export declaration',
    basis: 'per_shipment',
    amountMinor: aed(200),
    currency: 'AED',
    vatCategory: 'zero',
  },
  {
    locationCode: 'AEDXB',
    mode: 'road',
    direction: 'export',
    code: 'DOC',
    name: 'Transit documents',
    basis: 'per_shipment',
    amountMinor: aed(150),
    currency: 'AED',
    vatCategory: 'zero',
  },
];

export const DEMO_MARGIN_RULES: SeedMarginRule[] = [
  { scope: 'default', customer: null, mode: null, markupPercent: 14, floorPercent: 10, priority: 0 },
  { scope: 'customer', customer: 'al_majid', mode: null, markupPercent: 14, floorPercent: 10, priority: 0 },
  { scope: 'customer', customer: 'gulf_steel', mode: null, markupPercent: 12, floorPercent: 8, priority: 0 },
  { scope: 'customer', customer: 'zenith', mode: null, markupPercent: 15, floorPercent: 10, priority: 0 },
  { scope: 'customer', customer: 'horizon', mode: null, markupPercent: 16, floorPercent: 12, priority: 0 },
  { scope: 'customer', customer: 'bluewave', mode: null, markupPercent: 13, floorPercent: 10, priority: 0 },
  { scope: 'customer', customer: 'al_noor', mode: null, markupPercent: 12, floorPercent: 9, priority: 0 },
  {
    scope: 'customer',
    customer: 'desert_rose',
    mode: null,
    markupPercent: 18,
    floorPercent: 12,
    priority: 0,
  },
];

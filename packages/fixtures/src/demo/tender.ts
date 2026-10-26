// The tenders of the Full demo and the Tender Analyst's tests (09 §1.7, 02 §3.12 acceptance), as data;
// `pnpm fixtures:documents` writes them as .xlsx files in the customer's own layout.
//
// Al Fajr Building Materials' annual sea tender: 150 lanes into Jebel Ali (spelt "Jebel Ali", "JEA",
// "Jabal Ali"), all 44 ports of the demo's MSC FCL sheet in three sizes, 6 lanes asked twice (priced once,
// filled twice) and 12 that cannot be priced: 4 into Khalifa Port and 3 from ports with no rate (no
// rate), 3 containers we do not price, 2 places nobody can name. So 138 priced, 12 gaps.

export interface FixtureLane {
  origin: string;
  originCountry: string;
  destination: string;
  equipment: string;
  volume: number;
  comments: string;
  /** What the Tender Analyst should make of the lane. */
  expected: { originCode: string | null; destinationCode: string | null; gap: string | null };
}

/** The 44 ports of the MSC FCL sheet as Al Fajr's buyers write them. */
const PORTS: Array<[code: string, text: string, country: string]> = [
  ['CNSHA', 'Shanghai', 'China'],
  ['CNNGB', 'Ningbo', 'China'],
  ['CNSHK', 'Shekou', 'China'],
  ['CNTAO', 'Qingdao', 'China'],
  ['CNTXG', 'Tianjin Xingang', 'China'],
  ['CNXMN', 'Xiamen', 'China'],
  ['KRPUS', 'Busan', 'Korea'],
  ['SGSIN', 'Singapore', 'Singapore'],
  ['MYPKG', 'Port Klang', 'Malaysia'],
  ['INNSA', 'Nhava Sheva (JNPT)', 'India'],
  ['INMUN', 'Mundra', 'India'],
  ['PKKHI', 'Karachi', 'Pakistan'],
  ['LKCMB', 'Colombo', 'Sri Lanka'],
  ['TRMER', 'Mersin', 'Turkey'],
  ['ITGOA', 'Genova', 'Italy'],
  ['ESVLC', 'Valencia', 'Spain'],
  ['DEHAM', 'Hamburg', 'Germany'],
  ['NLRTM', 'Rotterdam', 'Netherlands'],
  ['BEANR', 'Antwerp', 'Belgium'],
  ['GBFXT', 'Felixstowe', 'UK'],
  ['USNYC', 'New York', 'USA'],
  ['USHOU', 'Houston', 'USA'],
  ['BRSSZ', 'Santos', 'Brazil'],
  ['ZADUR', 'Durban', 'South Africa'],
  ['KEMBA', 'Mombasa', 'Kenya'],
  ['TZDAR', 'Dar es Salaam', 'Tanzania'],
  ['EGPSD', 'Port Said', 'Egypt'],
  ['SAJED', 'Jeddah', 'Saudi Arabia'],
  ['SADMM', 'Dammam', 'Saudi Arabia'],
  ['OMSOH', 'Sohar', 'Oman'],
  ['BDCGP', 'Chittagong', 'Bangladesh'],
  ['VNSGN', 'Ho Chi Minh City', 'Vietnam'],
  ['THLCH', 'Laem Chabang', 'Thailand'],
  ['IDJKT', 'Jakarta', 'Indonesia'],
  ['PHMNL', 'Manila', 'Philippines'],
  ['JPTYO', 'Tokyo', 'Japan'],
  ['TWKHH', 'Kaohsiung', 'Taiwan'],
  ['HKHKG', 'Hong Kong', 'Hong Kong'],
  ['GRPIR', 'Piraeus', 'Greece'],
  ['FRMRS', 'Marseille', 'France'],
  ['PLGDN', 'Gdansk', 'Poland'],
  ['DJJIB', 'Djibouti', 'Djibouti'],
  ['MAPTM', 'Tanger Med', 'Morocco'],
  ['NGAPP', 'Apapa (Lagos)', 'Nigeria'],
];

const JEBEL_ALI = ['Jebel Ali', 'JEA', 'Jabal Ali', 'Jebel Ali, Dubai'];
const SIZES = ["20'GP", "40'GP", "40'HC"];
const SIZE_SPELLING: Record<string, string[]> = {
  "20'GP": ["20'GP", '20 DV', "20'"],
  "40'GP": ["40'GP", '40 DV', "40'"],
  "40'HC": ["40'HC", '40 High Cube', "40' HC"],
};
const COMMENTS = ['Tiles', 'Sanitary ware', 'Steel rebar', 'Marble slabs', 'Glass', 'Cement additives', ''];

/** Al Fajr's 150 lanes in sheet order (deterministic). */
export function alFajrLanes(): FixtureLane[] {
  const lanes: FixtureLane[] = [];
  PORTS.forEach(([code, text, country], p) => {
    SIZES.forEach((size, s) => {
      const k = p * 3 + s;
      lanes.push({
        origin: text,
        originCountry: country,
        destination: JEBEL_ALI[k % JEBEL_ALI.length]!,
        equipment: SIZE_SPELLING[size]![k % 3]!,
        volume: 4 + ((k * 7) % 46),
        comments: COMMENTS[k % COMMENTS.length]!,
        expected: { originCode: code, destinationCode: 'AEJEA', gap: null },
      });
    });
  });
  // Asked twice, for the second warehouse: priced once, filled in both rows.
  for (const [i, note] of [
    [0, 'Second site: Abu Dhabi warehouse'],
    [5, 'Second site: Abu Dhabi warehouse'],
    [29, 'Repeat for project order'],
    [40, 'Repeat for project order'],
    [44, 'Second site: Abu Dhabi warehouse'],
    [47, 'Repeat for project order'],
  ] as const)
    lanes.push({ ...lanes[i]!, comments: note });
  const gap = (
    origin: string,
    originCountry: string,
    destination: string,
    equipment: string,
    originCode: string | null,
    destinationCode: string | null,
    reason: string,
    comments = '',
  ): FixtureLane => ({
    origin,
    originCountry,
    destination,
    equipment,
    volume: 6,
    comments,
    expected: { originCode, destinationCode, gap: reason },
  });
  lanes.push(
    gap('Shanghai', 'China', 'Khalifa Port', "40'HC", 'CNSHA', 'AEKHL', 'no_rate', 'Abu Dhabi project'),
    gap('Ningbo', 'China', 'Khalifa Port', "40'HC", 'CNNGB', 'AEKHL', 'no_rate', 'Abu Dhabi project'),
    gap('Mundra', 'India', 'Khalifa Port', "20'GP", 'INMUN', 'AEKHL', 'no_rate', 'Abu Dhabi project'),
    gap('Mersin', 'Turkey', 'Khalifa Port', "40'GP", 'TRMER', 'AEKHL', 'no_rate', 'Abu Dhabi project'),
    gap('Hai Phong', 'Vietnam', 'Jebel Ali', "40'HC", 'VNHPH', 'AEJEA', 'no_rate'),
    gap('Dalian', 'China', 'JEA', "40'HC", 'CNDLC', 'AEJEA', 'no_rate'),
    gap('Chennai', 'India', 'Jebel Ali', "20'GP", 'INMAA', 'AEJEA', 'no_rate'),
    gap(
      'Shanghai',
      'China',
      'Jebel Ali',
      "40' Open Top",
      'CNSHA',
      'AEJEA',
      'unsupported_equipment',
      'Machinery',
    ),
    gap(
      'Qingdao',
      'China',
      'Jabal Ali',
      "40' Flat Rack",
      'CNTAO',
      'AEJEA',
      'unsupported_equipment',
      'Steel coils',
    ),
    gap(
      'Valencia',
      'Spain',
      'Jebel Ali',
      "40' Reefer",
      'ESVLC',
      'AEJEA',
      'unsupported_equipment',
      'Adhesives',
    ),
    gap('TBA', '', 'Jebel Ali', "40'HC", null, 'AEJEA', 'location_unclear', 'New supplier, port to follow'),
    gap('Various ports', 'China', 'Jebel Ali', "20'GP", null, 'AEJEA', 'location_unclear'),
  );
  return lanes;
}

export const AL_FAJR_TENDER = {
  filename: 'Al Fajr Building Materials - Sea Freight Tender 2027.xlsx',
  sheet: 'Sea Freight 2027',
  title: 'Al Fajr Building Materials - Annual Sea Freight Tender 2027',
  instructions:
    'Please quote all-in ocean freight per container to the destination port in USD. Return by 15 November 2026.',
  headers: [
    'Lane ID',
    'Origin City',
    'Origin Country',
    'Destination',
    'Cost centre',
    'Equipment',
    'Est. annual volume (containers)',
    'Your rate USD',
    'Transit days',
    'Free days at destination',
    'Comments',
    'Annual value USD',
  ],
  /** 0-based: the hidden internal column. */
  hiddenColumn: 4,
  expected: { lanes: 150, priced: 138, gaps: 12 },
} as const;

// ---------------------------------------------------------------------------------------------------
// The 300-lane acceptance tender: a sea sheet and an air sheet priced per weight band.

export interface FixtureAirLane {
  origin: string;
  destination: string;
  country: string;
  expected: { originCode: string | null; destinationCode: string | null; gap: string | null };
}

/** Air exports from Dubai to the airports of the demo's air sheet, as three-letter codes and names. */
const AIR_DESTINATIONS: Array<[code: string, text: string, country: string]> = [
  ['GBLHR', 'London Heathrow', 'UK'],
  ['FRCDG', 'CDG', 'France'],
  ['NLAMS', 'Amsterdam', 'Netherlands'],
  ['ITMXP', 'Milan Malpensa', 'Italy'],
  ['INBOM', 'Mumbai', 'India'],
  ['INDEL', 'DEL', 'India'],
  ['PKKHI', 'Karachi', 'Pakistan'],
  ['HKHKG', 'HKG', 'Hong Kong'],
  ['SGSIN', 'Singapore Changi', 'Singapore'],
  ['THBKK', 'Bangkok', 'Thailand'],
];

export function syntheticSeaLanes(): FixtureLane[] {
  // Two Al Fajr-style passes over the ports, in other words, then gaps: 200 sea lanes.
  const base = alFajrLanes().slice(0, 132);
  const second = base.slice(0, 56).map((l, i) => ({
    ...l,
    origin: `${l.origin}, ${l.originCountry}`,
    destination: i % 2 ? 'Jebel Ali Port' : 'Jebel Ali',
    comments: 'Project lane',
  }));
  const gaps = alFajrLanes().slice(-12);
  return [...base, ...second, ...gaps];
}

/** The air sheet's 100 lanes: 10 destinations, both weight-band layouts, a few unknown places. */
export function syntheticAirLanes(): FixtureAirLane[] {
  const lanes: FixtureAirLane[] = [];
  for (let i = 0; i < 96; i++) {
    const [code, text, country] = AIR_DESTINATIONS[i % AIR_DESTINATIONS.length]!;
    lanes.push({
      origin: i % 3 === 0 ? 'DXB' : 'Dubai',
      destination: text,
      country,
      expected: { originCode: 'AEDXB', destinationCode: code, gap: null },
    });
  }
  for (const text of ['Customer site', 'TBA', 'Any EU airport', 'Zone B'])
    lanes.push({
      origin: 'Dubai',
      destination: text,
      country: '',
      expected: { originCode: 'AEDXB', destinationCode: null, gap: 'location_unclear' },
    });
  return lanes;
}

export const SYNTHETIC_TENDER = {
  filename: 'Synthetic tender 300 lanes.xlsx',
  seaSheet: 'Sea FCL',
  airSheet: 'Air',
  airBands: ['Min', '-45 kg', '+45 kg', '+100 kg', '+300 kg'],
  expected: { lanes: 300 },
} as const;

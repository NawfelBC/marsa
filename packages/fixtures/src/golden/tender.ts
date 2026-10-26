import { LOCODES, locodeCandidates, type Locode } from '@marsa/core/locodes';

// Golden cases of the Tender Analyst's prompts (10-testing §4.1: tender.map_columns 5 files,
// tender.normalize_locations 150 locations; §4.3: mapping 100%, location resolution ≥ 95%).

// ---------------------------------------------------------------------------------------------------
// tender.normalize_locations

const COUNTRY: Record<string, string> = {
  AE: 'UAE',
  SA: 'Saudi Arabia',
  IN: 'India',
  CN: 'China',
  DE: 'Germany',
  KE: 'Kenya',
  EG: 'Egypt',
  TR: 'Turkey',
  OM: 'Oman',
  PK: 'Pakistan',
  NL: 'Netherlands',
  GB: 'UK',
  US: 'USA',
  IT: 'Italy',
  ES: 'Spain',
  BE: 'Belgium',
  FR: 'France',
};

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]/g, '');

/** Names that belong to one place only: "Dubai" (airport, port, city) is not a fair golden case. */
const counts = new Map<string, number>();
for (const l of LOCODES)
  for (const n of new Set([l.name, ...l.aliases].map(fold))) counts.set(n, (counts.get(n) ?? 0) + 1);
const unique = (l: Locode) => (counts.get(fold(l.name)) ?? 0) === 1;

/** A misspelling: two letters in the middle swapped ("Jebel Ail"). */
const typo = (name: string) => {
  const i = Math.max(1, Math.floor(name.length / 2) - 1);
  return name.length < 5 ? name : `${name.slice(0, i)}${name[i + 1]}${name[i]}${name.slice(i + 2)}`;
};

function variant(l: Locode, k: number): string {
  switch (k % 5) {
    case 0:
      return l.name;
    case 1:
      return l.aliases.find((a) => a.length > 3 && /[a-z]/.test(a)) ?? l.name.toUpperCase();
    case 2:
      return typo(l.name);
    case 3:
      return l.kind === 'A' ? `${l.name} Airport` : `Port of ${l.name}`;
    default:
      return `${l.name}, ${COUNTRY[l.country] ?? l.country}`;
  }
}

/** Texts that are not one place: the answer is null. */
const NOT_A_PLACE = [
  'TBA',
  'Customer warehouse',
  'Any EU port',
  'Various',
  'Head office',
  'Zone B',
  'To be advised',
  'Main port',
  'Door',
  'See remarks',
];

export interface LocationItem {
  id: string;
  text: string;
  countryHint: string | null;
  candidates: Array<{ code: string; name: string; country: string }>;
  expected: string | null;
}

function items(): LocationItem[] {
  const out: LocationItem[] = [];
  const pool = LOCODES.filter(unique);
  let k = 0;
  for (const l of pool) {
    if (out.length >= 140) break;
    const text = variant(l, k++);
    const found = locodeCandidates(text, { limit: 5 });
    // Code must have found the place among its candidates, or the case says nothing about the AI.
    if (!found.some((f) => f.code === l.code)) continue;
    out.push({
      id: `loc-${out.length + 1}`,
      text,
      countryHint: null,
      candidates: found.map((f) => ({ code: f.code, name: f.name, country: f.country })),
      expected: l.code,
    });
  }
  for (const text of NOT_A_PLACE) {
    out.push({
      id: `loc-${out.length + 1}`,
      text,
      countryHint: null,
      candidates: locodeCandidates(text, { limit: 5 }).map((f) => ({
        code: f.code,
        name: f.name,
        country: f.country,
      })),
      expected: null,
    });
  }
  return out;
}

/** 150 locations in three calls of 50 (as the lanes are batched), the non-places spread out. */
export function locationBatches(): LocationItem[][] {
  const all = items();
  const places = all.filter((i) => i.expected !== null);
  const none = all.filter((i) => i.expected === null);
  const cuts = [0, 47, 94, 140];
  const noneCuts = [0, 3, 6, 10];
  return [0, 1, 2].map((b) => [
    ...places.slice(cuts[b], cuts[b + 1]),
    ...none.slice(noneCuts[b], noneCuts[b + 1]),
  ]);
}

// ---------------------------------------------------------------------------------------------------
// tender.map_columns

export interface MappingCase {
  slug: string;
  customerName: string | null;
  sheets: Array<{ name: string; rows: string[][] }>;
  /** The field of each column in order; null when the column is not scored (no single right answer). */
  expected: { sheet: string; headerRow: number; fields: Array<string | null>; price: number };
}

export const MAPPING_CASES: MappingCase[] = [
  {
    slug: 'sea-fcl-title-row',
    customerName: 'Al Fajr Building Materials',
    sheets: [
      {
        name: 'Sea FCL',
        rows: [
          ['Al Fajr Building Materials — Sea freight tender 2027', '', '', '', '', '', '', ''],
          [
            'Lane No',
            'POL',
            'POD',
            'Container',
            'Annual Volume (TEU)',
            'Rate USD/container',
            'Transit time (days)',
            'Remarks',
          ],
          ['1', 'Shanghai', 'Jebel Ali', "40'HC", '120', '', '', 'Ceramic tiles'],
          ['2', 'Ningbo', 'Jebel Ali', "20'GP", '80', '', '', ''],
          ['3', 'Qingdao', 'Khalifa Port', "40'HC", '40', '', '', 'Sanitary ware'],
        ],
      },
    ],
    expected: {
      sheet: 'Sea FCL',
      headerRow: 1,
      fields: [
        'ignore',
        'origin',
        'destination',
        'equipment',
        'volume',
        'price_to_fill',
        'transit_to_fill',
        'remarks',
      ],
      price: 5,
    },
  },
  {
    slug: 'air-weight-bands',
    customerName: 'Dune Pharma Distribution',
    sheets: [
      {
        name: 'Air',
        rows: [
          [
            'Origin Airport',
            'Destination Airport',
            'Country',
            'Min',
            '-45 kg',
            '+45 kg',
            '+100 kg',
            '+300 kg',
            '+500 kg',
            'Currency',
          ],
          ['FRA', 'DXB', 'Germany', '', '', '', '', '', '', 'USD'],
          ['MXP', 'DXB', 'Italy', '', '', '', '', '', '', 'USD'],
          ['BOM', 'DWC', 'India', '', '', '', '', '', '', 'USD'],
        ],
      },
    ],
    expected: {
      sheet: 'Air',
      headerRow: 0,
      fields: [
        'origin',
        'destination',
        'origin_country',
        'price_to_fill',
        'price_to_fill',
        'price_to_fill',
        'price_to_fill',
        'price_to_fill',
        'price_to_fill',
        'currency',
      ],
      price: 3,
    },
  },
  {
    slug: 'road-gcc-logo-rows',
    customerName: 'Arabian Building Supplies',
    sheets: [
      {
        name: 'Road',
        rows: [
          ['ABS Logistics Procurement', '', '', '', '', '', ''],
          ['', '', '', '', '', '', ''],
          [
            'From (City)',
            'To (City)',
            'Truck type',
            'Trips per month',
            'Price per trip (AED)',
            'Validity',
            'Notes',
          ],
          ['Jebel Ali', 'Riyadh', 'Flatbed 40ft', '12', '', '', 'Batha crossing'],
          ['Jebel Ali', 'Muscat', 'Curtain side', '6', '', '', ''],
          ['Abu Dhabi', 'Dammam', 'Flatbed 40ft', '8', '', '', ''],
        ],
      },
    ],
    expected: {
      sheet: 'Road',
      headerRow: 2,
      fields: ['origin', 'destination', 'equipment', 'volume', 'price_to_fill', 'validity', 'remarks'],
      price: 4,
    },
  },
  {
    slug: 'two-sheets-country-columns',
    customerName: 'Crescent Auto Parts',
    sheets: [
      {
        name: 'Instructions',
        rows: [
          ['Please fill in the yellow columns on the Lanes sheet.'],
          ['Prices all-in, excluding duties. Deadline 15 November.'],
        ],
      },
      {
        name: 'Lanes',
        rows: [
          [
            '#',
            'Origin Country',
            'Origin City',
            'Destination Country',
            'Destination City',
            'Mode',
            'Equipment',
            'Volume',
            'Unit',
            'Freight rate',
            'Currency',
            'T/T',
          ],
          ['1', 'Japan', 'Yokohama', 'UAE', 'Jebel Ali', 'Sea', '40HC', '24', 'containers', '', 'USD', ''],
          ['2', 'Germany', 'Hamburg', 'UAE', 'Jebel Ali', 'Sea', '20GP', '10', 'containers', '', 'USD', ''],
          ['3', 'China', 'Shenzhen', 'UAE', 'Dubai', 'Air', '', '1500', 'kg', '', 'USD', ''],
        ],
      },
    ],
    expected: {
      sheet: 'Lanes',
      headerRow: 0,
      fields: [
        'ignore',
        'origin_country',
        'origin',
        'destination_country',
        'destination',
        'mode',
        'equipment',
        'volume',
        'volume_unit',
        'price_to_fill',
        'currency',
        'transit_to_fill',
      ],
      price: 9,
    },
  },
  {
    slug: 'lcl-bilingual-headers',
    customerName: 'Golden Sands Textiles',
    sheets: [
      {
        name: 'LCL',
        rows: [
          ['مناقصة الشحن البحري / Sea freight tender', '', '', '', '', ''],
          [
            'ميناء التحميل / Port of Loading',
            'ميناء التفريغ / Port of Discharge',
            'CBM per year',
            'Rate per W/M (USD)',
            'Free days',
            'Comments',
          ],
          ['Chittagong', 'Jebel Ali', '320', '', '', 'Garments'],
          ['Karachi', 'Jebel Ali', '150', '', '', ''],
        ],
      },
    ],
    expected: {
      sheet: 'LCL',
      headerRow: 1,
      fields: ['origin', 'destination', 'volume', 'price_to_fill', null, 'remarks'],
      price: 3,
    },
  },
];

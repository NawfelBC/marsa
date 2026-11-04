// A bundled UN/LOCODE table for tender lanes (02 §3.12 step 3, 06 §10 tender.normalize_locations): the
// seaports and airports Gulf forwarders quote most, with the names people write. Code finds up to five
// candidates per text; the AI only chooses among them. Kind: S seaport, A airport, B both (a city code
// used for either).

export interface Locode {
  code: string;
  name: string;
  country: string;
  kind: 'S' | 'A' | 'B';
  aliases: string[];
}

type Row = [code: string, name: string, kind: 'S' | 'A' | 'B', aliases?: string];

const TABLE: Record<string, Row[]> = {
  AE: [
    ['AEJEA', 'Jebel Ali', 'S', 'jabal ali|jea|dubai port|جبل علي'],
    ['AEDXB', 'Dubai', 'A', 'dxb|dubai airport|دبي'],
    ['AEDWC', 'Dubai World Central', 'A', 'dwc|al maktoum'],
    ['AEAUH', 'Abu Dhabi', 'A', 'auh|أبوظبي'],
    ['AEKHL', 'Khalifa Port', 'S', 'khalifa|abu dhabi port'],
    ['AESHJ', 'Sharjah', 'B', 'shj|port khalid|الشارقة'],
    ['AEKLF', 'Khor Fakkan', 'S', 'khorfakkan'],
    ['AEFJR', 'Fujairah', 'S', 'fujairah port'],
    ['AERKT', 'Ras al Khaimah', 'B', 'rak|saqr'],
  ],
  SA: [
    ['SAJED', 'Jeddah', 'B', 'jeddah islamic port|jed|jiddah|جدة'],
    ['SADMM', 'Dammam', 'B', 'king abdulaziz port|dmm|الدمام'],
    ['SARUH', 'Riyadh', 'B', 'ruh|riyadh dry port|الرياض'],
    ['SAJUB', 'Jubail', 'S', 'al jubail'],
    ['SAKAC', 'King Abdullah Port', 'S', 'kaec|rabigh'],
    ['SAYNB', 'Yanbu', 'S', 'yanbu al bahr'],
  ],
  OM: [
    ['OMMCT', 'Muscat', 'B', 'mct|muscat airport|مسقط'],
    ['OMSOH', 'Sohar', 'S', 'sohar port'],
    ['OMSLL', 'Salalah', 'B', 'salalah port'],
    ['OMDQM', 'Duqm', 'S', ''],
  ],
  QA: [
    ['QAHMD', 'Hamad Port', 'S', 'hamad|doha port'],
    ['QADOH', 'Doha', 'A', 'doh|hamad international'],
  ],
  KW: [
    ['KWSWK', 'Shuwaikh', 'S', 'kuwait port|shuwaikh port'],
    ['KWSAA', 'Shuaiba', 'S', 'shuaiba port'],
    ['KWKWI', 'Kuwait City', 'A', 'kwi|kuwait airport'],
  ],
  BH: [
    ['BHKBS', 'Khalifa Bin Salman Port', 'S', 'bahrain port|khalifa bin salman'],
    ['BHBAH', 'Bahrain', 'A', 'bah|bahrain airport|manama'],
  ],
  IQ: [['IQUQR', 'Umm Qasr', 'S', 'umm qasr port']],
  IR: [['IRBND', 'Bandar Abbas', 'S', 'shahid rajaee']],
  IN: [
    ['INNSA', 'Nhava Sheva', 'S', 'jnpt|jawaharlal nehru port|nava sheva'],
    ['INBOM', 'Mumbai', 'B', 'bombay|bom'],
    ['INMUN', 'Mundra', 'S', 'mundra port'],
    ['INMAA', 'Chennai', 'B', 'madras|maa'],
    ['INCOK', 'Cochin', 'B', 'kochi|cok'],
    ['INPAV', 'Pipavav', 'S', ''],
    ['INHZA', 'Hazira', 'S', ''],
    ['INTUT', 'Tuticorin', 'S', 'thoothukudi'],
    ['INVTZ', 'Visakhapatnam', 'S', 'vizag'],
    ['INCCU', 'Kolkata', 'B', 'calcutta|ccu'],
    ['INDEL', 'Delhi', 'A', 'new delhi|del'],
    ['INBLR', 'Bangalore', 'A', 'bengaluru|blr'],
    ['INHYD', 'Hyderabad', 'A', 'hyd'],
    ['INAMD', 'Ahmedabad', 'A', 'amd'],
  ],
  PK: [
    ['PKKHI', 'Karachi', 'B', 'khi|karachi port'],
    ['PKBQM', 'Port Qasim', 'S', 'qasim'],
    ['PKLHE', 'Lahore', 'A', 'lhe'],
  ],
  BD: [
    ['BDCGP', 'Chittagong', 'S', 'chattogram'],
    ['BDDAC', 'Dhaka', 'A', 'dac'],
  ],
  LK: [['LKCMB', 'Colombo', 'B', 'cmb']],
  CN: [
    ['CNSHA', 'Shanghai', 'B', 'pvg|shanghai port|yangshan'],
    ['CNNGB', 'Ningbo', 'S', 'ningbo-zhoushan|ningbo zhoushan'],
    ['CNSZX', 'Shenzhen', 'B', 'yantian|shekou|szx'],
    ['CNYTN', 'Yantian', 'S', ''],
    ['CNSHK', 'Shekou', 'S', ''],
    ['CNCAN', 'Guangzhou', 'B', 'canton|nansha|can'],
    ['CNTAO', 'Qingdao', 'B', 'tsingtao|tao'],
    ['CNTXG', 'Tianjin Xingang', 'S', 'xingang|tianjin|tianjin port'],
    ['CNXMN', 'Xiamen', 'B', 'amoy|xmn'],
    ['CNDLC', 'Dalian', 'S', ''],
    ['CNFOC', 'Fuzhou', 'S', ''],
    ['CNPEK', 'Beijing', 'A', 'pek|peking'],
    ['CNCTU', 'Chengdu', 'A', 'ctu'],
    ['CNZGZ', 'Zhangjiagang', 'S', ''],
  ],
  HK: [['HKHKG', 'Hong Kong', 'B', 'hkg']],
  TW: [
    ['TWKHH', 'Kaohsiung', 'S', ''],
    ['TWTPE', 'Taipei', 'A', 'taoyuan|tpe'],
  ],
  KR: [
    ['KRPUS', 'Busan', 'S', 'pusan'],
    ['KRICN', 'Incheon', 'A', 'seoul|icn'],
  ],
  JP: [
    ['JPTYO', 'Tokyo', 'B', 'nrt|narita'],
    ['JPYOK', 'Yokohama', 'S', ''],
    ['JPOSA', 'Osaka', 'B', 'kix'],
  ],
  SG: [['SGSIN', 'Singapore', 'B', 'sin|changi']],
  MY: [
    ['MYPKG', 'Port Klang', 'S', 'klang|westport|northport'],
    ['MYKUL', 'Kuala Lumpur', 'A', 'kul'],
    ['MYTPP', 'Tanjung Pelepas', 'S', 'ptp'],
  ],
  TH: [
    ['THLCH', 'Laem Chabang', 'S', ''],
    ['THBKK', 'Bangkok', 'B', 'bkk|suvarnabhumi'],
  ],
  VN: [
    ['VNSGN', 'Ho Chi Minh City', 'B', 'saigon|cat lai|sgn'],
    ['VNHPH', 'Haiphong', 'S', 'hai phong'],
    ['VNHAN', 'Hanoi', 'A', 'han'],
  ],
  ID: [
    ['IDJKT', 'Jakarta', 'B', 'tanjung priok|cgk'],
    ['IDSUB', 'Surabaya', 'S', ''],
  ],
  PH: [['PHMNL', 'Manila', 'B', 'mnl']],
  DE: [
    ['DEHAM', 'Hamburg', 'B', 'ham'],
    ['DEBRV', 'Bremerhaven', 'S', 'bremen'],
    ['DEFRA', 'Frankfurt', 'A', 'fra|frankfurt am main'],
    ['DEMUC', 'Munich', 'A', 'muc|münchen|munchen'],
  ],
  NL: [
    ['NLRTM', 'Rotterdam', 'S', ''],
    ['NLAMS', 'Amsterdam', 'A', 'ams|schiphol'],
  ],
  BE: [
    ['BEANR', 'Antwerp', 'S', 'antwerpen'],
    ['BEBRU', 'Brussels', 'A', 'bru'],
  ],
  FR: [
    ['FRLEH', 'Le Havre', 'S', ''],
    ['FRMRS', 'Marseille', 'S', 'marseilles|port of marseille'],
    ['FRFOS', 'Fos-sur-Mer', 'S', 'marseille fos|fos'],
    ['FRCDG', 'Paris Charles de Gaulle', 'A', 'cdg|paris'],
  ],
  GB: [
    ['GBFXT', 'Felixstowe', 'S', ''],
    ['GBSOU', 'Southampton', 'S', ''],
    ['GBLGP', 'London Gateway', 'S', ''],
    ['GBLHR', 'London Heathrow', 'A', 'lhr|london|heathrow'],
  ],
  IT: [
    ['ITGOA', 'Genoa', 'S', 'genova'],
    ['ITSPE', 'La Spezia', 'S', ''],
    ['ITMXP', 'Milan Malpensa', 'A', 'mxp|milan|milano'],
  ],
  ES: [
    ['ESVLC', 'Valencia', 'S', ''],
    ['ESALG', 'Algeciras', 'S', ''],
    ['ESBCN', 'Barcelona', 'B', 'bcn'],
    ['ESMAD', 'Madrid', 'A', 'mad'],
  ],
  PT: [
    ['PTSIN', 'Sines', 'S', ''],
    ['PTLIS', 'Lisbon', 'B', 'lisboa'],
  ],
  GR: [['GRPIR', 'Piraeus', 'S', 'athens port']],
  TR: [
    ['TRMER', 'Mersin', 'S', ''],
    ['TRAMR', 'Ambarli', 'S', 'istanbul port'],
    ['TRIST', 'Istanbul', 'A', 'ist'],
  ],
  PL: [['PLGDN', 'Gdansk', 'S', 'gdańsk']],
  CH: [['CHZRH', 'Zurich', 'A', 'zrh|zürich']],
  AT: [['ATVIE', 'Vienna', 'A', 'vie|wien']],
  EG: [
    ['EGPSD', 'Port Said', 'S', 'east port said'],
    ['EGALY', 'Alexandria', 'S', 'el dekheila'],
    ['EGSOK', 'Sokhna', 'S', 'ain sokhna'],
    ['EGCAI', 'Cairo', 'A', 'cai'],
  ],
  JO: [
    ['JOAQJ', 'Aqaba', 'S', ''],
    ['JOAMM', 'Amman', 'A', 'amm'],
  ],
  LB: [['LBBEY', 'Beirut', 'B', 'bey']],
  KE: [
    ['KEMBA', 'Mombasa', 'S', ''],
    ['KENBO', 'Nairobi', 'A', 'nbo|jomo kenyatta|nairobi icd'],
  ],
  TZ: [['TZDAR', 'Dar es Salaam', 'B', 'dar']],
  DJ: [['DJJIB', 'Djibouti', 'S', '']],
  ET: [['ETADD', 'Addis Ababa', 'A', 'add|addis']],
  SO: [
    ['SOMGQ', 'Mogadishu', 'S', ''],
    ['SOBBO', 'Berbera', 'S', ''],
  ],
  SD: [['SDPZU', 'Port Sudan', 'S', '']],
  NG: [
    ['NGAPP', 'Apapa', 'S', 'lagos port'],
    ['NGLOS', 'Lagos', 'A', 'los'],
  ],
  GH: [['GHTEM', 'Tema', 'S', '']],
  ZA: [
    ['ZADUR', 'Durban', 'S', ''],
    ['ZAJNB', 'Johannesburg', 'A', 'jnb'],
  ],
  MA: [['MAPTM', 'Tanger Med', 'S', 'tangier']],
  US: [
    ['USNYC', 'New York', 'B', 'nyc|newark|jfk'],
    ['USLAX', 'Los Angeles', 'B', 'la|lax'],
    ['USLGB', 'Long Beach', 'S', ''],
    ['USSAV', 'Savannah', 'S', ''],
    ['USHOU', 'Houston', 'B', 'iah'],
    ['USCHI', 'Chicago', 'A', 'ord|o hare'],
  ],
  CA: [
    ['CAVAN', 'Vancouver', 'S', ''],
    ['CAYTO', 'Toronto', 'A', 'yyz'],
  ],
  BR: [
    ['BRSSZ', 'Santos', 'S', ''],
    ['BRGRU', 'Sao Paulo', 'A', 'são paulo|gru'],
  ],
  AR: [['ARBUE', 'Buenos Aires', 'B', '']],
  MX: [['MXZLO', 'Manzanillo', 'S', '']],
  AU: [
    ['AUSYD', 'Sydney', 'B', 'syd'],
    ['AUMEL', 'Melbourne', 'B', 'mel'],
  ],
  KZ: [
    ['KZALA', 'Almaty', 'A', 'ala|alma-ata'],
    ['KZNQZ', 'Astana', 'A', 'nur-sultan'],
  ],
  UZ: [['UZTAS', 'Tashkent', 'A', 'tas']],
  AZ: [['AZBAK', 'Baku', 'B', 'gyd']],
  GE: [['GEPTI', 'Poti', 'S', '']],
  RU: [
    ['RUNVS', 'Novorossiysk', 'S', ''],
    ['RUMOW', 'Moscow', 'A', 'svo|sheremetyevo'],
  ],
  AF: [['AFKBL', 'Kabul', 'A', 'kbl']],
};

const COUNTRY_NAMES: Record<string, string[]> = {
  AE: ['uae', 'united arab emirates', 'emirates'],
  SA: ['saudi arabia', 'ksa', 'saudi'],
  OM: ['oman'],
  QA: ['qatar'],
  KW: ['kuwait'],
  BH: ['bahrain'],
  IN: ['india'],
  PK: ['pakistan'],
  CN: ['china', 'prc'],
  DE: ['germany'],
  NL: ['netherlands', 'holland'],
  GB: ['uk', 'united kingdom', 'england'],
  US: ['usa', 'united states'],
  KE: ['kenya'],
  EG: ['egypt'],
  TR: ['turkey', 'türkiye'],
  IT: ['italy'],
  ES: ['spain'],
  FR: ['france'],
  BE: ['belgium'],
  BR: ['brazil'],
  KZ: ['kazakhstan'],
  JO: ['jordan'],
  TZ: ['tanzania'],
  ZA: ['south africa'],
  VN: ['vietnam', 'viet nam'],
  MY: ['malaysia'],
  TH: ['thailand'],
  SG: ['singapore'],
  LK: ['sri lanka'],
  BD: ['bangladesh'],
};

export const LOCODES: Locode[] = Object.entries(TABLE).flatMap(([country, rows]) =>
  rows.map(([code, name, kind, aliases]) => ({
    code,
    name,
    country,
    kind,
    aliases: (aliases ?? '').split('|').filter(Boolean),
  })),
);

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\b(port|of|the|airport|seaport|city|icd|terminal)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Character trigram similarity (Dice), 0–1: tolerant of misspellings ("Jabel Ali", "Nhava Seva"). */
function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const grams = (s: string) => {
    const padded = `  ${s} `;
    const out = new Map<string, number>();
    for (let i = 0; i < padded.length - 2; i++) {
      const g = padded.slice(i, i + 3);
      out.set(g, (out.get(g) ?? 0) + 1);
    }
    return out;
  };
  const ga = grams(a);
  const gb = grams(b);
  let shared = 0;
  for (const [g, n] of ga) shared += Math.min(n, gb.get(g) ?? 0);
  const total = [...ga.values()].reduce((x, y) => x + y, 0) + [...gb.values()].reduce((x, y) => x + y, 0);
  return (2 * shared) / total;
}

/** The country a text names ("Shanghai, China", "Riyadh KSA"), if any. */
export function countryIn(text: string): string | null {
  const t = ` ${fold(text)} `;
  for (const [code, names] of Object.entries(COUNTRY_NAMES))
    if (names.some((n) => t.includes(` ${n} `))) return code;
  return null;
}

/**
 * Up to `limit` candidate places for a text (06 §10: code finds candidates, the AI chooses): exact code,
 * then names and aliases by similarity, the country hint and the mode's kind of place ranking higher.
 */
export function locodeCandidates(
  text: string,
  options: { countryHint?: string | null; mode?: 'air' | 'sea' | 'road' | null; limit?: number } = {},
): Locode[] {
  const limit = options.limit ?? 5;
  const compact = text.trim().toUpperCase().replace(/\s/g, '');
  const exact = LOCODES.find((l) => l.code === compact);
  if (exact) return [exact];
  const country = options.countryHint ?? countryIn(text);
  const words = fold(
    text.replace(new RegExp(`\\b(${Object.values(COUNTRY_NAMES).flat().join('|')})\\b`, 'gi'), ' '),
  );
  if (!words) return [];
  const scored = LOCODES.map((l) => {
    const names = [l.name, ...l.aliases].map(fold);
    let best = Math.max(...names.map((n) => similarity(words, n)));
    // A known name inside the words ("Port of Jebel Ali, Dubai") is a strong match.
    if (names.some((n) => n.length > 2 && ` ${words} `.includes(` ${n} `))) best = Math.max(best, 0.9);
    if (country && l.country === country) best += 0.15;
    if (options.mode === 'air' && l.kind === 'S') best -= 0.1;
    if (options.mode === 'sea' && l.kind === 'A') best -= 0.1;
    return { l, best };
  });
  return scored
    .filter((s) => s.best >= 0.35)
    .sort((a, b) => b.best - a.best)
    .slice(0, limit)
    .map((s) => s.l);
}

/**
 * The one place whose name or alias is exactly these words, of a kind the mode uses (a port for sea, an
 * airport for air): "Chennai" by sea is INMAA. Null when none or several match: a lookup, never a guess.
 */
export function exactLocode(text: string, mode: 'air' | 'sea' | 'road'): string | null {
  const words = fold(text);
  if (!words) return null;
  const kinds = mode === 'sea' ? ['S', 'B'] : mode === 'air' ? ['A', 'B'] : ['S', 'A', 'B'];
  const hits = new Set(
    LOCODES.filter(
      (l) => kinds.includes(l.kind) && [l.name, ...l.aliases].some((n) => fold(n) === words),
    ).map((l) => l.code),
  );
  return hits.size === 1 ? [...hits][0]! : null;
}

/** "Jebel Ali" for AEJEA, null for a code the table does not have (M15: lanes said in port names). */
export function locodeName(code: string | null | undefined): string | null {
  if (!code) return null;
  const hit = LOCODES.find((l) => l.code === code.toUpperCase());
  return hit ? hit.name.replace(/\b\w/g, (c) => c.toUpperCase()) : null;
}

import type { Mode } from './enums';
import { exactLocode } from './locodes';

// Locations for pricing (02 §3.6 steps 2 and 6, 05 `locations`): what customers write ("DXB", "Frankfurt",
// "Jebel Ali", "دبي") to the UN/LOCODE the rate sheets use, by mode: a city means its airport for air and
// its port for sea. Groups let "Dubai" cover DXB and DWC. Pure data and code; the AI only reads the words.

type Kind = 'air' | 'sea' | 'city';

interface Place {
  code: string;
  kind: Kind;
  names: string[];
}

// Airports (IATA code as an alias), seaports, and inland cities trucks reach.
const PLACES: Place[] = [
  { code: 'AEDXB', kind: 'air', names: ['dxb', 'dubai', 'dubai airport', 'dubai international', 'دبي'] },
  { code: 'AEDWC', kind: 'air', names: ['dwc', 'dubai world central', 'al maktoum', 'jebel ali airport'] },
  { code: 'AEAUH', kind: 'air', names: ['auh', 'abu dhabi', 'أبوظبي', 'ابوظبي'] },
  { code: 'AESHJ', kind: 'air', names: ['shj', 'sharjah', 'الشارقة'] },
  {
    code: 'AEJEA',
    kind: 'sea',
    names: ['jebel ali', 'jabal ali', 'jea', 'dubai', 'jebel ali port', 'جبل علي', 'دبي'],
  },
  { code: 'AEKHL', kind: 'sea', names: ['khalifa', 'khalifa port', 'abu dhabi'] },
  { code: 'AESHJ', kind: 'sea', names: ['sharjah', 'port khalid'] },
  { code: 'AEKLF', kind: 'sea', names: ['khor fakkan', 'khorfakkan'] },
  { code: 'DEFRA', kind: 'air', names: ['fra', 'frankfurt', 'فرانكفورت'] },
  { code: 'GBLHR', kind: 'air', names: ['lhr', 'london', 'heathrow', 'لندن'] },
  { code: 'FRCDG', kind: 'air', names: ['cdg', 'paris', 'باريس'] },
  { code: 'NLAMS', kind: 'air', names: ['ams', 'amsterdam'] },
  { code: 'ITMXP', kind: 'air', names: ['mxp', 'milan', 'milano'] },
  { code: 'ESMAD', kind: 'air', names: ['mad', 'madrid'] },
  { code: 'TRIST', kind: 'air', names: ['ist', 'istanbul', 'إسطنبول', 'اسطنبول'] },
  { code: 'CHZRH', kind: 'air', names: ['zrh', 'zurich'] },
  { code: 'ATVIE', kind: 'air', names: ['vie', 'vienna'] },
  { code: 'BEBRU', kind: 'air', names: ['bru', 'brussels'] },
  { code: 'DKCPH', kind: 'air', names: ['cph', 'copenhagen'] },
  { code: 'SEARN', kind: 'air', names: ['arn', 'stockholm'] },
  { code: 'PLWAW', kind: 'air', names: ['waw', 'warsaw'] },
  { code: 'CZPRG', kind: 'air', names: ['prg', 'prague'] },
  { code: 'GRATH', kind: 'air', names: ['ath', 'athens'] },
  { code: 'USJFK', kind: 'air', names: ['jfk', 'new york', 'nyc'] },
  { code: 'USORD', kind: 'air', names: ['ord', 'chicago'] },
  { code: 'USLAX', kind: 'air', names: ['lax', 'los angeles'] },
  { code: 'USMIA', kind: 'air', names: ['mia', 'miami'] },
  { code: 'CAYYZ', kind: 'air', names: ['yyz', 'toronto'] },
  { code: 'BRGRU', kind: 'air', names: ['gru', 'sao paulo', 'são paulo'] },
  { code: 'INBOM', kind: 'air', names: ['bom', 'mumbai', 'bombay', 'مومباي'] },
  { code: 'INDEL', kind: 'air', names: ['del', 'delhi', 'new delhi'] },
  { code: 'INMAA', kind: 'air', names: ['maa', 'chennai', 'madras'] },
  { code: 'INBLR', kind: 'air', names: ['blr', 'bangalore', 'bengaluru'] },
  { code: 'INCCU', kind: 'air', names: ['ccu', 'kolkata', 'calcutta'] },
  { code: 'PKKHI', kind: 'air', names: ['khi', 'karachi', 'كراتشي'] },
  { code: 'PKLHE', kind: 'air', names: ['lhe', 'lahore'] },
  { code: 'BDDAC', kind: 'air', names: ['dac', 'dhaka'] },
  { code: 'LKCMB', kind: 'air', names: ['cmb', 'colombo'] },
  { code: 'NPKTM', kind: 'air', names: ['ktm', 'kathmandu'] },
  { code: 'SGSIN', kind: 'air', names: ['sin', 'singapore', 'سنغافورة'] },
  { code: 'THBKK', kind: 'air', names: ['bkk', 'bangkok'] },
  { code: 'MYKUL', kind: 'air', names: ['kul', 'kuala lumpur'] },
  { code: 'IDCGK', kind: 'air', names: ['cgk', 'jakarta'] },
  { code: 'PHMNL', kind: 'air', names: ['mnl', 'manila'] },
  { code: 'HKHKG', kind: 'air', names: ['hkg', 'hong kong'] },
  { code: 'CNPVG', kind: 'air', names: ['pvg', 'shanghai'] },
  { code: 'CNPEK', kind: 'air', names: ['pek', 'beijing'] },
  { code: 'CNCAN', kind: 'air', names: ['can', 'guangzhou'] },
  { code: 'CNSZX', kind: 'air', names: ['szx', 'shenzhen'] },
  { code: 'KRICN', kind: 'air', names: ['icn', 'seoul', 'incheon'] },
  { code: 'JPNRT', kind: 'air', names: ['nrt', 'tokyo'] },
  { code: 'AUSYD', kind: 'air', names: ['syd', 'sydney'] },
  { code: 'AUMEL', kind: 'air', names: ['mel', 'melbourne'] },
  { code: 'ZAJNB', kind: 'air', names: ['jnb', 'johannesburg'] },
  { code: 'KENBO', kind: 'air', names: ['nbo', 'nairobi', 'نيروبي'] },
  { code: 'ETADD', kind: 'air', names: ['add', 'addis ababa'] },
  { code: 'NGLOS', kind: 'air', names: ['los', 'lagos'] },
  { code: 'EGCAI', kind: 'air', names: ['cai', 'cairo', 'القاهرة'] },
  { code: 'MACMN', kind: 'air', names: ['cmn', 'casablanca'] },
  { code: 'KZALA', kind: 'air', names: ['ala', 'almaty'] },
  { code: 'UZTAS', kind: 'air', names: ['tas', 'tashkent'] },
  { code: 'AZGYD', kind: 'air', names: ['gyd', 'baku'] },
  { code: 'GETBS', kind: 'air', names: ['tbs', 'tbilisi'] },
  { code: 'BHBAH', kind: 'air', names: ['bah', 'bahrain', 'manama', 'البحرين'] },
  { code: 'KWKWI', kind: 'air', names: ['kwi', 'kuwait', 'الكويت'] },
  { code: 'OMMCT', kind: 'air', names: ['mct', 'muscat', 'مسقط'] },
  { code: 'QADOH', kind: 'air', names: ['doh', 'doha', 'الدوحة'] },
  { code: 'SARUH', kind: 'air', names: ['ruh', 'riyadh', 'الرياض'] },
  { code: 'SAJED', kind: 'air', names: ['jed', 'jeddah', 'jiddah', 'جدة'] },
  { code: 'SADMM', kind: 'air', names: ['dmm', 'dammam', 'الدمام'] },
  { code: 'JOAMM', kind: 'air', names: ['amm', 'amman', 'عمان'] },
  { code: 'LBBEY', kind: 'air', names: ['bey', 'beirut', 'بيروت'] },
  // Seaports.
  { code: 'CNSHA', kind: 'sea', names: ['shanghai', 'yangshan'] },
  { code: 'CNNGB', kind: 'sea', names: ['ningbo', 'beilun'] },
  { code: 'CNSHK', kind: 'sea', names: ['shekou', 'shenzhen'] },
  { code: 'CNTAO', kind: 'sea', names: ['qingdao', 'tsingtao'] },
  { code: 'CNTXG', kind: 'sea', names: ['xingang', 'tianjin'] },
  { code: 'CNXMN', kind: 'sea', names: ['xiamen'] },
  { code: 'KRPUS', kind: 'sea', names: ['busan', 'pusan'] },
  { code: 'SGSIN', kind: 'sea', names: ['singapore'] },
  { code: 'MYPKG', kind: 'sea', names: ['port klang', 'klang'] },
  { code: 'INNSA', kind: 'sea', names: ['nhava sheva', 'jnpt', 'mumbai', 'navi mumbai'] },
  { code: 'INMUN', kind: 'sea', names: ['mundra'] },
  { code: 'PKKHI', kind: 'sea', names: ['karachi', 'كراتشي'] },
  { code: 'LKCMB', kind: 'sea', names: ['colombo'] },
  { code: 'TRMER', kind: 'sea', names: ['mersin'] },
  { code: 'ITGOA', kind: 'sea', names: ['genoa', 'genova'] },
  { code: 'ESVLC', kind: 'sea', names: ['valencia'] },
  { code: 'DEHAM', kind: 'sea', names: ['hamburg'] },
  { code: 'NLRTM', kind: 'sea', names: ['rotterdam'] },
  { code: 'BEANR', kind: 'sea', names: ['antwerp', 'antwerpen'] },
  { code: 'GBFXT', kind: 'sea', names: ['felixstowe'] },
  { code: 'USNYC', kind: 'sea', names: ['new york', 'newark'] },
  { code: 'USHOU', kind: 'sea', names: ['houston'] },
  { code: 'BRSSZ', kind: 'sea', names: ['santos'] },
  { code: 'ZADUR', kind: 'sea', names: ['durban'] },
  { code: 'KEMBA', kind: 'sea', names: ['mombasa', 'nairobi'] },
  { code: 'TZDAR', kind: 'sea', names: ['dar es salaam', 'dar'] },
  { code: 'EGPSD', kind: 'sea', names: ['port said'] },
  { code: 'SAJED', kind: 'sea', names: ['jeddah', 'jiddah', 'جدة'] },
  { code: 'SADMM', kind: 'sea', names: ['dammam', 'الدمام'] },
  { code: 'OMSOH', kind: 'sea', names: ['sohar', 'صحار'] },
  { code: 'OMSLL', kind: 'sea', names: ['salalah'] },
  { code: 'QAHMD', kind: 'sea', names: ['hamad', 'doha'] },
  { code: 'BDCGP', kind: 'sea', names: ['chittagong', 'chattogram'] },
  { code: 'VNSGN', kind: 'sea', names: ['ho chi minh', 'saigon'] },
  { code: 'THLCH', kind: 'sea', names: ['laem chabang', 'bangkok'] },
  { code: 'IDJKT', kind: 'sea', names: ['jakarta', 'tanjung priok'] },
  { code: 'PHMNL', kind: 'sea', names: ['manila'] },
  { code: 'JPTYO', kind: 'sea', names: ['tokyo'] },
  { code: 'TWKHH', kind: 'sea', names: ['kaohsiung'] },
  { code: 'HKHKG', kind: 'sea', names: ['hong kong'] },
  { code: 'GRPIR', kind: 'sea', names: ['piraeus'] },
  { code: 'FRMRS', kind: 'sea', names: ['marseille'] },
  { code: 'PLGDN', kind: 'sea', names: ['gdansk'] },
  { code: 'DJJIB', kind: 'sea', names: ['djibouti'] },
  { code: 'MAPTM', kind: 'sea', names: ['tanger med', 'tangier'] },
  { code: 'NGAPP', kind: 'sea', names: ['apapa', 'lagos'] },
  // Cities trucks reach (road), and inland destinations a door delivery names.
  { code: 'SARUH', kind: 'city', names: ['riyadh', 'الرياض'] },
  { code: 'SADMM', kind: 'city', names: ['dammam', 'الدمام'] },
  { code: 'SAJED', kind: 'city', names: ['jeddah', 'جدة'] },
  { code: 'OMMCT', kind: 'city', names: ['muscat', 'مسقط'] },
  { code: 'OMSOH', kind: 'city', names: ['sohar'] },
  { code: 'OMSLL', kind: 'city', names: ['salalah'] },
  { code: 'KWKWI', kind: 'city', names: ['kuwait', 'kuwait city', 'الكويت'] },
  { code: 'BHBAH', kind: 'city', names: ['bahrain', 'manama'] },
  { code: 'QADOH', kind: 'city', names: ['doha', 'qatar'] },
  { code: 'JOAMM', kind: 'city', names: ['amman'] },
  { code: 'AEJEA', kind: 'city', names: ['jebel ali', 'جبل علي'] },
  { code: 'AEDXB', kind: 'city', names: ['dubai', 'دبي', 'al quoz'] },
];

// B282: the districts and free zones customers write as the pickup or delivery place ("delivery to Al
// Quoz", "our warehouse in JAFZA") are priced from their city's airport, port or truck point.
const DUBAI_AREAS = [
  'al quoz',
  'deira',
  'bur dubai',
  'al qusais',
  'ras al khor',
  'business bay',
  'dubai investment park',
  'dip',
  'jafza',
  'jebel ali free zone',
  'dubai south',
  'dubai silicon oasis',
  'al barsha',
  'karama',
  'al rashidiya',
  'dafza',
  'dubai airport free zone',
];
const ABU_DHABI_AREAS = ['mussafah', 'musaffah', 'kizad', 'icad', 'mafraq', 'al mafraq'];
const SHARJAH_AREAS = ['saif zone', 'hamriyah', 'industrial area sharjah'];
PLACES.push(
  { code: 'AEDXB', kind: 'air', names: DUBAI_AREAS },
  { code: 'AEJEA', kind: 'sea', names: DUBAI_AREAS },
  // A truck to JAFZA is a truck to Jebel Ali (the sea list); "al quoz" is already a Dubai truck point.
  {
    code: 'AEDXB',
    kind: 'city',
    names: DUBAI_AREAS.filter((n) => !['al quoz', 'jafza', 'jebel ali free zone'].includes(n)),
  },
  { code: 'AEAUH', kind: 'air', names: ABU_DHABI_AREAS },
  { code: 'AEKHL', kind: 'sea', names: ABU_DHABI_AREAS },
  { code: 'AESHJ', kind: 'air', names: SHARJAH_AREAS },
  { code: 'AESHJ', kind: 'sea', names: SHARJAH_AREAS },
);

/** Location groups for rate lookup: a customer's "Dubai" covers both airports (02 §3.6 edge case 3). */
export const LOCATION_GROUPS: Record<string, string[]> = {
  AEDXB: ['AEDWC'],
  AEDWC: ['AEDXB'],
};

const normalize = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKC')
    .replace(/\b(door|delivery|port|airport|of|the|city|area)\b/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const KIND_FOR: Record<Mode, Kind[]> = {
  air: ['air'],
  sea_fcl: ['sea'],
  sea_lcl: ['sea'],
  road: ['city', 'sea', 'air'],
};

/**
 * The UN/LOCODE a customer's words mean for a mode: an exact code ("AEJEA"), an IATA code or a name of
 * the right kind of place. Longest names first, so "Jebel Ali airport" is not "Jebel Ali". Null when
 * unknown (a person then picks it).
 */
export function resolveLocation(text: string | null | undefined, mode: Mode): string | null {
  if (!text) return null;
  const compact = text.trim().toUpperCase().replace(/\s/g, '');
  const kinds = KIND_FOR[mode];
  const places = PLACES.filter((p) => kinds.includes(p.kind)).sort(
    (a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind),
  );
  if (/^[A-Z]{5}$/.test(compact) && PLACES.some((p) => p.code === compact)) return compact;
  const words = normalize(text);
  if (!words) return null;
  const all = places.flatMap((p) => p.names.map((n) => ({ code: p.code, name: normalize(n) })));
  const exact = all.find((n) => n.name === words);
  if (exact) return exact.code;
  // "Nairobi door delivery", "Frankfurt, Germany": the longest known name inside the words.
  const inside = all
    .filter((n) => n.name.length > 2 && new RegExp(`(^|\\s)${n.name}(\\s|$)`, 'u').test(words))
    .sort((a, b) => b.name.length - a.name.length)[0];
  if (inside) return inside.code;
  // A port or airport not on the pricing list, by its exact UN/LOCODE name ("Chennai", "Shuwaikh").
  return exactLocode(text, mode === 'air' ? 'air' : mode === 'road' ? 'road' : 'sea');
}

/** UAE codes start with AE: a lane from the UAE is an export, into it an import (02 §3.6 step 8). */
export function laneDirection(
  originCode: string | null,
  destinationCode: string | null,
): 'export' | 'import' | 'cross_trade' {
  const fromUae = originCode?.startsWith('AE') ?? false;
  const toUae = destinationCode?.startsWith('AE') ?? false;
  if (fromUae && !toUae) return 'export';
  if (toUae && !fromUae) return 'import';
  return fromUae ? 'export' : 'cross_trade';
}

/**
 * Every route a request names (02 §3.6 edge case 7: several routes in one email): "DXB to Frankfurt and
 * DXB to Riyadh", "Dubai to Frankfurt and Riyadh", "DXB → FRA, DXB → LHR". Only known places joined by
 * "to", an arrow or a dash count, so a city merely mentioned is never a route.
 */
export function routesIn(text: string, mode: Mode): Array<{ origin: string; destination: string }> {
  const kinds = KIND_FOR[mode];
  const lower = text.toLowerCase().normalize('NFKC');
  const names = PLACES.filter((p) => kinds.includes(p.kind))
    .sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind))
    .flatMap((p) => p.names.map((n) => ({ code: p.code, name: n.toLowerCase() })));
  // Each place mentioned, longest name first where names overlap ("dubai world central" over "dubai").
  const found: Array<{ start: number; end: number; code: string }> = [];
  for (const { code, name } of [...names].sort((a, b) => b.name.length - a.name.length)) {
    const pattern = new RegExp(
      `(?<![\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`,
      'gu',
    );
    for (const m of lower.matchAll(pattern)) {
      const start = m.index;
      const end = start + m[0].length;
      if (!found.some((f) => start < f.end && end > f.start)) found.push({ start, end, code });
    }
  }
  found.sort((a, b) => a.start - b.start);
  const routes: Array<{ origin: string; destination: string }> = [];
  const add = (origin: string, destination: string) => {
    if (origin !== destination && !routes.some((r) => r.origin === origin && r.destination === destination))
      routes.push({ origin, destination });
  };
  let origin: string | null = null;
  for (let i = 1; i < found.length; i++) {
    const gap = lower.slice(found[i - 1]!.end, found[i]!.start).trim();
    if (/^(to|→|->|-|–|till|إلى|الى)$/.test(gap)) {
      origin = found[i - 1]!.code;
      add(origin, found[i]!.code);
    } else if (origin !== null && /^(,|and|&|, and|or|و)$/.test(gap)) {
      // "to Frankfurt and Riyadh": another destination from the same origin.
      add(origin, found[i]!.code);
    } else {
      origin = null;
    }
  }
  return routes;
}

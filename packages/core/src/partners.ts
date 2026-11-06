import { REGIONS_OF_COUNTRY, SERVICE_TAGS, type ServiceTag } from './freight/procurement';
import { SUPPLIER_TYPE_LABEL, SUPPLIER_TYPES, type SupplierType } from './freight/suppliers';
import { countryIn } from './locodes';
import { normalizeOrganizationName } from './names';
import { err, ok, type Result } from './result';

// B232: the partners the Procurement Officer asks for rates (02 §3.7 step 1), as a person enters them in
// Settings › Partners or imports them from a spreadsheet. A partner is an organisation of kind
// `partner_agent`; what it covers (country codes and regions), what it does (customs, door delivery,
// trucking) and "preferred" are its tags, exactly what `selectPartners` reads. Its own country counts as
// covered without being listed.

/** The regions `selectPartners` knows, with the words people use for them. */
export const PARTNER_REGIONS: Array<{ key: string; label: string }> = [
  { key: 'gcc', label: 'GCC' },
  { key: 'ksa', label: 'KSA' },
  { key: 'middle_east', label: 'Middle East' },
  { key: 'east_africa', label: 'East Africa' },
  { key: 'india', label: 'India' },
  { key: 'south_asia', label: 'South Asia' },
  { key: 'central_asia', label: 'Central Asia' },
  { key: 'asia', label: 'Asia' },
  { key: 'europe', label: 'Europe' },
  { key: 'latam', label: 'Latin America' },
];

export const SERVICE_LABELS: Record<ServiceTag, string> = {
  customs: 'Customs clearance',
  door_delivery: 'Door delivery',
  trucking: 'Trucking',
};

export interface PartnerInput {
  name: string;
  /** ISO 3166 alpha-2. */
  country: string;
  /** Other countries (codes) and regions (keys) the partner serves. */
  covers: string[];
  /** None: a general agent, asked for anything. */
  services: ServiceTag[];
  emails: string[];
  preferred: boolean;
  language: 'en' | 'ar';
  /** Shipping line, airline, NVOCC, overseas agent or trucker (B251); an agent when not said. */
  type?: SupplierType;
}

export interface PartnerFields {
  name: string;
  country: string;
  covers: string;
  services: string[];
  emails: string;
  preferred: boolean;
  language: string;
  type?: string;
}

const REGION_KEYS = new Set(Object.values(REGIONS_OF_COUNTRY).flat());
const fold = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ');

/**
 * Codes the runtime names that are not current ISO 3166-1 countries: retired ones ("FX" France, "SU"
 * Soviet Union, "YU", "ZR"…), groupings ("EU", "UN", "QO") and exceptional reservations. Left in, they
 * would win a name ("France" → FX) and `selectPartners`, which compares with FR, would never pick the
 * partner (review of B232).
 */
const NOT_COUNTRIES = new Set(
  'AC AN BU CP CQ CS DD DG DY EA EU EZ FX HV IC NH QO QU RH SU TA TP UK UN VD XA XB YD YU ZR ZZ'.split(' '),
);
/** What people write for countries whose English name is spelt otherwise. */
const COUNTRY_ALIASES: Record<string, string> = {
  uk: 'GB',
  britain: 'GB',
  'great britain': 'GB',
  england: 'GB',
  usa: 'US',
  us: 'US',
  america: 'US',
  'united states of america': 'US',
  korea: 'KR',
  'south korea': 'KR',
  'hong kong': 'HK',
  macau: 'MO',
  'ivory coast': 'CI',
  'czech republic': 'CZ',
  turkey: 'TR',
  holland: 'NL',
  burma: 'MM',
  uae: 'AE',
  ksa: 'SA',
};

let codes: Map<string, string> | null = null;
/** English country names to current codes, from the runtime's own list ("Germany" → DE). */
function countryNames(): Map<string, string> {
  if (codes) return codes;
  codes = new Map();
  const display = new Intl.DisplayNames(['en'], { type: 'region' });
  for (let a = 65; a <= 90; a++)
    for (let b = 65; b <= 90; b++) {
      const code = String.fromCharCode(a, b);
      if (NOT_COUNTRIES.has(code)) continue;
      const name = display.of(code);
      if (name && name !== code && name !== 'Unknown Region') codes.set(fold(name), code);
    }
  return codes;
}

let current: Set<string> | null = null;
const isCountry = (code: string) => (current ??= new Set(countryNames().values())).has(code);

/** "KE", "ke", "Kenya" or "UK" → a current ISO code ("UK" → GB); null for anything else. */
export function countryCode(text: string): string | null {
  const t = text.trim();
  const alias = COUNTRY_ALIASES[fold(t)];
  if (alias) return alias;
  if (/^[A-Za-z]{2}$/.test(t)) {
    const code = t.toUpperCase();
    return isCountry(code) ? code : null;
  }
  const named = countryNames().get(fold(t)) ?? countryIn(t);
  return named && isCountry(named) ? named : null;
}

function regionKey(text: string): string | null {
  const f = fold(text);
  const region = PARTNER_REGIONS.find((r) => fold(r.key) === f || fold(r.label) === f);
  return region && REGION_KEYS.has(region.key) ? region.key : null;
}

/** "East Africa, TZ; Uganda" → ["east_africa", "TZ", "UG"]; unknown places are named. */
export function parseCovers(text: string): Result<string[], string> {
  const out: string[] = [];
  const unknown: string[] = [];
  for (const raw of text.split(/[,;|/\n]+/)) {
    const item = raw.trim();
    if (!item) continue;
    const found = regionKey(item) ?? countryCode(item);
    if (found) {
      if (!out.includes(found)) out.push(found);
    } else unknown.push(item);
  }
  return unknown.length ? err(`Unknown country or region: ${unknown.join(', ')}`) : ok(out);
}

const SERVICE_WORDS: Record<string, ServiceTag> = {
  customs: 'customs',
  'customs clearance': 'customs',
  clearance: 'customs',
  'door delivery': 'door_delivery',
  delivery: 'door_delivery',
  'door to door': 'door_delivery',
  trucking: 'trucking',
  transport: 'trucking',
  road: 'trucking',
};

function serviceOf(text: string): ServiceTag | null {
  const f = fold(text);
  return (SERVICE_TAGS as readonly string[]).includes(f.replace(/ /g, '_'))
    ? (f.replace(/ /g, '_') as ServiceTag)
    : (SERVICE_WORDS[f] ?? null);
}

const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[a-z]{2,}$/i;

/** The form's or a spreadsheet row's values, checked field by field. */
export function validatePartner(
  f: PartnerFields,
): { ok: true; value: PartnerInput } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const name = f.name.trim().replace(/\s+/g, ' ');
  if (name.length < 2) errors.name = 'Give the partner’s name';
  else if (name.length > 160) errors.name = 'At most 160 characters';
  const country = countryCode(f.country);
  if (!country) errors.country = 'A country, like KE or Kenya';
  const covers = parseCovers(f.covers);
  if (!covers.ok) errors.covers = covers.error;
  const services: ServiceTag[] = [];
  const badServices: string[] = [];
  for (const s of f.services
    .flatMap((x) => x.split(/[,;|/]+/))
    .map((x) => x.trim())
    .filter(Boolean)) {
    const tag = serviceOf(s);
    if (tag) {
      if (!services.includes(tag)) services.push(tag);
    } else badServices.push(s);
  }
  if (badServices.length) errors.services = `Unknown service: ${badServices.join(', ')}`;
  const emails = [
    ...new Set(
      f.emails
        // "Rates Desk <rates@partner.com>" is the address in the brackets.
        .replace(/[^<>,;]*<([^<>]+)>/g, ' $1 ')
        .split(/[\s,;]+/)
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
  const badEmails = emails.filter((e) => !EMAIL.test(e));
  if (badEmails.length) errors.emails = `Not an email address: ${badEmails.join(', ')}`;
  else if (emails.length === 0) errors.emails = 'At least one email: the rate requests go there';
  else if (emails.length > 10) errors.emails = 'At most 10 emails';
  const language = fold(f.language || 'en');
  const lang = ['en', 'english'].includes(language)
    ? 'en'
    : ['ar', 'arabic'].includes(language)
      ? 'ar'
      : null;
  if (!lang) errors.language = 'English or Arabic';
  const type = supplierTypeFrom(f.type ?? '');
  if (!type) errors.type = 'Shipping line, airline, NVOCC, agent, trucker or customs broker';
  if (Object.keys(errors).length > 0 || !country || !covers.ok || !lang || !type)
    return { ok: false, errors };
  return {
    ok: true,
    value: {
      name,
      country,
      covers: covers.value,
      services,
      emails,
      preferred: f.preferred,
      language: lang,
      type,
    },
  };
}

/** "NVOCC", "shipping line", "Trucker" → the type; empty is an agent; anything else null. */
export function supplierTypeFrom(text: string): SupplierType | null {
  const t = fold(text);
  if (t === '') return 'agent';
  const words: Record<string, SupplierType> = {
    carrier: 'carrier',
    'shipping line': 'carrier',
    line: 'carrier',
    airline: 'airline',
    nvocc: 'nvocc',
    'co loader': 'nvocc',
    agent: 'agent',
    'overseas agent': 'agent',
    partner: 'agent',
    trucker: 'trucker',
    trucking: 'trucker',
    transporter: 'trucker',
    'customs broker': 'customs_broker',
    broker: 'customs_broker',
    'clearing agent': 'customs_broker',
  };
  return (SUPPLIER_TYPES as readonly string[]).includes(t) ? (t as SupplierType) : (words[t] ?? null);
}

export { SUPPLIER_TYPE_LABEL };

/** What the organisation's tags hold: covers first, then services, the type, then "preferred". */
export function partnerTags(
  p: Pick<PartnerInput, 'covers' | 'services' | 'preferred'> & { type?: SupplierType },
): string[] {
  return [
    ...new Set([
      ...p.covers,
      ...p.services,
      ...(p.type && p.type !== 'agent' ? [p.type] : []),
      ...(p.preferred ? ['preferred'] : []),
    ]),
  ];
}

/** The partner's covers, services and flag back from its tags (other tags are left alone). */
export function partnerFromTags(
  tags: readonly string[],
): Pick<PartnerInput, 'covers' | 'services' | 'preferred' | 'type'> {
  return {
    type: SUPPLIER_TYPES.find((t) => tags.includes(t)) ?? 'agent',
    covers: tags.filter((t) => REGION_KEYS.has(t) || /^[A-Z]{2}$/.test(t)),
    services: tags.filter((t): t is ServiceTag => (SERVICE_TAGS as readonly string[]).includes(t)),
    preferred: tags.includes('preferred'),
  };
}

/** "east_africa" → "East Africa", "TZ" → "Tanzania". */
export function coverLabel(cover: string): string {
  const region = PARTNER_REGIONS.find((r) => r.key === cover);
  if (region) return region.label;
  return new Intl.DisplayNames(['en'], { type: 'region' }).of(cover) ?? cover;
}

// ---------- Spreadsheet (CSV) import ----------

/** Rows of a CSV: quoted cells with commas, doubled quotes and line breaks; comma or semicolon. */
function csvRows(text: string): string[][] {
  const body = text.replace(/^\uFEFF/, '');
  const firstLine = body.split(/\r?\n/, 1)[0] ?? '';
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!;
    if (quoted) {
      if (c === '"' && body[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && body[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

const HEADERS: Record<keyof PartnerFields, RegExp> = {
  name: /^(partner( name)?|name|company( name)?|agent( name)?)$/,
  country: /^(country|country code)$/,
  covers: /^(covers|coverage|regions?|countries( covered)?|also covers)$/,
  services: /^(services?)$/,
  emails: /^(e-?mails?|e-?mail address(es)?)$/,
  preferred: /^(preferred|preferred partner)$/,
  language: /^(language)$/,
  type: /^(type|supplier type|kind)$/,
};

const YES = /^(yes|y|true|1|x|preferred)$/i;

/** A partner list from a spreadsheet saved as CSV: the partners it holds and each refused row with its line. */
export function parsePartnersCsv(text: string): {
  partners: PartnerInput[];
  errors: Array<{ line: number; message: string }>;
  /** Which optional columns the file has: a known partner keeps its stored values for the others. */
  columns: Record<'covers' | 'services' | 'preferred' | 'language' | 'type', boolean>;
} {
  const none = { covers: false, services: false, preferred: false, language: false, type: false };
  // Excel's plain "CSV" is the Windows code page: Arabic names would come out as "����" (U+FFFD).
  if (text.includes('\uFFFD'))
    return {
      partners: [],
      errors: [{ line: 1, message: 'The file is not UTF-8: in Excel, save it as “CSV UTF-8”' }],
      columns: none,
    };
  const lines = csvRows(text);
  const headerAt = lines.findIndex((r) => r.some((c) => c.trim() !== ''));
  if (headerAt < 0)
    return { partners: [], errors: [{ line: 1, message: 'The file is empty' }], columns: none };
  const header = lines[headerAt]!.map((h) => fold(h));
  const col = Object.fromEntries(
    (Object.keys(HEADERS) as Array<keyof PartnerFields>).map((k) => [
      k,
      header.findIndex((h) => HEADERS[k].test(h)),
    ]),
  ) as Record<keyof PartnerFields, number>;
  const columns = {
    covers: col.covers >= 0,
    services: col.services >= 0,
    preferred: col.preferred >= 0,
    language: col.language >= 0,
    type: col.type >= 0,
  };
  if (col.name < 0 || col.country < 0 || col.emails < 0)
    return {
      partners: [],
      errors: [{ line: headerAt + 1, message: 'The first row needs the columns Name, Country and Email' }],
      columns,
    };
  const partners: PartnerInput[] = [];
  const errors: Array<{ line: number; message: string }> = [];
  const seen = new Map<string, number>();
  // Line numbers as the spreadsheet shows them: blank rows still count.
  let line = 0;
  for (const raw of lines) {
    line++;
    if (line <= headerAt + 1 || !raw.some((c) => c.trim() !== '')) continue;
    const get = (k: keyof PartnerFields) => (col[k] >= 0 ? (raw[col[k]] ?? '') : '');
    const name = get('name').trim();
    const r = validatePartner({
      name,
      country: get('country'),
      covers: get('covers'),
      services: [get('services')],
      emails: get('emails'),
      preferred: YES.test(get('preferred').trim()),
      language: get('language'),
      type: get('type'),
    });
    // The database's own rule ("Acme Ltd" and "Acme LLC" are one company).
    const key = normalizeOrganizationName(name);
    if (!r.ok) {
      const first = Object.values(r.errors)[0];
      errors.push({ line, message: `${name || '(no name)'}: ${first ?? 'check the row'}` });
      continue;
    }
    if (seen.has(key)) {
      errors.push({ line, message: `${name}: already on line ${seen.get(key)}` });
      continue;
    }
    seen.set(key, line);
    partners.push(r.value);
  }
  return { partners, errors, columns };
}

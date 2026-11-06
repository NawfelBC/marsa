import { z } from 'zod';
import { MODES, type Mode } from '../enums';
import { LOCODES, locodeName } from '../locodes';
import { isFreeMailDomain, normalizeOrganizationName } from '../names';
import { PARTNER_REGIONS } from '../partners';
import type { Leg, LegKey } from './legs';
import { REGIONS_OF_COUNTRY } from './procurement';

// Per-leg supplier contacts (B271): one supplier company has several people, each for some legs, modes,
// lanes and kinds of cargo. A contact's coverage tags say which; an empty tag list means "any". For each
// leg a supplier is asked to price, code picks the contact(s) to write to, best first, with a reason a
// person can check, and the person can change it before anything is sent. Pure: the Procurement Officer,
// the supplier page's routing preview and the seed all call it.

/** The legs a contact can be tagged with: finer than the priced legs (`Leg`), see `serviceLegsOf`. */
export const SERVICE_LEGS = [
  'origin_pickup',
  'origin_customs',
  'main',
  'destination_customs',
  'destination_delivery',
  'warehousing',
] as const;
export type ServiceLeg = (typeof SERVICE_LEGS)[number];

export const SERVICE_LEG_LABEL: Record<ServiceLeg, string> = {
  origin_pickup: 'Origin pickup',
  origin_customs: 'Origin customs',
  main: 'Main leg',
  destination_customs: 'Destination customs',
  destination_delivery: 'Destination delivery',
  warehousing: 'Warehousing',
};

export const CARGO_TYPES = ['general', 'dangerous_goods', 'reefer', 'out_of_gauge'] as const;
export type CargoType = (typeof CARGO_TYPES)[number];

export const CARGO_TYPE_LABEL: Record<CargoType, string> = {
  general: 'General cargo',
  dangerous_goods: 'Dangerous goods',
  reefer: 'Reefer',
  out_of_gauge: 'Out of gauge / project',
};

export const CONTACT_MODE_LABEL: Record<Mode, string> = {
  sea_fcl: 'Sea FCL',
  sea_lcl: 'Sea LCL',
  air: 'Air',
  road: 'Road',
};

export const LANE_SIDES = ['origin', 'destination', 'any'] as const;
export type LaneSide = (typeof LANE_SIDES)[number];
export const LANE_LEVELS = ['port', 'city', 'country', 'region'] as const;
export type LaneLevel = (typeof LANE_LEVELS)[number];

/**
 * A place a contact covers: a port or airport (UN/LOCODE, or an IATA code turned into one), a city
 * (its UN/LOCODE), a country (ISO code) or a region ("gcc"). `side` says whether it is where the cargo
 * starts, ends, or either.
 */
export interface LaneTag {
  side: LaneSide;
  level: LaneLevel;
  code: string;
}

export interface ContactCoverage {
  modes: Mode[];
  legs: ServiceLeg[];
  lanes: LaneTag[];
  cargo: CargoType[];
}

export const EMPTY_COVERAGE: ContactCoverage = { modes: [], legs: [], lanes: [], cargo: [] };

const REGION_KEYS = PARTNER_REGIONS.map((r) => r.key);

const LaneTagSchema = z.strictObject({
  side: z.enum(LANE_SIDES),
  level: z.enum(LANE_LEVELS),
  code: z.string().trim().min(2).max(20),
});

export const ContactCoverageSchema = z.strictObject({
  modes: z.array(z.enum(MODES)).max(MODES.length).default([]),
  legs: z.array(z.enum(SERVICE_LEGS)).max(SERVICE_LEGS.length).default([]),
  lanes: z.array(LaneTagSchema).max(20).default([]),
  cargo: z.array(z.enum(CARGO_TYPES)).max(CARGO_TYPES.length).default([]),
});

/** Coverage as stored (jsonb): anything unreadable counts as no tags, never as a crash. */
export function coverageOf(raw: unknown): ContactCoverage {
  const parsed = ContactCoverageSchema.safeParse(raw ?? {});
  if (!parsed.success) return { ...EMPTY_COVERAGE };
  const c = parsed.data;
  return { modes: uniq(c.modes), legs: uniq(c.legs), lanes: uniqLanes(c.lanes), cargo: uniq(c.cargo) };
}

const uniq = <T>(xs: T[]): T[] => [...new Set(xs)];
const uniqLanes = (xs: LaneTag[]) =>
  xs.filter(
    (t, i) => xs.findIndex((u) => u.side === t.side && u.level === t.level && u.code === t.code) === i,
  );

export const hasTags = (c: ContactCoverage) =>
  c.modes.length + c.legs.length + c.lanes.length + c.cargo.length > 0;

// ---------- Places ----------

/** The city a port or airport is in, where that differs from its own code (Jebel Ali is in Dubai). */
const CITY_OF: Record<string, string> = {
  AEJEA: 'AEDXB',
  AEDWC: 'AEDXB',
  AEKHL: 'AEAUH',
  SAKAC: 'SADMM',
};

const cityOf = (code: string) => CITY_OF[code] ?? code;

/**
 * A lane tag as a person typed it: "DXB" (IATA) or "AEJEA" (port), "Dubai" level city ("AEDXB"), "AE"
 * (country), "GCC" or "gcc" (region). The level follows the code's shape unless a city is asked for.
 * Null when it is none of those.
 */
export function laneTagFrom(input: { side: LaneSide; code: string; city?: boolean }): LaneTag | null {
  const raw = input.code.trim();
  if (!raw) return null;
  const lower = raw.toLowerCase().replace(/\s+/g, '_');
  const region = REGION_KEYS.find(
    (k) => k === lower || PARTNER_REGIONS.find((r) => r.key === k)?.label.toLowerCase() === raw.toLowerCase(),
  );
  if (region) return { side: input.side, level: 'region', code: region };
  const upper = raw.toUpperCase();
  if (/^[A-Z]{2}$/.test(upper)) return { side: input.side, level: 'country', code: upper };
  const name = raw.toLowerCase();
  // A known code, then a name or alias ("Dubai" is five letters but not a code), then an IATA code
  // ("DXB"), then any code-shaped text (the bundled table does not list every port).
  const code =
    LOCODES.find((l) => l.code === upper)?.code ??
    LOCODES.find((l) => l.name.toLowerCase() === name || l.aliases.includes(name))?.code ??
    (/^[A-Z]{3}$/.test(upper)
      ? (LOCODES.find((l) => (l.kind === 'A' || l.kind === 'B') && l.code.slice(2) === upper)?.code ?? null)
      : /^[A-Z]{2}[A-Z0-9]{3}$/.test(upper)
        ? upper
        : null);
  if (!code) return null;
  return { side: input.side, level: input.city ? 'city' : 'port', code: input.city ? cityOf(code) : code };
}

const COUNTRY_SHORT: Record<string, string> = { AE: 'UAE', SA: 'KSA', GB: 'UK', US: 'USA' };

/** "Jebel Ali", "DXB", "Dubai", "UAE", "GCC": a tag in the words of the trade. */
export function laneTagLabel(tag: LaneTag): string {
  switch (tag.level) {
    case 'region':
      return PARTNER_REGIONS.find((r) => r.key === tag.code)?.label ?? tag.code;
    case 'country':
      return (
        COUNTRY_SHORT[tag.code] ?? new Intl.DisplayNames(['en'], { type: 'region' }).of(tag.code) ?? tag.code
      );
    case 'city':
      return locodeName(tag.code) ?? tag.code;
    case 'port': {
      const row = LOCODES.find((l) => l.code === tag.code);
      return row?.kind === 'A' ? tag.code.slice(2) : (row?.name ?? tag.code);
    }
  }
}

/** "From Jebel Ali", "To KSA", "UAE": the tag with its side, for chips. */
export function laneTagText(tag: LaneTag): string {
  const label = laneTagLabel(tag);
  return tag.side === 'origin' ? `From ${label}` : tag.side === 'destination' ? `To ${label}` : label;
}

export interface Place {
  /** UN/LOCODE when known. */
  code: string | null;
  /** ISO country code when known. */
  country: string | null;
}

const LEVEL_SCORE: Record<LaneLevel, number> = { port: 4, city: 3, country: 2, region: 1 };

function placeMatches(tag: LaneTag, place: Place): boolean {
  const country = place.country ?? place.code?.slice(0, 2) ?? null;
  switch (tag.level) {
    case 'port':
      return place.code === tag.code;
    case 'city':
      return place.code !== null && (place.code === tag.code || cityOf(place.code) === tag.code);
    case 'country':
      return country === tag.code;
    case 'region':
      return country !== null && (REGIONS_OF_COUNTRY[country] ?? []).includes(tag.code);
  }
}

// ---------- Matching a leg ----------

/** The finer legs a priced leg is made of: the origin leg is pickup and export customs (B260). */
export function serviceLegsOf(leg: LegKey, covers: readonly Leg[] = []): ServiceLeg[] {
  const of = (l: Leg): ServiceLeg[] =>
    l === 'origin'
      ? ['origin_pickup', 'origin_customs']
      : l === 'main'
        ? ['main']
        : l === 'destination_clearance'
          ? ['destination_customs']
          : ['destination_delivery'];
  return leg === 'bundle' ? uniq(covers.flatMap(of)) : of(leg);
}

/** The kinds of cargo in a quote's cargo: dangerous goods, reefer, out of gauge, or general. */
export function cargoTypesOf(cargo: Record<string, unknown>): CargoType[] {
  const special = (cargo.special ?? null) as { kind?: unknown } | null;
  const kind = typeof special?.kind === 'string' ? special.kind : null;
  const dg = (cargo.dg ?? null) as { unNumber?: unknown } | null;
  const types: CargoType[] = [];
  if (
    cargo.isHazardous === true ||
    kind === 'dg' ||
    (typeof cargo.unNumber === 'string' && cargo.unNumber.trim() !== '') ||
    (typeof dg?.unNumber === 'string' && dg.unNumber.trim() !== '')
  )
    types.push('dangerous_goods');
  if (cargo.temperatureControlled === true || kind === 'reefer') types.push('reefer');
  if (kind === 'oog' || kind === 'project') types.push('out_of_gauge');
  return types.length ? types : ['general'];
}

export interface RouteNeed {
  mode: Mode;
  /** The priced leg, and for a bundle the legs it covers. */
  leg: LegKey;
  covers?: readonly Leg[];
  origin: Place;
  destination: Place;
  cargo: readonly CargoType[];
}

export interface RoutableContact {
  id: string;
  name: string;
  email: string | null;
  active: boolean;
  isDefault: boolean;
  /** 1 is the first choice. */
  priority: number;
  coverage: ContactCoverage;
  /** Rate requests sent to them and answered, and their median reply time; absent without history. */
  stats?: { asked: number; answered: number; medianReplyHours: number | null } | null;
}

interface Match {
  contact: RoutableContact;
  lane: { score: number; tag: LaneTag | null; matched: number };
  legs: ServiceLeg[];
  fullLeg: boolean;
}

/** Which ends of the lane a leg's work is at: a pickup at the origin, the main leg spans both. */
function sidesOf(leg: LegKey): Array<'origin' | 'destination'> {
  if (leg === 'origin') return ['origin'];
  if (leg === 'destination_clearance' || leg === 'destination_delivery') return ['destination'];
  return ['origin', 'destination'];
}

function laneMatch(tags: LaneTag[], need: RouteNeed): Match['lane'] | null {
  if (tags.length === 0) return { score: 0, tag: null, matched: 0 };
  let best: LaneTag | null = null;
  let matched = 0;
  for (const tag of tags) {
    const hit = sidesOf(need.leg).some(
      (side) => (tag.side === 'any' || tag.side === side) && placeMatches(tag, need[side]),
    );
    if (!hit) continue;
    matched += 1;
    if (!best || LEVEL_SCORE[tag.level] > LEVEL_SCORE[best.level]) best = tag;
  }
  return best ? { score: LEVEL_SCORE[best.level], tag: best, matched } : null;
}

function matchOf(contact: RoutableContact, need: RouteNeed): Match | null {
  const c = contact.coverage;
  if (c.modes.length && !c.modes.includes(need.mode)) return null;
  const wanted = serviceLegsOf(need.leg, need.covers);
  const legs = c.legs.length ? wanted.filter((l) => c.legs.includes(l)) : wanted;
  if (legs.length === 0) return null;
  if (c.cargo.length && !need.cargo.every((t) => c.cargo.includes(t))) return null;
  const lane = laneMatch(c.lanes, need);
  if (!lane) return null;
  return { contact, lane, legs, fullLeg: legs.length === wanted.length };
}

/** How many of mode, leg and cargo a contact is tagged for (each matched, or it would not be here). */
const tagged = (c: RoutableContact) =>
  Number(c.coverage.modes.length > 0) +
  Number(c.coverage.legs.length > 0) +
  Number(c.coverage.cargo.length > 0);

const replyRate = (c: RoutableContact) =>
  c.stats && c.stats.asked > 0 ? c.stats.answered / c.stats.asked : 0.5;
const replyHours = (c: RoutableContact) => c.stats?.medianReplyHours ?? 12;

/**
 * Best first (B271): the most specific lane (port or airport, city, country, region, untagged), then the
 * contact tagged for more of mode, leg and cargo (a desk set up for the work before the company mailbox),
 * then a contact covering the whole leg before one covering part of it (export customs only, for pickup
 * and export customs), then priority (1 first), then the default contact, then reply rate and speed where
 * known, then name.
 */
function compare(a: Match, b: Match): number {
  return (
    b.lane.score - a.lane.score ||
    b.lane.matched - a.lane.matched ||
    tagged(b.contact) - tagged(a.contact) ||
    Number(b.fullLeg) - Number(a.fullLeg) ||
    a.contact.priority - b.contact.priority ||
    Number(b.contact.isDefault) - Number(a.contact.isDefault) ||
    replyRate(b.contact) - replyRate(a.contact) ||
    replyHours(a.contact) - replyHours(b.contact) ||
    a.contact.name.localeCompare(b.contact.name)
  );
}

function reasonOf(m: Match, need: RouteNeed): string {
  const c = m.contact.coverage;
  const parts: string[] = [];
  if (c.modes.length) parts.push(CONTACT_MODE_LABEL[need.mode]);
  if (c.legs.length) {
    const label = m.legs.map((l) => SERVICE_LEG_LABEL[l]).join(' + ');
    parts.push(m.fullLeg ? label : `${label} only`);
  }
  if (m.lane.tag) parts.push(laneTagLabel(m.lane.tag));
  const special = need.cargo.filter((t) => t !== 'general');
  if (c.cargo.length)
    parts.push((special.length ? special : ['general' as const]).map((t) => CARGO_TYPE_LABEL[t]).join(', '));
  if (parts.length === 0) parts.push('No tags: covers every leg');
  parts.push(`priority ${m.contact.priority}`);
  return parts.join(' · ');
}

export interface RoutedContact {
  /** Null for a supplier with no contacts at all: its company address is used. */
  id: string | null;
  name: string;
  email: string;
  reason: string;
}

export interface ContactRouting {
  /**
   * `matched`: tagged (or untagged) contacts fit; `fallback`: none did, the default is used; `needs_pick`:
   * nobody to ask; `override`: a person chose the contact.
   */
  kind: 'matched' | 'fallback' | 'needs_pick' | 'override';
  picks: RoutedContact[];
  /** The flag shown with a fallback or a missing contact, else null. */
  note: string | null;
}

export const FALLBACK_NOTE = 'Fallback: no contact tagged for this leg';
export const NO_CONTACTS_NOTE = 'No contacts set up: the company address';
export const NEEDS_PICK_NOTE = 'Needs a human pick: no contact tagged for this leg and no default contact';

/**
 * The contact(s) of one supplier to ask for one leg (B271). Inactive contacts and contacts without an
 * email are never picked. Up to `top` matching contacts, best first; none matching: the supplier's
 * default contact, flagged; no active default either: a person picks.
 */
export function routeContacts(
  contacts: readonly RoutableContact[],
  need: RouteNeed,
  options: { top?: number } = {},
): ContactRouting {
  const top = Math.max(1, Math.min(5, Math.floor(options.top ?? 1)));
  const usable = contacts.filter((c) => c.active && c.email);
  const matches = usable
    .map((c) => matchOf(c, need))
    .filter((m): m is Match => m !== null)
    .sort(compare);
  if (matches.length)
    return {
      kind: 'matched',
      picks: matches.slice(0, top).map((m) => ({
        id: m.contact.id,
        name: m.contact.name,
        email: m.contact.email!,
        reason: reasonOf(m, need),
      })),
      note: null,
    };
  const fallback = usable.find((c) => c.isDefault);
  if (fallback)
    return {
      kind: 'fallback',
      picks: [
        {
          id: fallback.id,
          name: fallback.name,
          email: fallback.email!,
          reason: `${FALLBACK_NOTE} · default contact`,
        },
      ],
      note: FALLBACK_NOTE,
    };
  return { kind: 'needs_pick', picks: [], note: NEEDS_PICK_NOTE };
}

// ---------- A person's input ----------

export const ContactInput = z.strictObject({
  name: z.string().trim().min(1, 'Add a name').max(200),
  email: z.string().trim().toLowerCase().max(320).pipe(z.email('Not an email address')),
  phone: z
    .string()
    .trim()
    .max(40)
    .transform((v) => v || null)
    .nullable()
    .default(null),
  roleTitle: z
    .string()
    .trim()
    .max(200)
    .transform((v) => v || null)
    .nullable()
    .default(null),
  notes: z
    .string()
    .trim()
    .max(2000)
    .transform((v) => v || null)
    .nullable()
    .default(null),
  priority: z.coerce
    .number()
    .int('Priority is a whole number')
    .min(1, 'Priority starts at 1')
    .max(99)
    .default(1),
  coverage: ContactCoverageSchema.default({ modes: [], legs: [], lanes: [], cargo: [] }),
});
export type ContactInput = z.infer<typeof ContactInput>;

/**
 * Lane tags typed as text, one per line or comma: "from AEJEA", "to KSA", "DXB", "city Dubai", "gcc".
 * Returns the tags, or the parts code could not read.
 */
export function parseLaneTags(text: string): { tags: LaneTag[]; unknown: string[] } {
  const tags: LaneTag[] = [];
  const unknown: string[] = [];
  for (const part of text
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean)) {
    const m = /^(?:(from|to|origin|destination)\s+)?(?:(city)\s+)?(.+)$/i.exec(part);
    const sideWord = m?.[1]?.toLowerCase();
    const side: LaneSide =
      sideWord === 'from' || sideWord === 'origin'
        ? 'origin'
        : sideWord === 'to' || sideWord === 'destination'
          ? 'destination'
          : 'any';
    const tag = laneTagFrom({ side, code: m?.[3] ?? part, city: Boolean(m?.[2]) });
    if (tag) tags.push(tag);
    else unknown.push(part);
  }
  return { tags: uniqLanes(tags), unknown };
}

/** The lane tags as `parseLaneTags` reads them back. */
export function laneTagsText(tags: readonly LaneTag[]): string {
  return tags
    .map((t) => {
      const side = t.side === 'origin' ? 'from ' : t.side === 'destination' ? 'to ' : '';
      const city = t.level === 'city' ? 'city ' : '';
      return `${side}${city}${t.code}`;
    })
    .join(', ');
}

// ---------- Suggestions from past emails (rate memory) ----------

export interface QuotedLane {
  mode: Mode;
  originCode: string | null;
  destinationCode: string | null;
}

/**
 * Tags suggested from what a sender quoted before (B271): the modes, the main leg (rate memory holds
 * freight prices), and the ports they quoted from and to (at most three each, most quoted first). Only a
 * suggestion: a person confirms or edits it on the supplier page.
 */
export function suggestCoverage(quoted: readonly QuotedLane[]): ContactCoverage | null {
  if (quoted.length === 0) return null;
  const count = (xs: Array<string | null>) => {
    const m = new Map<string, number>();
    for (const x of xs) if (x) m.set(x, (m.get(x) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k);
  };
  const modes = count(quoted.map((q) => q.mode)) as Mode[];
  const origins = count(quoted.map((q) => q.originCode)).slice(0, 3);
  const destinations = count(quoted.map((q) => q.destinationCode)).slice(0, 3);
  return {
    modes: MODES.filter((m) => modes.includes(m)),
    legs: ['main'],
    lanes: [
      ...origins.map((code) => ({ side: 'origin' as const, level: 'port' as const, code })),
      ...destinations.map((code) => ({ side: 'destination' as const, level: 'port' as const, code })),
    ],
    cargo: [],
  };
}

/** "Sea FCL · Main leg · From Jebel Ali · To Rotterdam": coverage in one line, or "Any leg, mode and lane". */
export function coverageText(c: ContactCoverage): string {
  const parts = [
    ...c.modes.map((m) => CONTACT_MODE_LABEL[m]),
    ...c.legs.map((l) => SERVICE_LEG_LABEL[l]),
    ...c.lanes.map(laneTagText),
    ...c.cargo.map((t) => CARGO_TYPE_LABEL[t]),
  ];
  return parts.length ? parts.join(' · ') : 'Any leg, mode and lane';
}

export interface SupplierIdentity {
  id: string;
  name: string;
  emails: readonly string[];
  emailDomains: readonly string[];
}

/**
 * The supplier company a past email's sender works for (B271): by their address on file, then their
 * company's email domain (not a free-mail one: two Gmail senders are not one company), then the company
 * named in their signature. Null when none fits: code never guesses a company.
 */
export function supplierOfSender(
  sender: { email: string; signatureCompany: string | null },
  suppliers: readonly SupplierIdentity[],
): string | null {
  const email = sender.email.trim().toLowerCase();
  const domain = email.split('@')[1] ?? '';
  const byEmail = suppliers.find((s) => s.emails.some((e) => e.toLowerCase() === email));
  if (byEmail) return byEmail.id;
  if (domain && !isFreeMailDomain(domain)) {
    const byDomain = suppliers.find(
      (s) =>
        s.emailDomains.some((d) => d.toLowerCase() === domain) ||
        s.emails.some((e) => e.toLowerCase().split('@')[1] === domain),
    );
    if (byDomain) return byDomain.id;
  }
  const company = sender.signatureCompany ? normalizeOrganizationName(sender.signatureCompany) : '';
  if (company.length < 3) return null;
  const named = suppliers.filter((s) => normalizeOrganizationName(s.name) === company);
  return named.length === 1 ? named[0]!.id : null;
}

/**
 * The routing for one supplier's leg (B271), as the Procurement Officer uses it: its contacts routed, or,
 * for a supplier with no contacts at all (one added before contacts existed, by a path that adds none),
 * its first company address, flagged.
 */
export function routeSupplier(
  supplier: { name: string; emails: readonly string[]; contactsPerLeg?: number },
  contacts: readonly RoutableContact[] | undefined,
  need: RouteNeed,
): ContactRouting {
  if ((!contacts || contacts.length === 0) && supplier.emails[0])
    return {
      kind: 'fallback',
      picks: [{ id: null, name: supplier.name, email: supplier.emails[0], reason: NO_CONTACTS_NOTE }],
      note: NO_CONTACTS_NOTE,
    };
  return routeContacts(contacts ?? [], need, { top: supplier.contactsPerLeg ?? 1 });
}

/** A contact set up for this very leg: a match through its own leg or lane tags, not an untagged one. */
export function hasContactForLeg(contacts: readonly RoutableContact[] | undefined, need: RouteNeed): boolean {
  if (!contacts?.length) return false;
  const r = routeContacts(contacts, need, { top: 5 });
  return (
    r.kind === 'matched' &&
    r.picks.some((p) => {
      const c = contacts.find((x) => x.id === p.id);
      return Boolean(c && (c.coverage.legs.length > 0 || c.coverage.lanes.length > 0));
    })
  );
}

/**
 * A supplier that does not do this work (B275): every active contact is tagged for cargo (or modes) and
 * none takes this cargo (or mode), e.g. a line whose desks are general and reefer, for dangerous goods.
 * It is not picked for the leg; a person can still add it. A supplier with an untagged contact does it all.
 */
export function declinesWork(contacts: readonly RoutableContact[] | undefined, need: RouteNeed): boolean {
  const active = (contacts ?? []).filter((c) => c.active && c.email);
  if (active.length === 0) return false;
  const noCargo = active.every(
    (c) => c.coverage.cargo.length > 0 && !need.cargo.every((t) => c.coverage.cargo.includes(t)),
  );
  const noMode = active.every((c) => c.coverage.modes.length > 0 && !c.coverage.modes.includes(need.mode));
  return noCargo || noMode;
}

import { formatMoney } from '@marsa/core/format';
import { agoLabel } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import { localDateString } from '@marsa/core/time';
import { CUSTOMER_VIEWS, type CustomerQuery, type CustomerView } from './list-query';

// Customer figures in words (02 §2.13): balances per currency, the last shipment as a local day count,
// a search that matches the name people use.

export interface Balance {
  currency: string;
  openMinor: number;
  overdueMinor: number;
}

/** "AED 12,400" or "AED 12,400 · USD 1,200"; null when nothing is owed. */
export function balanceText(balances: Balance[], pick: 'openMinor' | 'overdueMinor'): string | null {
  const parts = balances.filter((b) => b[pick] > 0).map((b) => formatMoney(b[pick], b.currency));
  return parts.length > 0 ? parts.join(' · ') : null;
}

/** "Today", "Yesterday", "12 days ago", counted in the tenant's calendar days; null when never. */
export function lastShipmentText(at: Date | null, now: Date, timeZone: string): string | null {
  if (!at) return null;
  const day = (d: Date) => Date.parse(`${localDateString(d, timeZone)}T00:00:00Z`);
  const days = Math.round((day(now) - day(at)) / 86_400_000);
  return days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : `${days} days ago`;
}

/** A case- and accent-blind match on the names people use, the place, and every email and contact. */
export function matchesSearch(
  c: {
    name: string;
    city: string | null;
    country: string | null;
    emails?: string[];
    contactsText?: string;
  },
  q: string | undefined,
): boolean {
  const needle = fold(q ?? '');
  if (!needle) return true;
  return [
    displayOrganizationName(c.name),
    c.name,
    c.city ?? '',
    c.country ?? '',
    ...(c.emails ?? []),
    c.contactsText ?? '',
  ].some((v) => fold(v).includes(needle));
}

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

const MODE: Record<string, string> = { air: 'Air', sea_fcl: 'Sea FCL', sea_lcl: 'Sea LCL', road: 'Road' };

/** "10% · floor 8%" applied to "Air" or "DXB → FRA" or "All their quotes". */
export function marginRuleText(r: {
  scope: string;
  mode: string | null;
  originCode: string | null;
  destinationCode: string | null;
  markupValue: number;
  floorPercent: number | null;
}): { appliesTo: string; margin: string } {
  const appliesTo =
    r.scope === 'lane'
      ? `${r.originCode ?? '—'} → ${r.destinationCode ?? '—'}`
      : r.mode
        ? (MODE[r.mode] ?? r.mode)
        : 'All their quotes';
  return {
    appliesTo,
    margin: `${r.markupValue}%${r.floorPercent === null ? '' : ` · floor ${r.floorPercent}%`}`,
  };
}

/** Comma- or line-separated values from a form field, trimmed, without blanks or repeats. */
export function listField(raw: string): string[] {
  return [
    ...new Set(
      raw
        .split(/[,\n]/)
        .map((v) => v.trim())
        .filter(Boolean),
    ),
  ];
}

export type Tone = 'accent' | 'warn' | 'crit' | 'ok' | 'info' | 'muted';

/** What a customer row says in its Notes column (design/screens/Customers), and how high it ranks. */
export interface CustomerNote {
  text: string;
  tone: Tone;
  /** Lower ranks first: blocking shipment problems, then what waits on the team, then what is moving. */
  rank: number;
}

export interface CustomerNoteInput {
  /** The customer's most urgent shipment that needs attention (urgency 1–4, B32). */
  shipment: { ref: string; label: string; tone: Tone; urgency: number } | null;
  quoteInProgress: { status: string; at: Date } | null;
  followupDrafted: boolean;
  /** "AED 4,200", when part of the balance is past due. */
  overdue: string | null;
  /** The Sales Coordinator's "6 containers a month" when the customer has gone quiet. */
  quiet: { usually: string } | null;
}

/** "Invoice missing" → "invoice missing"; "B/L weight mismatch" keeps its capitals. */
const lowerFirst = (s: string) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

/** "2 h ago", "yesterday", "5 days ago", in the tenant's calendar days. */
function sinceText(at: Date, now: Date, timeZone: string): string {
  const day = (d: Date) => Date.parse(`${localDateString(d, timeZone)}T00:00:00Z`);
  const days = Math.round((day(now) - day(at)) / 86_400_000);
  return days <= 0 ? agoLabel(at, now) : days === 1 ? 'yesterday' : `${days} days ago`;
}

/** The one thing worth saying about a customer, or null when nothing is going on. */
export function customerNote(c: CustomerNoteInput, now: Date, timeZone: string): CustomerNote | null {
  const sh = c.shipment;
  if (sh && sh.urgency <= 2) return { text: `${sh.ref} ${lowerFirst(sh.label)}`, tone: sh.tone, rank: 1 };
  const q = c.quoteInProgress;
  if (q?.status === 'pending_approval') return { text: 'Quote awaiting approval', tone: 'accent', rank: 2 };
  if (sh) return { text: `${sh.ref} ${lowerFirst(sh.label)}`, tone: sh.tone, rank: 3 };
  if (c.overdue) return { text: `${c.overdue} overdue`, tone: 'warn', rank: 4 };
  if (c.quiet) return { text: `Gone quiet · usually ${c.quiet.usually}`, tone: 'warn', rank: 5 };
  if (q?.status === 'needs_rates') return { text: 'Quote waiting for partner rates', tone: 'muted', rank: 6 };
  if (c.followupDrafted) return { text: 'Follow-up drafted', tone: 'muted', rank: 7 };
  if (q && q.status !== 'sent') return { text: 'Quote being priced', tone: 'muted', rank: 8 };
  if (q) return { text: `Quote sent ${sinceText(q.at, now, timeZone)}`, tone: 'muted', rank: 9 };
  return null;
}

export interface ListCustomer {
  name: string;
  city: string | null;
  country: string | null;
  emails: string[];
  contactsText: string;
  paymentTermsDays: number | null;
  activeShipments: number;
  marginRules: number;
  balances: Balance[];
  quiet: boolean;
  note: CustomerNote | null;
}

export interface CustomerListPage<T> {
  rows: T[];
  total: number;
  page: number;
  pageCount: number;
  pageSize: number;
  /** Each view's total under the search and filters being looked at, so a tab shows what it opens. */
  counts: Record<CustomerView, number>;
}

const IN_VIEW: Record<CustomerView, (c: ListCustomer) => boolean> = {
  all: () => true,
  shipping: (c) => c.activeShipments > 0,
  quiet: (c) => c.quiet,
  rules: (c) => c.marginRules > 0,
};

/** The list's rows: searched and filtered, counted per view, noted rows first, then by name, one page. */
export function customerListPage<T extends ListCustomer>(
  all: T[],
  query: CustomerQuery,
  pageSize: number,
): CustomerListPage<T> {
  const { search, terms, balance } = query.filter;
  const filtered = all.filter(
    (c) =>
      matchesSearch(c, search) &&
      (terms === undefined || (c.paymentTermsDays ?? 0) === terms) &&
      (balance === undefined ||
        c.balances.some((b) => (balance === 'overdue' ? b.overdueMinor : b.openMinor) > 0)),
  );
  const counts = Object.fromEntries(
    CUSTOMER_VIEWS.map((v) => [v, filtered.filter(IN_VIEW[v]).length]),
  ) as Record<CustomerView, number>;
  const rows = filtered
    .filter(IN_VIEW[query.view])
    .sort(
      (a, b) =>
        (a.note?.rank ?? 99) - (b.note?.rank ?? 99) ||
        displayOrganizationName(a.name).localeCompare(displayOrganizationName(b.name)),
    );
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = Math.min(query.page, pageCount);
  return {
    rows: rows.slice((page - 1) * pageSize, page * pageSize),
    total: rows.length,
    page,
    pageCount,
    pageSize,
    counts,
  };
}

/** "39%" of the quotes asked for this year that were won; null before the first. */
export function wonText(won: number, quotes: number): string | null {
  return quotes > 0 ? `${Math.round((won / quotes) * 100)}%` : null;
}

/** "Al Noor Trading" → "AN": the first letters of the first two words of the name people use. */
export function companyInitials(name: string): string {
  const words = name.split(/\s+/).filter((w) => /^\p{L}/u.test(w));
  return words.length === 0
    ? '?'
    : words
        .slice(0, 2)
        .map((w) => w.charAt(0).toUpperCase())
        .join('');
}

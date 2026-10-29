import { FLAG_CATEGORIES, type FlagCategory } from '@marsa/core/invoices';
import { addDays, localDateString, zonedTime } from '@marsa/core/time';
import type { supplierInvoicesRepo } from '@marsa/db';

// The Invoices list keeps its view, filters, page and period in the URL, like Quotes (shareable).

type Params = Record<string, string | string[] | undefined>;
type View = supplierInvoicesRepo.InvoiceView;
const one = (v: string | string[] | undefined) =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VIEWS: readonly string[] = ['review', 'ready', 'posted', 'all'];

export const RECEIVED = ['today', 'week', 'month'] as const;
export type Received = (typeof RECEIVED)[number];
export type InvoicePeriod = 'today' | 'month' | 'quarter';

export interface InvoiceFilterQuery {
  supplierId?: string | undefined;
  issue?: FlagCategory | undefined;
  received?: Received | undefined;
  search?: string | undefined;
}

export interface InvoiceQuery {
  view: View;
  filter: InvoiceFilterQuery;
  /** The figures beside the list. */
  period: InvoicePeriod;
  page: number;
}

export function parseInvoiceQuery(params: Params): InvoiceQuery {
  const view = one(params.view);
  const supplier = one(params.supplier);
  const issue = one(params.issue);
  const received = one(params.received);
  const period = one(params.period);
  const page = Number(one(params.page) ?? '1');
  return {
    view: view && VIEWS.includes(view) ? (view as View) : 'review',
    filter: {
      supplierId: supplier && UUID.test(supplier) ? supplier : undefined,
      issue: FLAG_CATEGORIES.find((c) => c === issue),
      received: RECEIVED.find((r) => r === received),
      search: one(params.q)?.slice(0, 80),
    },
    period: period === 'today' || period === 'quarter' ? period : 'month',
    page: Number.isInteger(page) && page > 0 ? page : 1,
  };
}

/** `/app/invoices?…` for a query, with overrides; the page resets unless given. */
export function invoicesHref(
  query: InvoiceQuery,
  overrides: Partial<InvoiceFilterQuery> & { view?: View; period?: InvoicePeriod; page?: number } = {},
): string {
  const view = overrides.view ?? query.view;
  const filter = { ...query.filter, ...overrides };
  const period = overrides.period ?? query.period;
  const search = new URLSearchParams();
  if (view !== 'review') search.set('view', view);
  if (filter.supplierId) search.set('supplier', filter.supplierId);
  if (filter.issue) search.set('issue', filter.issue);
  if (filter.received) search.set('received', filter.received);
  if (filter.search) search.set('q', filter.search);
  if (period !== 'month') search.set('period', period);
  if (overrides.page && overrides.page > 1) search.set('page', String(overrides.page));
  const s = search.toString();
  return s ? `/app/invoices?${s}` : '/app/invoices';
}

export function hasInvoiceFilters(filter: InvoiceFilterQuery): boolean {
  return Boolean(filter.supplierId || filter.issue || filter.received || filter.search);
}

/** `/app/invoices/all?status=posted&q=…` (the old full list's links): the matching view of the list. */
export function viewOfStatus(status: string | undefined): View {
  switch (status) {
    case 'flagged':
      return 'review';
    case 'ready_to_post':
    case 'pending_approval':
      return 'ready';
    case 'posted':
      return 'posted';
    default:
      return 'all';
  }
}

/** The first instant a "Received" filter keeps: today, the last 7 days, this calendar month. */
export function receivedFrom(received: Received | undefined, now: Date, timeZone: string): Date | undefined {
  if (!received) return undefined;
  const today = localDateString(now, timeZone);
  const first =
    received === 'today' ? today : received === 'week' ? addDays(today, -6) : `${today.slice(0, 8)}01`;
  return zonedTime(first, '00:00', timeZone);
}

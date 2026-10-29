import type { pipelineRepo } from '@marsa/db';

// The Quotes list keeps its view, filters, page and period in the URL, like Shipments (shareable).

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VIEWS: readonly string[] = ['all', 'waiting', 'sent', 'followed_up', 'won', 'lost', 'expired'];

export interface QuoteQuery {
  /** Absent: the desktop opens All, the phone Waiting (their designs' first tab). */
  view?: pipelineRepo.QuoteView;
  filter: pipelineRepo.QuoteFilter;
  period: 'week' | 'month';
  page: number;
}

export function parseQuoteQuery(params: Params): QuoteQuery {
  const view = one(params.view);
  const mode = one(params.mode);
  const customer = one(params.customer);
  const page = Number(one(params.page) ?? '1');
  return {
    view: view && VIEWS.includes(view) ? (view as pipelineRepo.QuoteView) : undefined,
    filter: {
      mode: mode === 'sea' || mode === 'air' || mode === 'road' ? mode : undefined,
      customerId: customer && UUID.test(customer) ? customer : undefined,
      search: one(params.q)?.slice(0, 80),
    },
    period: one(params.period) === 'week' ? 'week' : 'month',
    page: Number.isInteger(page) && page > 0 ? page : 1,
  };
}

/** `/app/quotes?…` for a query, with overrides; the page resets unless given. */
export function quotesHref(
  query: QuoteQuery,
  overrides: Partial<pipelineRepo.QuoteFilter> & {
    view?: pipelineRepo.QuoteView | null;
    period?: 'week' | 'month';
    page?: number;
  } = {},
): string {
  const view = overrides.view === null ? undefined : (overrides.view ?? query.view);
  const filter = { ...query.filter, ...overrides };
  const period = overrides.period ?? query.period;
  const search = new URLSearchParams();
  if (view) search.set('view', view);
  if (filter.mode) search.set('mode', filter.mode);
  if (filter.customerId) search.set('customer', filter.customerId);
  if (filter.search) search.set('q', filter.search);
  if (period === 'week') search.set('period', 'week');
  if (overrides.page && overrides.page > 1) search.set('page', String(overrides.page));
  const s = search.toString();
  return s ? `/app/quotes?${s}` : '/app/quotes';
}

export function hasQuoteFilters(filter: pipelineRepo.QuoteFilter): boolean {
  return Boolean(filter.mode || filter.customerId || filter.search);
}

/** `/app/quotes/all?filter=drafted`: a status filter, as the list's matching view. */
export function viewOfStatusFilter(filter: string | undefined): pipelineRepo.QuoteView {
  switch (filter) {
    case 'drafted':
      return 'waiting';
    case 'sent':
    case 'won':
    case 'lost':
    case 'expired':
      return filter;
    default:
      return 'all';
  }
}

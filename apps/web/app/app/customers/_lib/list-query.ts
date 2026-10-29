// The Customers list keeps its view, search, filters and page in the URL, like Quotes and Invoices.

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;

export const CUSTOMER_VIEWS = ['all', 'shipping', 'quiet', 'rules'] as const;
export type CustomerView = (typeof CUSTOMER_VIEWS)[number];

/** "Balance due": anything unpaid, or only what is past its due date. */
export const BALANCE_FILTERS = ['owing', 'overdue'] as const;
export type BalanceFilter = (typeof BALANCE_FILTERS)[number];

export interface CustomerFilterQuery {
  search?: string | undefined;
  /** Payment terms in days; 0 is "not set". */
  terms?: number | undefined;
  balance?: BalanceFilter | undefined;
}

export interface CustomerQuery {
  view: CustomerView;
  filter: CustomerFilterQuery;
  page: number;
}

export function parseCustomerQuery(params: Params): CustomerQuery {
  const view = one(params.view);
  const terms = Number(one(params.terms) ?? 'NaN');
  const balance = one(params.balance);
  const page = Number(one(params.page) ?? '1');
  return {
    view: CUSTOMER_VIEWS.find((v) => v === view) ?? 'all',
    filter: {
      search: one(params.q)?.slice(0, 80),
      terms: Number.isInteger(terms) && terms >= 0 && terms <= 365 ? terms : undefined,
      balance: BALANCE_FILTERS.find((b) => b === balance),
    },
    page: Number.isInteger(page) && page > 0 ? page : 1,
  };
}

/** `/app/customers?…` for a query, with overrides; the page resets unless given. */
export function customersHref(
  query: CustomerQuery,
  overrides: Partial<CustomerFilterQuery> & { view?: CustomerView; page?: number } = {},
): string {
  const view = overrides.view ?? query.view;
  const filter = { ...query.filter, ...overrides };
  const search = new URLSearchParams();
  if (view !== 'all') search.set('view', view);
  if (filter.search) search.set('q', filter.search);
  if (filter.terms !== undefined) search.set('terms', String(filter.terms));
  if (filter.balance) search.set('balance', filter.balance);
  if (overrides.page && overrides.page > 1) search.set('page', String(overrides.page));
  const s = search.toString();
  return s ? `/app/customers?${s}` : '/app/customers';
}

export function hasCustomerFilters(filter: CustomerFilterQuery): boolean {
  return Boolean(filter.search || filter.terms !== undefined || filter.balance);
}

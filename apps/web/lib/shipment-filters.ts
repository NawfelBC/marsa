import { SHIPMENT_STAGES, type ShipmentStage } from '@marsa/core/enums';
import type { shipmentViewsRepo } from '@marsa/db';

// The Shipments list keeps its filters in the URL (02 §2.6: shareable, combinable).

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ListQuery {
  filter: shipmentViewsRepo.ShipmentFilter;
  page: number;
  /** Phone: the flat list of everything instead of "needs attention" + "on track". */
  all: boolean;
}

export function parseListQuery(params: Params): ListQuery {
  const mode = one(params.mode);
  const stage = one(params.stage);
  const customer = one(params.customer);
  const page = Number(one(params.page) ?? '1');
  return {
    filter: {
      mode: mode === 'sea' || mode === 'air' || mode === 'road' ? mode : undefined,
      stage:
        stage && (SHIPMENT_STAGES as readonly string[]).includes(stage)
          ? (stage as ShipmentStage)
          : undefined,
      customerId: customer && UUID.test(customer) ? customer : undefined,
      attention: one(params.attention) === '1' || undefined,
      q: one(params.q)?.slice(0, 80),
    },
    page: Number.isInteger(page) && page > 0 ? page : 1,
    all: one(params.view) === 'all',
  };
}

/** `/app/shipments?…` for a filter, with overrides; page resets unless given. */
export function listHref(
  filter: shipmentViewsRepo.ShipmentFilter,
  overrides: Partial<shipmentViewsRepo.ShipmentFilter> & { page?: number; all?: boolean } = {},
  base = '/app/shipments',
): string {
  const next = { ...filter, ...overrides };
  const search = new URLSearchParams();
  if (next.mode) search.set('mode', next.mode);
  if (next.stage) search.set('stage', next.stage);
  if (next.customerId) search.set('customer', next.customerId);
  if (next.attention) search.set('attention', '1');
  if (next.q) search.set('q', next.q);
  if (overrides.all) search.set('view', 'all');
  if (overrides.page && overrides.page > 1) search.set('page', String(overrides.page));
  const query = search.toString();
  return query ? `${base}?${query}` : base;
}

export function hasFilters(filter: shipmentViewsRepo.ShipmentFilter): boolean {
  return Boolean(filter.mode || filter.stage || filter.customerId || filter.attention || filter.q);
}

/** The phone list's date wording: "ETA 29 Oct", "ready 29 Oct", "at Batha border". */
export function phoneDate(keyDate: { kind: string; label: string }): string {
  if (keyDate.kind === 'location') return `at ${keyDate.label}`;
  if (keyDate.kind === 'ready') return keyDate.label.charAt(0).toLowerCase() + keyDate.label.slice(1);
  return keyDate.label;
}

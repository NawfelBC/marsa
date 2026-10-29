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
}

export function parseListQuery(params: Params): ListQuery {
  const mode = one(params.mode);
  const stage = one(params.stage);
  const customer = one(params.customer);
  const week = one(params.week);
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
      week: week === 'arriving' || week === 'departing' ? week : undefined,
      freeTime: one(params.freetime) === '1' || undefined,
    },
    page: Number.isInteger(page) && page > 0 ? page : 1,
  };
}

/** `/app/shipments?…` for a filter, with overrides; page resets unless given. */
export function listHref(
  filter: shipmentViewsRepo.ShipmentFilter,
  overrides: Partial<shipmentViewsRepo.ShipmentFilter> & { page?: number } = {},
  base = '/app/shipments',
): string {
  const next = { ...filter, ...overrides };
  const search = new URLSearchParams();
  if (next.mode) search.set('mode', next.mode);
  if (next.stage) search.set('stage', next.stage);
  if (next.customerId) search.set('customer', next.customerId);
  if (next.attention) search.set('attention', '1');
  if (next.week) search.set('week', next.week);
  if (next.freeTime) search.set('freetime', '1');
  if (next.q) search.set('q', next.q);
  if (overrides.page && overrides.page > 1) search.set('page', String(overrides.page));
  const query = search.toString();
  return query ? `${base}?${query}` : base;
}

export function hasFilters(filter: shipmentViewsRepo.ShipmentFilter): boolean {
  return Boolean(
    filter.mode ||
    filter.stage ||
    filter.customerId ||
    filter.attention ||
    filter.q ||
    filter.week ||
    filter.freeTime,
  );
}

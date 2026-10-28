import { describe, expect, it } from 'vitest';
import { hasFilters, listHref, parseListQuery } from './shipment-filters';

const uuid = '0b7c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d';

describe('shipment list query (02 §2.6: filters in the URL)', () => {
  it('parses valid filters and drops invalid ones', () => {
    expect(
      parseListQuery({
        mode: 'air',
        stage: 'customs',
        customer: uuid,
        attention: '1',
        q: ' KCS ',
        page: '3',
        week: 'arriving',
      }),
    ).toEqual({
      filter: {
        mode: 'air',
        stage: 'customs',
        customerId: uuid,
        attention: true,
        q: 'KCS',
        week: 'arriving',
      },
      page: 3,
    });
    expect(
      parseListQuery({
        mode: 'boat',
        stage: 'flying',
        customer: 'x',
        attention: 'yes',
        page: '-2',
        week: 'next-year',
      }),
    ).toEqual({
      filter: {
        mode: undefined,
        stage: undefined,
        customerId: undefined,
        attention: undefined,
        q: undefined,
        week: undefined,
      },
      page: 1,
    });
    expect(parseListQuery({ q: 'x'.repeat(200) }).filter.q).toHaveLength(80);
    expect(parseListQuery({ mode: ['air', 'sea'] }).filter.mode).toBeUndefined();
  });

  it('builds links that combine filters and reset the page', () => {
    const filter = { mode: 'sea' as const, customerId: uuid, attention: true, q: 'MSCU' };
    expect(listHref(filter)).toBe(`/app/shipments?mode=sea&customer=${uuid}&attention=1&q=MSCU`);
    expect(listHref(filter, { mode: undefined, page: 2 })).toBe(
      `/app/shipments?customer=${uuid}&attention=1&q=MSCU&page=2`,
    );
    expect(listHref({}, { week: 'departing' })).toBe('/app/shipments?week=departing');
    expect(listHref({}, {}, '/app/shipments/export')).toBe('/app/shipments/export');
    expect(hasFilters({})).toBe(false);
    expect(hasFilters({ q: 'x' })).toBe(true);
    expect(hasFilters({ week: 'arriving' })).toBe(true);
  });
});

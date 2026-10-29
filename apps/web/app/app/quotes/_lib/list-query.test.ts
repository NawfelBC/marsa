import { describe, expect, it } from 'vitest';
import { parseQuoteQuery, quotesHref, viewOfStatusFilter } from './list-query';

const CUSTOMER = '0b3c7a8e-41f2-4c55-9a0e-6d2b7f1e9c10';

describe('the Quotes list query', () => {
  it('reads a view, its filters, the period and the page; ignores what it does not know', () => {
    expect(
      parseQuoteQuery({
        view: 'won',
        mode: 'air',
        customer: CUSTOMER,
        q: ' Q-1194 ',
        period: 'week',
        page: '3',
      }),
    ).toEqual({
      view: 'won',
      filter: { mode: 'air', customerId: CUSTOMER, search: 'Q-1194' },
      period: 'week',
      page: 3,
    });
    expect(
      parseQuoteQuery({ view: 'nope', mode: 'rail', customer: 'x', page: '-1', period: 'year' }),
    ).toEqual({
      view: undefined,
      filter: { mode: undefined, customerId: undefined, search: undefined },
      period: 'month',
      page: 1,
    });
    expect(parseQuoteQuery({ q: 'x'.repeat(200) }).filter.search).toHaveLength(80);
  });

  it('links keep the filters, reset the page, and drop the defaults', () => {
    const query = parseQuoteQuery({ view: 'sent', mode: 'sea', q: 'gulf', period: 'week', page: '2' });
    expect(quotesHref(query)).toBe('/app/quotes?view=sent&mode=sea&q=gulf&period=week');
    expect(quotesHref(query, { view: 'won' })).toBe('/app/quotes?view=won&mode=sea&q=gulf&period=week');
    expect(quotesHref(query, { mode: undefined, page: 3 })).toBe(
      '/app/quotes?view=sent&q=gulf&period=week&page=3',
    );
    expect(quotesHref(query, { view: null, period: 'month' })).toBe('/app/quotes?mode=sea&q=gulf');
    expect(quotesHref(parseQuoteQuery({}))).toBe('/app/quotes');
  });

  it('a status filter lands on the matching view', () => {
    expect(['drafted', 'sent', 'won', 'lost', 'expired', 'all', undefined].map(viewOfStatusFilter)).toEqual([
      'waiting',
      'sent',
      'won',
      'lost',
      'expired',
      'all',
      'all',
    ]);
  });
});

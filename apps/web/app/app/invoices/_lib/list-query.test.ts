import { describe, expect, it } from 'vitest';
import { hasInvoiceFilters, invoicesHref, parseInvoiceQuery, receivedFrom, viewOfStatus } from './list-query';

const SUPPLIER = '0b6f8c1e-9d2a-4c55-8e0f-3a1b2c3d4e5f';

describe('the Invoices list query', () => {
  it('opens Needs review this month by default; unknown values are dropped', () => {
    expect(parseInvoiceQuery({})).toEqual({ view: 'review', filter: {}, period: 'month', page: 1 });
    const odd = parseInvoiceQuery({
      view: 'drafts',
      supplier: 'not-a-uuid',
      issue: 'shipping',
      received: 'year',
      period: 'decade',
      page: '-2',
    });
    expect(odd).toEqual({
      view: 'review',
      filter: { supplierId: undefined, issue: undefined, received: undefined, search: undefined },
      period: 'month',
      page: 1,
    });
    expect(parseInvoiceQuery({ page: '2.5' }).page).toBe(1);
  });

  it('round-trips through the URL, the page resetting unless given', () => {
    const query = parseInvoiceQuery({
      view: 'posted',
      supplier: SUPPLIER,
      issue: 'vat',
      received: 'week',
      q: '  gulf line ',
      period: 'today',
      page: '3',
    });
    expect(query.filter.search).toBe('gulf line');
    const href = invoicesHref(query);
    expect(href).toBe(
      `/app/invoices?view=posted&supplier=${SUPPLIER}&issue=vat&received=week&q=gulf+line&period=today`,
    );
    expect(parseInvoiceQuery(Object.fromEntries(new URL(href, 'http://x').searchParams))).toEqual({
      ...query,
      page: 1,
    });
    expect(invoicesHref(query, { page: 4 })).toContain('page=4');
    expect(invoicesHref(query, { view: 'review', supplierId: undefined, issue: undefined })).toBe(
      '/app/invoices?received=week&q=gulf+line&period=today',
    );
    expect(invoicesHref(parseInvoiceQuery({}))).toBe('/app/invoices');
  });

  it('search is capped; filters are detected', () => {
    expect(parseInvoiceQuery({ q: 'x'.repeat(200) }).filter.search).toHaveLength(80);
    expect(hasInvoiceFilters({})).toBe(false);
    expect(hasInvoiceFilters({ received: 'today' })).toBe(true);
  });

  it('the old full list statuses land on their view', () => {
    expect(viewOfStatus('flagged')).toBe('review');
    expect(viewOfStatus('pending_approval')).toBe('ready');
    expect(viewOfStatus('ready_to_post')).toBe('ready');
    expect(viewOfStatus('posted')).toBe('posted');
    expect(viewOfStatus('rejected')).toBe('all');
    expect(viewOfStatus(undefined)).toBe('all');
  });
});

describe('the Received filter', () => {
  it('today, the last 7 days and this month start at local midnight', () => {
    const now = new Date('2026-10-27T21:30:00Z'); // 01:30 on the 28th in Dubai
    const tz = 'Asia/Dubai';
    expect(receivedFrom(undefined, now, tz)).toBeUndefined();
    expect(receivedFrom('today', now, tz)?.toISOString()).toBe('2026-10-27T20:00:00.000Z');
    expect(receivedFrom('week', now, tz)?.toISOString()).toBe('2026-10-21T20:00:00.000Z');
    expect(receivedFrom('month', now, tz)?.toISOString()).toBe('2026-09-30T20:00:00.000Z');
  });
});

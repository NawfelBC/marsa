import { describe, expect, it } from 'vitest';
import { auditFilter, auditQueryString, readAuditQuery } from './filter';

describe('audit view filters', () => {
  const params = (o: Record<string, string>) => (k: string) => o[k];
  it('reads only valid values', () => {
    expect(
      readAuditQuery(
        params({
          from: '2026-10-01',
          to: 'yesterday',
          who: 'crew',
          role: 'pricing_officer',
          user: 'x',
          action: 'quote.drafted',
          subject: "'; drop",
        }),
      ),
    ).toEqual({
      from: '2026-10-01',
      to: '',
      who: 'crew',
      role: 'pricing_officer',
      user: '',
      action: 'quote.drafted',
      subject: '',
    });
  });

  it('dates are whole local days in the tenant time zone', () => {
    const f = auditFilter(readAuditQuery(params({ from: '2026-10-27', to: '2026-10-27' })), 'Asia/Dubai');
    expect(f.from?.toISOString()).toBe('2026-10-26T20:00:00.000Z');
    expect(f.to?.toISOString()).toBe('2026-10-27T19:59:59.999Z');
  });

  it('links keep the filter', () => {
    const q = readAuditQuery(params({ who: 'user', action: 'settings.updated' }));
    expect(auditQueryString(q, { before: 'b' })).toBe('?who=user&action=settings.updated&before=b');
    expect(auditQueryString(readAuditQuery(params({})))).toBe('');
  });
});

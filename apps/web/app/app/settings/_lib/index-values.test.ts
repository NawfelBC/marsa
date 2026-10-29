import { describe, expect, it } from 'vitest';
import { connectedServices, expiringNote } from './index-values';

describe('expiringNote', () => {
  const today = '2026-10-27';
  it.each([
    { name: 'none', sheets: [], want: null },
    {
      name: 'one in 6 days',
      sheets: [{ status: 'active', validTo: '2026-11-02' }],
      want: '1 expires in 6 days',
    },
    { name: 'today', sheets: [{ status: 'active', validTo: today }], want: '1 expires today' },
    { name: 'tomorrow', sheets: [{ status: 'active', validTo: '2026-10-28' }], want: '1 expires tomorrow' },
    { name: 'beyond the 7 days', sheets: [{ status: 'active', validTo: '2026-11-04' }], want: null },
    { name: 'already ended', sheets: [{ status: 'active', validTo: '2026-10-20' }], want: null },
    { name: 'no expiry', sheets: [{ status: 'active', validTo: null }], want: null },
    { name: 'not current', sheets: [{ status: 'expired', validTo: '2026-11-02' }], want: null },
    {
      name: 'several, the first named',
      sheets: [
        { status: 'active', validTo: '2026-11-03' },
        { status: 'active', validTo: '2026-11-02' },
      ],
      want: '2 expire soon',
    },
  ])('$name', ({ sheets, want }) => {
    expect(expiringNote(sheets, today)).toBe(want);
  });
});

describe('connectedServices', () => {
  it('counts a service once, whatever carries it', () => {
    expect(
      connectedServices([
        { kind: 'demo_email', status: 'connected' },
        { kind: 'forwarding', status: 'connected' },
        { kind: 'whatsapp_simulator', status: 'connected' },
        { kind: 'zoho_books', status: 'error' },
        { kind: 'tms_mock', status: 'connected' },
      ]),
    ).toBe(3);
  });
  it('is zero with nothing connected', () => {
    expect(connectedServices([{ kind: 'whatsapp', status: 'disconnected' }])).toBe(0);
  });
});

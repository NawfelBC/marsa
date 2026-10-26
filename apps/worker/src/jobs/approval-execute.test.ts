import { describe, expect, it } from 'vitest';
import { secondsUntilWhatsAppHours } from './approval-execute';

describe('WhatsApp hours for messages nobody asked for (02 §4.7)', () => {
  const dubai = (hhmm: string) => new Date(`2026-10-27T${hhmm}:00+04:00`);
  it('sends from 08:00 to 20:00 local, otherwise waits for the next 08:00', () => {
    expect(secondsUntilWhatsAppHours(dubai('08:00'), 'Asia/Dubai')).toBe(0);
    expect(secondsUntilWhatsAppHours(dubai('19:59'), 'Asia/Dubai')).toBe(0);
    expect(secondsUntilWhatsAppHours(dubai('20:00'), 'Asia/Dubai')).toBe(12 * 3600);
    expect(secondsUntilWhatsAppHours(dubai('06:30'), 'Asia/Dubai')).toBe(90 * 60);
  });
});

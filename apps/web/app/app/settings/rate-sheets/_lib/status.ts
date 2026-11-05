import type { RateSheetStatus } from '@marsa/core/enums';
import { addDays } from '@marsa/core/time';
import type { Tone } from '@marsa/ui';

// A sheet's state as the list and its own page show it (02 §2.11: Current, Renew soon within 7 days,
// Expired). Pure, so it is unit-tested.

export const MODE: Record<string, string> = {
  air: 'Air',
  sea_fcl: 'Sea FCL',
  sea_lcl: 'Sea LCL',
  road: 'Road',
};

const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
/** "2026-11-11" → "11 Nov". */
export const day = (d: string) => DAY.format(new Date(`${d}T00:00:00Z`));

export function sheetStatus(
  s: { status: RateSheetStatus; validTo: string | null },
  today: string,
): { text: string; tone: Tone } {
  if (s.status === 'expired' || (s.validTo && s.validTo < today)) return { text: 'Expired', tone: 'muted' };
  if (s.status === 'importing') return { text: 'Importing', tone: 'info' };
  if (s.status === 'failed') return { text: 'Failed', tone: 'crit' };
  if (s.validTo && s.validTo <= addDays(today, 7)) return { text: 'Renew soon', tone: 'warn' };
  return { text: 'Current', tone: 'ok' };
}

/** "10 Oct to 11 Nov", "From 1 Oct", "No expiry". */
export function validityText(s: { validFrom: string | null; validTo: string | null }): string {
  if (s.validTo) return `${s.validFrom ? `${day(s.validFrom)} to ` : 'To '}${day(s.validTo)}`;
  return 'No expiry';
}

import { agoLabel } from '@marsa/core/metrics';
import { isUlid, traceShortCode } from '@marsa/core/trace';

// Formatting for the operator console. Times are shown in the operator's zone (Gulf Standard Time,
// B43), with seconds, because the console is for debugging.

export const OPS_TIME_ZONE = 'Asia/Dubai';

const dateTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: OPS_TIME_ZONE,
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

const timeOnly = new Intl.DateTimeFormat('en-GB', {
  timeZone: OPS_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

export function opsTime(date: Date | null | undefined): string {
  return date ? dateTime.format(date) : '—';
}

export function opsClock(date: Date): string {
  return timeOnly.format(date);
}

export function opsAgo(date: Date | null | undefined, now: Date): string {
  return date ? agoLabel(date, now) : 'never';
}

export function usd(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  if (value === 0) return '$0';
  return value < 0.01 ? `$${value.toFixed(6)}` : `$${value.toFixed(2)}`;
}

export function ms(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return value >= 1000 ? `${(value / 1000).toFixed(1)} s` : `${value} ms`;
}

export function percent(part: number, whole: number): string {
  if (whole === 0) return '—';
  const p = (part / whole) * 100;
  return `${p < 10 && p > 0 ? p.toFixed(1) : Math.round(p)}%`;
}

export function shortTrace(traceId: string | null | undefined): string {
  if (!traceId) return '—';
  return isUlid(traceId) ? traceShortCode(traceId) : traceId.slice(0, 12);
}

export function pretty(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') {
    try {
      return JSON.stringify(JSON.parse(value), null, 2);
    } catch {
      return value;
    }
  }
  return JSON.stringify(value, null, 2);
}

export const ERROR_STATUS_TONE = { open: 'crit', resolved: 'ok', ignored: 'muted' } as const;

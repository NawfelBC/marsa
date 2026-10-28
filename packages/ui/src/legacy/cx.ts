/** Joins class names, skipping falsy values. */
export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

export type Tone = 'accent' | 'warn' | 'crit' | 'ok' | 'info' | 'muted';

import type { Tone } from '@marsa/ui';

/**
 * A shipment or document state's dot. In the design orange means "needs you" on the person's own count, not
 * a state: a state that waits for a decision (core's `accent`) reads as waiting (info).
 */
export function dotTone(tone: Tone): Tone {
  return tone === 'accent' ? 'info' : tone;
}

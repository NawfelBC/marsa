// The launch video's colours. Marsa's own surfaces come from the kit's dark tokens (packages/ui/styles/
// marsa.css), so a token change shows up in the next render; orange is only ever the accent. The character
// and the chaos section need a few colours the app has no token for: they are named here, once.
import type { CSSProperties } from 'react';

export const T = {
  bg: 'var(--bg)',
  surface: 'var(--surface)',
  subtle: 'var(--subtle)',
  hover: 'var(--hover)',
  line: 'var(--line)',
  line2: 'var(--line-2)',
  text: 'var(--text)',
  text2: 'var(--text-2)',
  muted: 'var(--muted)',
  accent: 'var(--accent)',
  accentText: 'var(--accent-text)',
  accentTint: 'var(--accent-tint)',
  crit: 'var(--crit)',
  ok: 'var(--ok)',
  okTint: 'var(--ok-tint)',
  warn: 'var(--warn)',
  info: 'var(--info)',
  track: 'var(--track)',
} as const;

/** Not in the kit: the illustrated character and his desk. */
export const C = {
  skin: '#c68a63',
  skinShade: '#a97050',
  hair: '#2b2421',
  shirt: '#d7d6d0',
  shirtShade: '#b4b3ad',
  chair: '#1f2024',
  desk: '#222328',
  deskFront: '#18191c',
  // Mid-tone so it shows on the white shirt and on the dark desk.
  mug: '#7d8aa3',
  coffee: '#5a3a28',
  phone: '#0c0c0e',
  /** The chaos section only (README › Launch video): the unread badge and the warm stress tint. */
  alarm: '#ff3b30',
  sticky: '#f2d16b',
  stickyPink: '#f4a7b9',
  whatsapp: '#25d366',
} as const;

/** SVG fills from CSS variables need a style: a `fill="var(--x)"` attribute is not resolved reliably. */
export const fill = (colour: string): CSSProperties => ({ fill: colour });
export const stroke = (colour: string): CSSProperties => ({ stroke: colour });

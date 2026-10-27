// The lower third: the caption pill at the bottom, the role chip just above it. The camera frames what
// matters above it (safeFraction), so no overlay sits on a highlighted element.
export const LOWER_THIRD = {
  landscape: { captionBottom: 84, lineHeight: 96, reserved: 96, chipHeight: 52, gap: 18 },
  // Portrait captions often wrap to two lines: the safe area leaves room for both.
  portrait: { captionBottom: 150, lineHeight: 112, reserved: 176, chipHeight: 66, gap: 20 },
};

/** Where a chip sits above a one-line caption (the montage's). */
export function chipBottom(portrait: boolean): number {
  const l = LOWER_THIRD[portrait ? 'portrait' : 'landscape'];
  return l.captionBottom + l.lineHeight + l.gap;
}

/** The share of the frame's height, from the top, left clear of the caption and the chip. */
export function safeFraction(width: number, height: number): number {
  const l = LOWER_THIRD[height > width ? 'portrait' : 'landscape'];
  return 1 - (l.captionBottom + l.reserved + l.gap + l.chipHeight + l.gap) / height;
}

import type { CSSProperties } from 'react';
import { T } from './theme';

/**
 * A clearly labelled stand-in for a Marsa screen that isn't captured (or built) yet. Never an imitation:
 * grey, dashed, and it says what will go there (README › Launch video › Placeholders).
 */
export function Placeholder({ label, style }: { label: string; style?: CSSProperties }) {
  return (
    <div
      style={{
        position: 'absolute',
        display: 'grid',
        placeItems: 'center',
        borderRadius: 18,
        border: `3px dashed ${T.line2}`,
        background: 'repeating-linear-gradient(135deg, #1a1b1e 0 18px, #16171a 18px 36px)',
        color: T.muted,
        fontFamily: 'ui-monospace, Menlo, monospace',
        fontWeight: 600,
        letterSpacing: '0.04em',
        textAlign: 'center',
        padding: 24,
        ...style,
      }}
    >
      SCREEN: {label}
    </div>
  );
}

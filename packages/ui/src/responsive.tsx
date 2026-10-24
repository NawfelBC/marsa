import type { ReactNode } from 'react';

// One route, two layouts (B4): both render; CSS shows exactly one at the 768px breakpoint.

export function DesktopOnly({ children }: { children: ReactNode }) {
  return <div className="only-desktop">{children}</div>;
}

export function MobileOnly({ children }: { children: ReactNode }) {
  return <div className="only-mobile">{children}</div>;
}

import {
  ArrowLeftRight,
  Briefcase,
  DollarSign,
  FileText,
  Receipt,
  Send,
  Tag,
  type LucideIcon,
} from 'lucide-react';
import { spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { T } from './theme';

// A crew member as the app shows one: its Lucide icon (packages/ui/src/icons.tsx, stroke 1.8) and its
// job title. Never a name or a face. It "clocks in" at `from`: the tile lights up in the accent.

export type Role = 'pricing' | 'procurement' | 'documentation' | 'shipment' | 'payables' | 'cost' | 'chief';

export const ROLES: Record<Role, { title: string; icon: LucideIcon }> = {
  pricing: { title: 'Pricing Officer', icon: Tag },
  procurement: { title: 'Procurement Officer', icon: ArrowLeftRight },
  documentation: { title: 'Documentation Officer', icon: FileText },
  shipment: { title: 'Shipment Controller', icon: Send },
  payables: { title: 'Accounts Payable Officer', icon: Receipt },
  cost: { title: 'Cost Controller', icon: DollarSign },
  chief: { title: 'Chief of Staff', icon: Briefcase },
};

export function RoleBadge({
  role,
  size = 64,
  from = 0,
  /** Frames at which a card lands in the badge: each makes it pulse. */
  pulses = [],
}: {
  role: Role;
  size?: number;
  from?: number;
  pulses?: number[];
}) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const on = spring({ frame: frame - from, fps, config: { damping: 11, stiffness: 170, mass: 0.6 } });
  const pulse = pulses.reduce((acc, at) => {
    const d = frame - at;
    return d < 0 || d > 14 ? acc : Math.max(acc, Math.sin((d / 14) * Math.PI));
  }, 0);
  const { title, icon: Icon } = ROLES[role];
  return (
    <div
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: size * 0.28,
        padding: `${size * 0.16}px ${size * 0.42}px ${size * 0.16}px ${size * 0.16}px`,
        borderRadius: size,
        background: T.surface,
        border: `${Math.max(1, size / 40)}px solid ${on > 0.5 ? T.accent : T.line2}`,
        boxShadow: `0 0 ${size * (0.5 + pulse)}px rgba(242,117,63,${0.25 * on + 0.35 * pulse}), 0 18px 50px -14px rgba(0,0,0,.8)`,
        scale: String(0.6 + 0.4 * on + 0.06 * pulse),
        opacity: Math.min(1, on * 1.5),
        fontFamily: 'Geist',
      }}
    >
      <span
        style={{
          width: size,
          height: size,
          borderRadius: '50%',
          display: 'grid',
          placeItems: 'center',
          background: on > 0.5 ? T.accentTint : T.subtle,
          color: on > 0.5 ? T.accentText : T.muted,
          border: `1px solid ${on > 0.5 ? T.accent : T.line2}`,
        }}
      >
        <Icon size={size * 0.5} strokeWidth={1.8} />
      </span>
      <span
        style={{
          fontSize: size * 0.42,
          fontWeight: 600,
          letterSpacing: '-0.015em',
          color: T.text,
          whiteSpace: 'nowrap',
        }}
      >
        {title}
      </span>
    </div>
  );
}

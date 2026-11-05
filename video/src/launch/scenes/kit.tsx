import { FileSpreadsheet, FileText, Mail, MessageCircle, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { interpolate, useCurrentFrame, useVideoConfig } from 'remotion';
import manifest from '../../../public/screens/manifest.json';
import type { Box } from '../../shots';
import { RoleBadge, type Role } from '../Badge';
import { clamp, easeOut, Fly, useSpringAt } from '../motion';
import { Placeholder } from '../Placeholder';
import { T } from '../theme';

// Pieces the crew scenes share: where the screen and the badge go in each format, the job cards that fly
// into a badge, and the kit's own flag chips.

export interface CrewLayout {
  screen: Box;
  /** The badge's centre while it takes the job in, and where it settles above the screen. */
  intake: [number, number];
  settled: [number, number];
  badge: number;
  /** The lane for finding chips, between the screen and the caption. */
  chipTop: number;
}

export function crewLayout(portrait: boolean): CrewLayout {
  return portrait
    ? {
        screen: { x: 40, y: 330, w: 1000, h: 910 },
        intake: [540, 760],
        settled: [540, 286],
        badge: 52,
        chipTop: 1262,
      }
    : {
        screen: { x: 150, y: 196, w: 1620, h: 640 },
        intake: [960, 450],
        settled: [960, 150],
        badge: 44,
        chipTop: 852,
      };
}

/** Whether a capture exists (scenario 11's need its AI recordings; README › Launch video). */
export function captured(name: string): boolean {
  const m = manifest as unknown as Record<'desktop' | 'phone', Record<string, unknown>>;
  return Boolean(m.desktop[name] && m.phone[name]);
}

/**
 * A crew member clocks in at the centre, a job card flies into it (it pulses), and it settles above the
 * screen at `settle`. `cards` fly in one after the other.
 */
export function Intake({
  role,
  portrait,
  at = 0,
  cards,
  settle = 26,
}: {
  role: Role;
  portrait: boolean;
  at?: number;
  cards: Array<{ at: number; node: ReactNode; from?: [number, number] }>;
  settle?: number;
}) {
  const { width } = useVideoConfig();
  const L = crewLayout(portrait);
  const t = useSpringAt(at + settle, { damping: 20, stiffness: 120 });
  const x = L.intake[0] + (L.settled[0] - L.intake[0]) * t;
  const y = L.intake[1] + (L.settled[1] - L.intake[1]) * t;
  const size = L.badge * (1.6 - 0.6 * t);
  return (
    <>
      <div style={{ position: 'absolute', left: x, top: y, translate: '-50% -50%', zIndex: 20 }}>
        <RoleBadge role={role} size={size} from={at} pulses={cards.map((c) => c.at + 14)} />
      </div>
      {cards.map((c, i) => (
        <Fly key={i} at={c.at} a={c.from ?? [-width * 0.15, L.intake[1] + 40]} b={L.intake}>
          {c.node}
        </Fly>
      ))}
    </>
  );
}

const ICONS: Record<'mail' | 'pdf' | 'xlsx' | 'whatsapp', LucideIcon> = {
  mail: Mail,
  pdf: FileText,
  xlsx: FileSpreadsheet,
  whatsapp: MessageCircle,
};

/** An email or document, as a card: what flies into a badge. */
export function JobCard({
  kind,
  title,
  sub,
  width = 520,
}: {
  kind: keyof typeof ICONS;
  title: string;
  sub?: string;
  width?: number;
}) {
  const Icon = ICONS[kind];
  return (
    <div
      style={{
        width,
        display: 'flex',
        gap: 18,
        alignItems: 'center',
        padding: '20px 24px',
        borderRadius: 18,
        background: T.surface,
        border: `1px solid ${T.line2}`,
        boxShadow: '0 30px 80px -24px rgba(0,0,0,.9)',
        fontFamily: 'Geist',
      }}
    >
      <span
        style={{
          flex: 'none',
          width: 56,
          height: 56,
          borderRadius: 14,
          display: 'grid',
          placeItems: 'center',
          background: T.subtle,
          border: `1px solid ${T.line2}`,
          color: T.text2,
        }}
      >
        <Icon size={28} strokeWidth={1.8} />
      </span>
      <span style={{ minWidth: 0 }}>
        {sub ? (
          <span style={{ display: 'block', fontSize: 20, color: T.muted, fontWeight: 500 }}>{sub}</span>
        ) : null}
        <span style={{ display: 'block', fontSize: 25, color: T.text, fontWeight: 650, lineHeight: 1.2 }}>
          {title}
        </span>
      </span>
    </div>
  );
}

/** A finding, in the kit's badge style (the tone is the kit's: crit, warn, ok, accent). */
export function Flag({
  tone,
  text,
  size = 1,
  icon,
}: {
  tone: 'crit' | 'warn' | 'ok' | 'accent' | 'muted';
  text: string;
  size?: number;
  icon?: ReactNode;
}) {
  return (
    <span
      className={`badge b-${tone}`}
      style={{
        fontSize: 24 * size,
        height: 'auto',
        padding: `${10 * size}px ${20 * size}px`,
        gap: 12 * size,
        borderRadius: 8 * size,
        boxShadow: '0 16px 44px -12px rgba(0,0,0,.85)',
        fontWeight: 650,
        whiteSpace: 'nowrap',
      }}
    >
      {icon ?? <i className="badge-dot" style={{ width: 10 * size, height: 10 * size }} />}
      {text}
    </span>
  );
}

/** A placeholder where a screen isn't captured yet, framed like the screens around it. */
export function ScreenPlaceholder({ label, box, from = 0 }: { label: string; box: Box; from?: number }) {
  const frame = useCurrentFrame();
  const t = interpolate(frame, [from, from + 10], [0, 1], { ...clamp, easing: easeOut });
  return (
    <Placeholder
      label={label}
      style={{ left: box.x, top: box.y, width: box.w, height: box.h, fontSize: 30, opacity: t }}
    />
  );
}

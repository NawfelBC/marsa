import { FileSpreadsheet, FileText, Image as ImageIcon, Mail, MessageCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { AbsoluteFill, interpolate } from 'remotion';
import type { Box } from '../../shots';
import { Character, SCREEN, type PoseKey } from '../Character';
import { clamp } from '../motion';
import { C, T } from '../theme';

// The pieces of the pricing desk's world in the chaos section (a dramatisation, README › Launch video):
// the character at his desk, the wall clock, inbox notifications and supplier chats.

export function Desk({
  box,
  keys,
  ...rest
}: { box: Box; keys: PoseKey[] } & Omit<Parameters<typeof Character>[0], 'keys'>) {
  return (
    <div style={{ position: 'absolute', left: box.x, top: box.y, width: box.w, height: box.h }}>
      <Character keys={keys} {...rest} />
    </div>
  );
}

/** The inbox on his monitor (SCREEN coordinates), the unread count in a red badge. */
export function InboxScreen({ unread, line }: { unread: number; line?: string }) {
  return (
    <g style={{ fontFamily: 'Geist' }}>
      <rect x={14} y={14} width={SCREEN.w - 28} height={26} rx={7} style={{ fill: T.line }} />
      <text x={26} y={32} style={{ fill: T.text2, fontWeight: 600, fontSize: 14 }}>
        Inbox
      </text>
      <rect
        x={SCREEN.w - 78}
        y={17}
        width={50}
        height={20}
        rx={10}
        style={{ fill: unread ? C.alarm : T.line2 }}
      />
      <text
        x={SCREEN.w - 53}
        y={32}
        textAnchor="middle"
        style={{ fill: '#fff', fontWeight: 700, fontSize: 14 }}
      >
        {unread}
      </text>
      {unread === 0 ? (
        <text
          x={SCREEN.w / 2}
          y={100}
          textAnchor="middle"
          style={{ fill: T.muted, fontSize: 15, fontWeight: 500 }}
        >
          {line ?? 'All caught up'}
        </text>
      ) : (
        Array.from({ length: 5 }, (_, i) => (
          <g key={i}>
            <circle cx={30} cy={60 + i * 22} r={4} style={{ fill: C.alarm }} />
            <rect
              x={42}
              y={55 + i * 22}
              width={SCREEN.w - 90 - (i % 3) * 30}
              height={9}
              rx={4}
              style={{ fill: T.line2 }}
            />
          </g>
        ))
      )}
    </g>
  );
}

/** A wall clock; `hours` may be fractional (and may spin past 12). */
export function WallClock({ x, y, r, hours }: { x: number; y: number; r: number; hours: number }) {
  const h = ((hours % 12) / 12) * 360;
  const m = ((hours % 1) * 60 * 360) / 60;
  const hh = Math.floor(hours) % 24;
  const mm = Math.floor((hours % 1) * 60);
  return (
    <div style={{ position: 'absolute', left: x - r, top: y - r, width: r * 2 }}>
      <svg width={r * 2} height={r * 2} viewBox="-50 -50 100 100">
        <circle r={46} style={{ fill: T.surface, stroke: T.line2 }} strokeWidth={4} />
        {Array.from({ length: 12 }, (_, i) => (
          <line
            key={i}
            x1={0}
            y1={-38}
            x2={0}
            y2={i % 3 === 0 ? -31 : -34}
            transform={`rotate(${i * 30})`}
            style={{ stroke: T.muted }}
            strokeWidth={i % 3 === 0 ? 4 : 2}
            strokeLinecap="round"
          />
        ))}
        <line
          x1={0}
          y1={6}
          x2={0}
          y2={-22}
          transform={`rotate(${h})`}
          style={{ stroke: T.text }}
          strokeWidth={6}
          strokeLinecap="round"
        />
        <line
          x1={0}
          y1={8}
          x2={0}
          y2={-34}
          transform={`rotate(${m})`}
          style={{ stroke: T.text2 }}
          strokeWidth={3.5}
          strokeLinecap="round"
        />
        <circle r={4} style={{ fill: T.text }} />
      </svg>
      <div
        style={{
          textAlign: 'center',
          marginTop: r * 0.12,
          fontFamily: 'Geist',
          fontWeight: 700,
          fontSize: r * 0.42,
          color: T.text2,
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {String(hh).padStart(2, '0')}:{String(mm).padStart(2, '0')}
      </div>
    </div>
  );
}

/** The warm "stress" tint over the chaos, growing with `amount` (0…1). Chaos section only. */
export function StressTint({ amount }: { amount: number }) {
  return (
    <AbsoluteFill
      style={{
        background: `radial-gradient(ellipse at 50% 55%, rgba(255,120,60,0) 35%, rgba(255,80,40,${0.22 * amount}) 100%)`,
        mixBlendMode: 'screen',
        pointerEvents: 'none',
      }}
    />
  );
}

export interface Notice {
  kind: 'mail' | 'whatsapp';
  from: string;
  text: string;
}

/** An inbox or WhatsApp notification, like the ones a phone or laptop shows. */
export function NoticeCard({ n, scale = 1 }: { n: Notice; scale?: number }) {
  const Icon = n.kind === 'mail' ? Mail : MessageCircle;
  return (
    <div
      style={{
        display: 'flex',
        gap: 16 * scale,
        alignItems: 'center',
        width: 520 * scale,
        padding: `${16 * scale}px ${20 * scale}px`,
        borderRadius: 18 * scale,
        background: T.surface,
        border: `1px solid ${T.line2}`,
        boxShadow: '0 18px 40px -16px rgba(0,0,0,.8)',
        fontFamily: 'Geist',
      }}
    >
      <span
        style={{
          flex: 'none',
          width: 46 * scale,
          height: 46 * scale,
          borderRadius: 12 * scale,
          display: 'grid',
          placeItems: 'center',
          background: n.kind === 'mail' ? T.hover : C.whatsapp,
          color: n.kind === 'mail' ? T.text : '#08140d',
        }}
      >
        <Icon size={24 * scale} strokeWidth={2} />
      </span>
      <span style={{ minWidth: 0, flex: 1 }}>
        <span
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            fontSize: 19 * scale,
            fontWeight: 700,
            color: T.text,
          }}
        >
          {n.from}
          <span style={{ color: T.muted, fontWeight: 500, fontSize: 16 * scale }}>now</span>
        </span>
        <span
          style={{
            display: 'block',
            fontSize: 18 * scale,
            color: T.text2,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {n.text}
        </span>
      </span>
      <span
        style={{
          flex: 'none',
          width: 12 * scale,
          height: 12 * scale,
          borderRadius: '50%',
          background: C.alarm,
        }}
      />
    </div>
  );
}

export type ChatReply =
  { kind: 'pdf' | 'xlsx' | 'image'; name: string; at: number } | { kind: 'none'; at: number };

/** One supplier chat in the chase grid: our "Any update on rates?" typed out, then their answer or none. */
export function ChatTile({
  box,
  supplier,
  typeAt,
  reply,
  scale = 1,
  dim = 0,
  frame,
}: {
  box: Box;
  supplier: string;
  typeAt: number;
  reply: ChatReply[];
  scale?: number;
  dim?: number;
  /** The chase's own clock (the lost scene carries it on, frozen). */
  frame: number;
}) {
  const msg = 'Any update on rates?';
  const typed = Math.max(0, Math.min(msg.length, Math.floor((frame - typeAt) * 2)));
  const current = [...reply].reverse().find((r) => frame >= r.at);
  const pop = current ? interpolate(frame, [current.at, current.at + 6], [0.6, 1], clamp) : 1;
  return (
    <div
      style={{
        position: 'absolute',
        left: box.x,
        top: box.y,
        width: box.w,
        height: box.h,
        borderRadius: 18 * scale,
        background: '#121a17',
        border: `1px solid ${T.line2}`,
        overflow: 'hidden',
        fontFamily: 'Geist',
        opacity: 1 - dim * 0.6,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10 * scale,
          padding: `${10 * scale}px ${14 * scale}px`,
          background: '#1b2420',
          borderBottom: `1px solid ${T.line}`,
        }}
      >
        <span
          style={{
            width: 28 * scale,
            height: 28 * scale,
            borderRadius: '50%',
            background: T.line2,
            display: 'grid',
            placeItems: 'center',
            fontSize: 14 * scale,
            fontWeight: 700,
            color: T.text2,
          }}
        >
          {supplier[0]}
        </span>
        <span
          style={{
            fontSize: 17 * scale,
            fontWeight: 700,
            color: T.text,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {supplier}
        </span>
      </div>
      <div
        style={{
          position: 'relative',
          padding: 12 * scale,
          display: 'flex',
          flexDirection: 'column',
          gap: 8 * scale,
          alignItems: 'flex-end',
        }}
      >
        {typed > 0 ? (
          <span
            style={{
              background: '#1f4a3c',
              color: '#e6f2ed',
              fontSize: 17 * scale,
              padding: `${7 * scale}px ${12 * scale}px`,
              borderRadius: 12 * scale,
              fontWeight: 500,
            }}
          >
            {msg.slice(0, typed)}
            {typed === msg.length ? (
              <span style={{ color: '#7fb8a3', marginLeft: 8 * scale, fontSize: 13 * scale }}>✓✓</span>
            ) : null}
          </span>
        ) : null}
        {current ? (
          <span style={{ alignSelf: 'flex-start', scale: String(pop), transformOrigin: 'left center' }}>
            {current.kind === 'none' ? (
              <span
                style={{
                  display: 'inline-block',
                  background: 'rgba(255,59,48,.16)',
                  color: '#ff8a80',
                  border: '1px solid rgba(255,59,48,.5)',
                  borderRadius: 8 * scale,
                  padding: `${4 * scale}px ${10 * scale}px`,
                  fontSize: 15 * scale,
                  fontWeight: 700,
                }}
              >
                No reply
              </span>
            ) : (
              <Attachment kind={current.kind} name={current.name} scale={scale} />
            )}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function Attachment({ kind, name, scale }: { kind: 'pdf' | 'xlsx' | 'image'; name: string; scale: number }) {
  const icon: Record<typeof kind, ReactNode> = {
    pdf: <FileText size={22 * scale} color="#ff6b5e" />,
    xlsx: <FileSpreadsheet size={22 * scale} color="#3ecf7a" />,
    image: <ImageIcon size={22 * scale} color={T.muted} />,
  };
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 8 * scale,
        background: '#1b2420',
        border: `1px solid ${T.line2}`,
        borderRadius: 10 * scale,
        padding: `${6 * scale}px ${10 * scale}px`,
      }}
    >
      {kind === 'image' ? (
        // A blurry phone screenshot of a rate table: unreadable on purpose.
        <span
          style={{
            width: 54 * scale,
            height: 34 * scale,
            borderRadius: 4 * scale,
            background: 'repeating-linear-gradient(0deg, #9aa3ad 0 3px, #5d6670 3px 7px)',
            filter: `blur(${1.6 * scale}px)`,
          }}
        />
      ) : (
        icon[kind]
      )}
      <span style={{ fontSize: 15 * scale, color: T.text2, fontWeight: 600 }}>{name}</span>
    </span>
  );
}

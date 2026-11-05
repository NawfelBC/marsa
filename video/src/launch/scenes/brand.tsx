import { Check, FileSpreadsheet, Mail, Truck } from 'lucide-react';
import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion';
import { Character } from '../Character';
import { BreakwaterDraw } from '../Logo';
import { clamp, easeOut, useSpringAt } from '../motion';
import { T } from '../theme';
import { LOGO_DROP } from '../timing';
import { wordFrame, type Cue, type SceneDef, type SceneProps } from './types';

// From the logo on, everything is calm, aligned and spacious: the contrast is the story.

/** Words that rise out of a mask at their own frames: one effect for the whole line. */
function Rise({
  words,
  at,
  size,
  weight = 700,
  colour = T.text,
}: {
  words: string[];
  at: number[];
  size: number;
  weight?: number;
  colour?: string;
}) {
  const frame = useCurrentFrame();
  return (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: 'center',
        columnGap: '0.26em',
        fontFamily: 'Geist',
        fontWeight: weight,
        fontSize: size,
        letterSpacing: '-0.035em',
        lineHeight: 1.15,
        color: colour,
      }}
    >
      {words.map((w, i) => {
        const t = interpolate(frame, [at[i]!, at[i]! + 9], [0, 1], { ...clamp, easing: easeOut });
        return (
          <span key={i} style={{ display: 'inline-block', overflow: 'hidden', paddingBottom: '0.08em' }}>
            <span style={{ display: 'inline-block', translate: `0 ${(1 - t) * 105}%` }}>{w}</span>
          </span>
        );
      })}
    </div>
  );
}

// ---- 5. The turn --------------------------------------------------------------------------------

function Turn({ scene, portrait }: SceneProps) {
  const frame = useCurrentFrame();
  // The ring the dot sends out when it lands.
  const ring = interpolate(frame, [LOGO_DROP, LOGO_DROP + 24], [0, 1], { ...clamp, easing: easeOut });
  const words = ['An', 'AI', 'crew', 'for', 'freight', 'forwarders.'];
  const at = words.map((_, i) => wordFrame(scene, i + 2));
  const size = portrait ? 150 : 150;
  return (
    <AbsoluteFill style={{ display: 'grid', placeItems: 'center' }}>
      <div
        style={{
          display: 'grid',
          justifyItems: 'center',
          gap: portrait ? 56 : 44,
          marginTop: portrait ? -160 : -40,
          position: 'relative',
        }}
      >
        <div style={{ position: 'relative' }}>
          {ring > 0 && ring < 1 ? (
            <div
              style={{
                position: 'absolute',
                left: size * 0.5 - size * 2 * ring,
                top: size * 0.5 - size * 2 * ring,
                width: size * 4 * ring,
                height: size * 4 * ring,
                borderRadius: '50%',
                border: `3px solid ${T.accent}`,
                opacity: 1 - ring,
              }}
            />
          ) : null}
          <BreakwaterDraw size={size} from={LOGO_DROP - 20} wordAt={wordFrame(scene, 1)} />
        </div>
        <div style={{ maxWidth: portrait ? 900 : 1400 }}>
          <Rise words={words} at={at} size={portrait ? 72 : 64} weight={600} colour={T.text2} />
        </div>
      </div>
    </AbsoluteFill>
  );
}

const turnCues = (): Cue[] => [
  { at: LOGO_DROP - 33, sound: 'riser', volume: 0.5 },
  { at: LOGO_DROP, sound: 'impact', volume: 0.7 },
];

// ---- 6. Rail: the rail itself is drawn over every scene from here on (Rail.tsx). ------------------

function RailIntro({ portrait }: SceneProps) {
  const t = useSpringAt(0, { damping: 200 });
  return (
    <AbsoluteFill>
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: portrait ? 600 : 300,
          textAlign: 'center',
          opacity: t,
          fontFamily: 'Geist',
          fontSize: portrait ? 54 : 46,
          fontWeight: 600,
          color: T.text2,
          letterSpacing: '-0.02em',
        }}
      >
        One job, every step
      </div>
    </AbsoluteFill>
  );
}

// ---- 16. Trust ------------------------------------------------------------------------------------

function Trust({ scene, portrait }: SceneProps) {
  const frame = useCurrentFrame();
  const press = 22;
  const sent = frame >= press + 4;
  const pressScale = interpolate(frame, [press - 3, press, press + 5], [1, 0.92, 1], clamp);
  const line1 = ['Nothing', 'goes', 'out', 'without', 'your', 'OK.'];
  const at1 = line1.map((_, i) => wordFrame(scene, i));
  const toolsAt = wordFrame(scene, 6);
  const chips = [
    { icon: Mail, label: 'Your email' },
    { icon: FileSpreadsheet, label: 'Zoho Books' },
    { icon: Truck, label: 'Your TMS' },
  ];
  const btn = portrait ? 2.8 : 2.8;
  return (
    <AbsoluteFill>
      <div
        style={{
          position: 'absolute',
          ...(portrait
            ? { left: -40, top: 250, width: 1160, height: 580 }
            : { left: 60, top: 130, width: 1180, height: 590 }),
        }}
      >
        <Character
          keys={[
            { at: -20, pose: 'approve' },
            { at: press + 14, pose: 'relieved' },
          ]}
          clickAt={press}
        />
      </div>
      {/* The kit's own primary button, pressed once. */}
      <div
        style={{
          position: 'absolute',
          ...(portrait ? { left: 0, right: 0, top: 880 } : { left: 1240, width: 600, top: 380 }),
          display: 'flex',
          justifyContent: 'center',
        }}
      >
        <span
          className="btn btn-primary"
          style={{
            fontSize: 15 * btn,
            height: 36 * btn,
            padding: `0 ${16 * btn}px`,
            gap: 8 * btn,
            borderRadius: 8 * btn,
            scale: String(pressScale),
            fontWeight: 600,
          }}
        >
          {sent ? <Check size={16 * btn} strokeWidth={2.4} /> : null}
          {sent ? 'Approved' : 'Approve & send'}
        </span>
      </div>
      <div style={{ position: 'absolute', left: 60, right: 60, top: portrait ? 1060 : 740 }}>
        <Rise words={line1} at={at1} size={portrait ? 80 : 70} weight={700} />
        <div
          style={{
            display: 'flex',
            justifyContent: 'center',
            flexWrap: 'wrap',
            gap: portrait ? 20 : 18,
            marginTop: portrait ? 44 : 30,
          }}
        >
          {chips.map(({ icon: Icon, label }, i) => {
            const t = interpolate(frame - toolsAt - i * 4, [0, 8], [0, 1], { ...clamp, easing: easeOut });
            return (
              <span
                key={label}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 12,
                  padding: portrait ? '16px 26px' : '12px 22px',
                  borderRadius: 999,
                  border: `1px solid ${T.line2}`,
                  background: T.surface,
                  color: T.text,
                  fontFamily: 'Geist',
                  fontWeight: 600,
                  fontSize: portrait ? 40 : 32,
                  opacity: t,
                  translate: `0 ${(1 - t) * 16}px`,
                }}
              >
                <Icon size={portrait ? 38 : 30} strokeWidth={1.8} color={T.muted} />
                {label}
              </span>
            );
          })}
        </div>
        <div
          style={{
            textAlign: 'center',
            marginTop: 18,
            fontFamily: 'Geist',
            fontSize: portrait ? 34 : 28,
            color: T.muted,
            opacity: interpolate(frame - toolsAt - 14, [0, 10], [0, 1], clamp),
          }}
        >
          Works alongside the tools you already use
        </div>
      </div>
    </AbsoluteFill>
  );
}

const trustCues = (): Cue[] => [
  { at: 22, sound: 'click', volume: 0.5 },
  { at: 26, sound: 'chime', volume: 0.35 },
];

// ---- 17. End card -------------------------------------------------------------------------------

function End({ scene, portrait }: SceneProps) {
  const frame = useCurrentFrame();
  const line = ['Faster', 'quotes.', 'Fewer', 'mistakes.'];
  const at = line.map((_, i) => wordFrame(scene, i + 1));
  const cta = wordFrame(scene, 5);
  const t = interpolate(frame, [cta, cta + 10], [0, 1], { ...clamp, easing: easeOut });
  return (
    <AbsoluteFill style={{ display: 'grid', placeItems: 'center' }}>
      <div
        style={{
          display: 'grid',
          justifyItems: 'center',
          gap: portrait ? 44 : 34,
          marginTop: portrait ? -200 : -20,
        }}
      >
        <BreakwaterDraw size={portrait ? 140 : 120} from={0} wordAt={6} />
        <Rise words={line} at={at} size={portrait ? 76 : 64} weight={700} />
        <div
          style={{
            display: 'grid',
            justifyItems: 'center',
            gap: portrait ? 22 : 16,
            opacity: t,
            translate: `0 ${(1 - t) * 20}px`,
            fontFamily: 'Geist',
          }}
        >
          <span
            style={{
              background: T.accent,
              color: 'var(--on-accent)',
              fontWeight: 700,
              fontSize: portrait ? 50 : 42,
              padding: portrait ? '22px 48px' : '18px 42px',
              borderRadius: 999,
              letterSpacing: '-0.015em',
            }}
          >
            Book a 20-minute demo
          </span>
          <span
            style={{
              fontSize: portrait ? 56 : 48,
              fontWeight: 700,
              color: T.text,
              letterSpacing: '-0.02em',
              marginTop: 8,
            }}
          >
            usemarsa.com
          </span>
          <span
            style={{
              fontSize: portrait ? 42 : 34,
              fontWeight: 500,
              color: T.text2,
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            +971 55 807 7451
          </span>
        </div>
      </div>
    </AbsoluteFill>
  );
}

export const BRAND: Record<'turn' | 'rail' | 'trust' | 'end', SceneDef> = {
  turn: { Component: Turn, cues: turnCues },
  rail: { Component: RailIntro },
  trust: { Component: Trust, cues: trustCues, enter: 'fade' },
  end: { Component: End, enter: 'fade' },
};

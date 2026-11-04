import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion';
import type { CameraKey } from '../../camera';
import { Cursor, Ring } from '../../overlays';
import { phoneShot, shot, type Box } from '../../shots';
import { RoleBadge } from '../Badge';
import { Character } from '../Character';
import { LogoMark } from '../Logo';
import { clamp, easeOut, Pop, Screen } from '../motion';
import { T } from '../theme';
import { captured, crewLayout, Flag, Intake, JobCard, ScreenPlaceholder } from './kit';
import { wordFrame, type Cue, type SceneDef, type SceneProps } from './types';

// Scenes 7–15: one job through Marsa, each step shown on the real app (screens captured from the seeded
// demo by scripts/capture.mjs). A screen that isn't captured yet is a labelled placeholder, never an
// imitation. Every figure on screen is the capture's own.

/** A box from the capture's manifest (desktop), or `fallback` measured on the same capture. */
function bx(name: string, box: string, fallback: Box): Box {
  if (!captured(name)) return fallback;
  return shot('landscape', name).boxes[box] ?? fallback;
}

const key = (at: number, target: Box, pad = 24, anchorY?: number): CameraKey => ({ at, target, pad, anchorY });

// Q-1194 (seeded): Al Majid Trading, air Dubai → Frankfurt, drafted by the Pricing Officer. Measured on
// launch-quote-desktop (1440 × 810 CSS px).
const Q = {
  head: { x: 600, y: 120, w: 810, h: 160 },
  evidence: { x: 609, y: 291, w: 790, h: 40 },
  draft: { x: 609, y: 346, w: 440, h: 330 },
  source: { x: 1129, y: 345, w: 270, h: 225 },
  kg: { x: 882, y: 452, w: 54, h: 26 },
  kgSource: { x: 1137, y: 528, w: 254, h: 28 },
  options: { x: 620, y: 520, w: 420, h: 60 },
};

// ---- 7. The request is read ----------------------------------------------------------------------

function Rfq({ scene, portrait }: SceneProps) {
  const L = crewLayout(portrait);
  const dg = captured('launch-rfq');
  const name = dg ? 'launch-rfq' : 'launch-quote';
  const chips = dg
    ? ['Jebel Ali → Rotterdam', 'Class 3 dangerous goods (flammable)', '34,800 kg']
    : ['Dubai → Frankfurt', '3 pallets, 120×80×100 cm', '420 kg'];
  const chipAt = [wordFrame(scene, 4), wordFrame(scene, 6), wordFrame(scene, 8)];
  // 9:16 frames a column of the desktop page about half as wide, so its text reads on a phone.
  const wide = dg ? bx(name, 'request', Q.head) : portrait ? { x: 600, y: 120, w: 480, h: 230 } : Q.head;
  const detail = dg ? bx(name, 'request', Q.evidence) : portrait ? { x: 840, y: 400, w: 560, h: 180 } : { x: 609, y: 280, w: 790, h: 300 };
  return (
    <AbsoluteFill>
      <Screen
        name={name}
        box={L.screen}
        from={18}
        keys={[key(0, wide, 30, 0.42), key(46, detail, 20, 0.5)]}
        overlay={(project) =>
          dg ? null : (
            <>
              <Ring project={project} b={Q.kg} from={chipAt[2]! + 4} />
              <Ring project={project} b={Q.kgSource} from={chipAt[2]! + 8} />
            </>
          )
        }
      />
      <Intake role="pricing" portrait={portrait} cards={[{ at: 2, node: <JobCard kind="mail" sub={dg ? 'Arabian Building Supplies' : 'Al Majid Trading'} title={dg ? 'RFQ: 2 x 20ft DG paint, Jebel Ali to Rotterdam' : 'Air freight quote, Dubai to Frankfurt'} /> }]} />
      <div style={{ position: 'absolute', left: 0, right: 0, top: portrait ? 1190 : 800, display: 'flex', justifyContent: 'center', gap: 18, flexWrap: 'wrap', padding: '0 40px' }}>
        {chips.map((c, i) => (
          <Pop key={c} at={chipAt[i]!} style={{ position: 'relative' }}>
            <Flag tone="accent" text={c} size={portrait ? 1.3 : 1.25} />
          </Pop>
        ))}
      </div>
    </AbsoluteFill>
  );
}

const rfqCues = (scene: SceneProps['scene']): Cue[] => [
  { at: 0, sound: 'click', volume: 0.35 },
  { at: 4, sound: 'whoosh', volume: 0.35 },
  ...[4, 6, 8].map((i) => ({ at: wordFrame(scene, i), sound: 'tick' as const, volume: 0.45 })),
];

// ---- 8. Rate requests ----------------------------------------------------------------------------

/** Scenario 11's fictional suppliers and how each answers (packages/fixtures › SUPPLIER_REPLY_SCRIPTS). */
const ASKED = ['Meridian Container Line', 'Coral Bay Logistics', 'Saltmarsh Shipping', 'Eastgate Feeder Lines', 'Blue Harbour Lines', 'Maas Cargo Partners', 'Dhow Point Shipping'];
const ANSWERS: Array<'mail' | 'pdf' | 'xlsx' | 'whatsapp' | null> = ['mail', 'mail', 'pdf', 'mail', 'xlsx', 'whatsapp', null];

function Rates({ scene, portrait }: SceneProps) {
  const frame = useCurrentFrame();
  const L = crewLayout(portrait);
  const batch = captured('launch-batch');
  const out = 22;
  const back = wordFrame(scene, 7);
  const quiet = wordFrame(scene, 10);
  const centre = L.intake;
  // The suppliers sit on an ellipse around the badge; requests go out along the lines, answers come back.
  const [rx, ry] = portrait ? [330, 400] : [650, 270];
  const spots = ASKED.map((_, i) => {
    const a = -Math.PI / 2 + Math.PI / ASKED.length + (2 * Math.PI * i) / ASKED.length;
    return [centre[0] + Math.cos(a) * rx, centre[1] + Math.sin(a) * ry] as [number, number];
  });
  const fade = interpolate(frame, [back + 30, back + 40], [1, 0], clamp);
  return (
    <AbsoluteFill>
      {batch ? (
        <Screen name="launch-batch" box={L.screen} from={back + 30} keys={[key(0, bx('launch-batch', 'reasons', Q.head), 30, 0.45)]} />
      ) : (
        <ScreenPlaceholder label="batch approval of rate requests (scenario 11)" box={L.screen} from={back + 30} />
      )}
      <AbsoluteFill style={{ opacity: fade }}>
        <svg width="100%" height="100%" style={{ position: 'absolute', inset: 0 }}>
          {spots.map(([x, y], i) => {
            const t = interpolate(frame, [out + i * 2, out + i * 2 + 10], [0, 1], { ...clamp, easing: easeOut });
            return <line key={i} x1={centre[0]} y1={centre[1]} x2={centre[0] + (x - centre[0]) * t} y2={centre[1] + (y - centre[1]) * t} style={{ stroke: T.line2 }} strokeWidth={2} strokeDasharray="6 8" />;
          })}
        </svg>
        {spots.map(([x, y], i) => {
          const answered = ANSWERS[i];
          const arrive = back + i * 3;
          return (
            <Pop key={ASKED[i]} at={out + i * 2 + 6} style={{ left: x, top: y, translate: '-50% -50%' }}>
              <div style={{ display: 'grid', justifyItems: 'center', gap: 8, fontFamily: 'Geist' }}>
                <span style={{ padding: portrait ? '10px 16px' : '10px 18px', borderRadius: 12, background: T.surface, border: `1px solid ${T.line2}`, color: T.text, fontWeight: 600, fontSize: portrait ? 24 : 22, whiteSpace: 'nowrap' }}>
                  {ASKED[i]}
                </span>
                {frame >= arrive ? (
                  answered ? (
                    <Flag tone="ok" text={{ mail: 'Email', pdf: 'PDF', xlsx: 'Excel', whatsapp: 'WhatsApp' }[answered]} size={0.8} />
                  ) : frame >= quiet ? (
                    <Flag tone="accent" text="Follow-up drafted" size={0.8} />
                  ) : (
                    <Flag tone="muted" text="No reply" size={0.8} />
                  )
                ) : null}
              </div>
            </Pop>
          );
        })}
      </AbsoluteFill>
      <div style={{ opacity: fade }}>
        <Intake role="procurement" portrait={portrait} settle={999} cards={[{ at: 2, node: <JobCard kind="mail" sub="Rates needed" title="Jebel Ali to Rotterdam, 2 x 20ft DG" /> }]} />
      </div>
      {frame >= back + 30 ? (
        <div style={{ position: 'absolute', left: L.settled[0], top: L.settled[1], translate: '-50% -50%' }}>
          <RoleBadge role="procurement" size={L.badge} from={back + 30} />
        </div>
      ) : null}
    </AbsoluteFill>
  );
}

const ratesCues = (scene: SceneProps['scene']): Cue[] => [
  { at: 0, sound: 'click', volume: 0.35 },
  { at: 4, sound: 'whoosh', volume: 0.35 },
  { at: 24, sound: 'whoosh', volume: 0.25 },
  ...[0, 1, 2, 3, 4, 5].map((i) => ({ at: wordFrame(scene, 7) + i * 3, sound: 'ping' as const, volume: 0.16 })),
  { at: wordFrame(scene, 10), sound: 'tick', volume: 0.45 },
];

// ---- 9. Compare ------------------------------------------------------------------------------------

function Compare({ scene, portrait }: SceneProps) {
  const L = crewLayout(portrait);
  if (!captured('launch-compare')) {
    return (
      <AbsoluteFill>
        <ScreenPlaceholder label="procurement comparison: all-in AED, flags, recommended (scenario 11)" box={L.screen} />
        <div style={{ position: 'absolute', left: L.settled[0], top: L.settled[1], translate: '-50% -50%' }}>
          <RoleBadge role="procurement" size={L.badge} />
        </div>
      </AbsoluteFill>
    );
  }
  const rates = bx('launch-compare', 'rates', Q.head);
  const flags = [bx('launch-compare', 'noLocal', Q.head), bx('launch-compare', 'trucking', Q.head)];
  const at = [wordFrame(scene, 9), wordFrame(scene, 10)];
  return (
    <AbsoluteFill>
      <Screen
        name="launch-compare"
        box={L.screen}
        swing={{ x: 18, y: 26 }}
        keys={[key(0, rates, 20, 0.45)]}
        overlay={(project) => (
          <>
            {flags.map((f, i) => (
              <Ring key={i} project={project} b={f} from={at[i]!} tone="crit" />
            ))}
            <Ring project={project} b={bx('launch-compare', 'recommended', Q.head)} from={wordFrame(scene, 3)} tone="ok" />
          </>
        )}
      />
      <div style={{ position: 'absolute', left: L.settled[0], top: L.settled[1], translate: '-50% -50%' }}>
        <RoleBadge role="procurement" size={L.badge} />
      </div>
    </AbsoluteFill>
  );
}

const compareCues = (scene: SceneProps['scene']): Cue[] => [
  { at: 0, sound: 'whoosh', volume: 0.3 },
  { at: wordFrame(scene, 9), sound: 'tick', volume: 0.45 },
  { at: wordFrame(scene, 10), sound: 'tick', volume: 0.45 },
];

// ---- 10. The quote, approved ------------------------------------------------------------------------

function Quote({ scene, portrait }: SceneProps) {
  const frame = useCurrentFrame();
  const click = wordFrame(scene, 8) + 2;
  const sent = frame >= click + 4;
  const box: Box = portrait ? { x: 40, y: 830, w: 1000, h: 520 } : { x: 640, y: 196, w: 1130, h: 690 };
  const stage: Box = portrait ? { x: -40, y: 250, w: 1160, h: 580 } : { x: -40, y: 360, w: 760, h: 380 };
  const approve = bx('launch-quote', 'approve', { x: 1027, y: 235, w: 152, h: 32 });
  const sentBox = bx('launch-sent', 'sent', { x: 1329, y: 134, w: 70, h: 20 });
  return (
    <AbsoluteFill>
      <div style={{ position: 'absolute', left: stage.x, top: stage.y, width: stage.w, height: stage.h }}>
        <Character keys={[{ at: -30, pose: 'approve' }]} clickAt={click} />
      </div>
      {sent ? (
        <Screen
          name="launch-sent"
          box={box}
          from={click + 2}
          swing={{ x: 0, y: 0 }}
          keys={[key(0, portrait ? { x: 960, y: 110, w: 450, h: 120 } : { x: 600, y: 120, w: 810, h: 230 }, 24, 0.45)]}
          overlay={(project) => <Ring project={project} b={sentBox} from={click + 8} tone="ok" />}
        />
      ) : (
        <Screen
          name="launch-quote"
          box={box}
          keys={
            portrait
              ? [key(0, { x: 609, y: 420, w: 440, h: 180 }, 16, 0.5), key(wordFrame(scene, 6), { x: 760, y: 150, w: 460, h: 140 }, 16, 0.5)]
              : [key(0, Q.draft, 20, 0.5), key(wordFrame(scene, 6), { x: 600, y: 120, w: 810, h: 230 }, 24, 0.45)]
          }
          overlay={(project) => <Cursor project={project} b={approve} from={click - 26} clickAt={click} />}
        />
      )}
      {sent ? (
        <Pop at={click + 6} style={{ left: portrait ? 540 : 1205, top: portrait ? 1250 : 790, translate: '-50% 0' }}>
          <Flag tone="ok" text="Sent to Al Majid Trading" size={portrait ? 1.3 : 1.1} />
        </Pop>
      ) : null}
    </AbsoluteFill>
  );
}

const quoteCues = (scene: SceneProps['scene']): Cue[] => [
  { at: wordFrame(scene, 8) + 2, sound: 'click', volume: 0.55 },
  { at: wordFrame(scene, 8) + 6, sound: 'chime', volume: 0.4 },
];

// ---- 11. Won -----------------------------------------------------------------------------------------

function Won({ portrait }: SceneProps) {
  const frame = useCurrentFrame();
  const L = crewLayout(portrait);
  const ship = captured('launch-won') ? 'launch-won' : 'launch-shipment';
  const t = interpolate(frame, [26, 36], [1, 0], clamp);
  return (
    <AbsoluteFill>
      <Screen name={ship} box={L.screen} from={30} keys={[key(0, portrait ? { x: 260, y: 40, w: 560, h: 300 } : { x: 260, y: 40, w: 1150, h: 380 }, 24, 0.45)]} />
      <AbsoluteFill style={{ opacity: t }}>
        <Pop at={0} style={{ left: portrait ? 120 : 560, top: portrait ? 640 : 330 }}>
          <div style={{ fontFamily: 'Geist' }}>
            <div style={{ fontSize: portrait ? 30 : 26, color: T.text2, fontWeight: 600, marginBottom: 10 }}>Al Majid Trading</div>
            <div style={{ background: T.surface, border: `1px solid ${T.line2}`, borderRadius: 26, borderTopLeftRadius: 6, padding: portrait ? '26px 34px' : '22px 30px', fontSize: portrait ? 56 : 50, fontWeight: 650, color: T.text }}>
              OK, go ahead.
            </div>
          </div>
        </Pop>
        <Pop at={10} style={{ left: portrait ? 640 : 1120, top: portrait ? 860 : 440 }}>
          <Flag tone="ok" text="Won" size={portrait ? 1.8 : 1.6} />
        </Pop>
      </AbsoluteFill>
      <Pop at={40} style={{ left: 0, right: 0, top: portrait ? 1200 : 790, display: 'flex', justifyContent: 'center' }}>
        <Flag tone="muted" text="Booking with the carrier: your team" size={portrait ? 1.2 : 1} />
      </Pop>
    </AbsoluteFill>
  );
}

const wonCues = (): Cue[] => [
  { at: 0, sound: 'ping', volume: 0.3 },
  { at: 10, sound: 'chime', volume: 0.3 },
  { at: 28, sound: 'whoosh', volume: 0.25 },
];

// ---- 12. Documents -----------------------------------------------------------------------------------

function Docs({ scene, portrait }: SceneProps) {
  const L = crewLayout(portrait);
  const row = bx('launch-check', 'weight', { x: 270, y: 237, w: 1128, h: 52 });
  const flag = bx('launch-check', 'flag', { x: 1209, y: 253, w: 151, h: 18 });
  const caught = wordFrame(scene, 6);
  const docs = [
    { title: 'Commercial invoice', sub: 'From the shipper' },
    { title: 'Packing list', sub: 'From the shipper' },
    { title: 'Bill of lading (draft)', sub: 'From the carrier' },
  ];
  return (
    <AbsoluteFill>
      <Screen
        name="launch-check"
        box={L.screen}
        from={30}
        swing={{ x: 16, y: 24 }}
        keys={
          portrait
            ? [key(0, { x: 260, y: 40, w: 560, h: 260 }, 16, 0.45), key(caught - 10, { x: 262, y: 170, w: 560, h: 130 }, 12, 0.5)]
            : [key(0, { x: 260, y: 40, w: 1150, h: 300 }, 20, 0.45), key(caught - 10, { x: 260, y: 160, w: 1150, h: 150 }, 16, 0.5)]
        }
        overlay={(project) => (
          <>
            <Ring project={project} b={row} from={caught} tone="crit" />
            <Ring project={project} b={flag} from={caught + 6} tone="crit" pad={6} />
          </>
        )}
      />
      <Intake
        role="documentation"
        portrait={portrait}
        settle={30}
        cards={docs.map((d, i) => ({ at: 2 + i * 6, node: <JobCard kind="pdf" sub={d.sub} title={d.title} width={420} />, from: [-200 - i * 80, (portrait ? 700 : 300) + i * 120] as [number, number] }))}
      />
      <Pop at={caught + 4} style={{ left: 0, right: 0, top: portrait ? 1210 : 790, display: 'flex', justifyContent: 'center' }}>
        <Flag tone="crit" text="Gross weight: 18,400 kg on the B/L, 18,040 kg on the packing list" size={portrait ? 0.95 : 1} />
      </Pop>
    </AbsoluteFill>
  );
}

const docsCues = (scene: SceneProps['scene']): Cue[] => [
  { at: 0, sound: 'click', volume: 0.35 },
  { at: 2, sound: 'whoosh', volume: 0.3 },
  { at: 10, sound: 'whoosh', volume: 0.25 },
  { at: wordFrame(scene, 6), sound: 'tick', volume: 0.5 },
];

// ---- 13. Disruption Watch (M16: placeholder until it is built) ----------------------------------------

function Watch({ scene, portrait }: SceneProps) {
  const L = crewLayout(portrait);
  const land = 4;
  return (
    <AbsoluteFill>
      <ScreenPlaceholder label="Disruption Watch: advisory impact card (M16, not built yet)" box={L.screen} from={wordFrame(scene, 6)} />
      <Pop at={land} until={wordFrame(scene, 6)} style={{ left: L.intake[0], top: L.intake[1], translate: '-50% -50%' }}>
        <JobCard kind="mail" sub="Carrier advisory" title="New surcharge on Red Sea routings" width={portrait ? 760 : 640} />
      </Pop>
      <div style={{ position: 'absolute', left: L.settled[0], top: L.settled[1], translate: '-50% -50%', display: 'flex', alignItems: 'center', gap: 14, fontFamily: 'Geist', fontWeight: 600, fontSize: portrait ? 30 : 26, color: T.text, padding: '10px 22px', borderRadius: 999, background: T.surface, border: `1px solid ${T.accent}` }}>
        <LogoMark size={portrait ? 34 : 30} />
        Disruption Watch
      </div>
    </AbsoluteFill>
  );
}

const watchCues = (): Cue[] => [{ at: 4, sound: 'ping', volume: 0.3 }];

// ---- 14. Get paid -------------------------------------------------------------------------------------

function Bills({ scene, portrait }: SceneProps) {
  const frame = useCurrentFrame();
  const L = crewLayout(portrait);
  const second = wordFrame(scene, 7) - 4;
  const waiting = bx('launch-invoice', 'waiting', { x: 270, y: 305, w: 796, h: 44 });
  const cost = bx('launch-cost', 'header', { x: 609, y: 134, w: 790, h: 132 });
  const whip = interpolate(frame, [second, second + 8], [0, 1], { ...clamp, easing: easeOut });
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{ translate: `${-whip * 120}%  0`, filter: whip > 0 && whip < 1 ? `blur(${(1 - Math.abs(whip - 0.5) * 2) * 16}px)` : undefined }}>
        <Screen
          name="launch-invoice"
          box={L.screen}
          from={26}
          keys={
            portrait
              ? [key(0, { x: 260, y: 40, w: 560, h: 260 }, 16, 0.45), key(wordFrame(scene, 5), { x: 262, y: 260, w: 560, h: 130 }, 12, 0.5)]
              : [key(0, { x: 260, y: 40, w: 1150, h: 340 }, 20, 0.45), key(wordFrame(scene, 5), { x: 260, y: 240, w: 820, h: 160 }, 16, 0.5)]
          }
          overlay={(project) => <Ring project={project} b={waiting} from={wordFrame(scene, 6)} tone="crit" />}
        />
        <Intake role="payables" portrait={portrait} cards={[{ at: 2, node: <JobCard kind="pdf" sub="Gulf Line Haulage" title="Invoice INV-20931" width={460} /> }]} />
        <Pop at={wordFrame(scene, 6) + 4} style={{ left: 0, right: 0, top: portrait ? 1210 : 790, display: 'flex', justifyContent: 'center' }}>
          <Flag tone="crit" text="Waiting time AED 600: not in the quote" size={portrait ? 1.1 : 1} />
        </Pop>
      </AbsoluteFill>
      {frame >= second ? (
        <AbsoluteFill style={{ translate: `${(1 - whip) * 120}% 0` }}>
          <Screen name="launch-cost" box={L.screen} from={second} swing={{ x: 0, y: 0 }} keys={[key(0, portrait ? { x: 600, y: 110, w: 520, h: 210 } : { x: 600, y: 110, w: 810, h: 200 }, 20, 0.45)]} overlay={(project) => <Ring project={project} b={cost} from={wordFrame(scene, 9)} tone="accent" />} />
          <div style={{ position: 'absolute', left: L.settled[0], top: L.settled[1], translate: '-50% -50%' }}>
            <RoleBadge role="cost" size={L.badge} from={second + 4} />
          </div>
          <Pop at={wordFrame(scene, 10)} style={{ left: 0, right: 0, top: portrait ? 1210 : 790, display: 'flex', justifyContent: 'center' }}>
            <Flag tone="accent" text="Not billed to Al Noor Trading yet" size={portrait ? 1.1 : 1} />
          </Pop>
        </AbsoluteFill>
      ) : null}
    </AbsoluteFill>
  );
}

const billsCues = (scene: SceneProps['scene']): Cue[] => [
  { at: 0, sound: 'click', volume: 0.35 },
  { at: 4, sound: 'whoosh', volume: 0.35 },
  { at: wordFrame(scene, 6), sound: 'tick', volume: 0.5 },
  { at: wordFrame(scene, 7) - 4, sound: 'whoosh', volume: 0.3 },
  { at: wordFrame(scene, 10), sound: 'tick', volume: 0.5 },
];

// ---- 15. The morning brief ------------------------------------------------------------------------

function Brief({ portrait }: SceneProps) {
  const frame = useCurrentFrame();
  const s = phoneShot('launch-brief');
  const brief = s.boxes.brief ?? { x: 46, y: 1026, w: 256, h: 428 };
  const phone: Box = portrait ? { x: 250, y: 330, w: 580, h: 1000 } : { x: 760, y: 150, w: 400, h: 740 };
  const t = interpolate(frame, [0, 22], [0, 1], { ...clamp, easing: easeOut });
  return (
    <AbsoluteFill>
      <div style={{ position: 'absolute', left: phone.x - 18, top: phone.y - 18, width: phone.w + 36, height: phone.h + 36, perspective: 1600 }}>
        <div style={{ position: 'absolute', inset: 0, borderRadius: 64, background: '#050506', border: `2px solid ${T.line2}`, transform: `rotateY(${(1 - t) * -70}deg) rotateZ(${(1 - t) * 8}deg)`, opacity: Math.min(1, t * 2), boxShadow: '0 50px 120px -30px rgba(0,0,0,.95)' }}>
          <div style={{ position: 'absolute', inset: 18, borderRadius: 48, overflow: 'hidden' }}>
            <Screen name="launch-brief" capture="phone" box={{ x: 0, y: 0, w: phone.w, h: phone.h }} swing={{ x: 0, y: 0 }} keys={[key(0, { x: brief.x, y: brief.y - 120, w: brief.w, h: brief.h + 120 }, 10, 0.5)]} drift={0.04} />
          </div>
        </div>
      </div>
      <div style={{ position: 'absolute', left: portrait ? 0 : 1220, right: portrait ? 0 : undefined, top: portrait ? 250 : 420, display: 'flex', justifyContent: 'center' }}>
        <RoleBadge role="chief" size={portrait ? 52 : 48} from={6} />
      </div>
    </AbsoluteFill>
  );
}

const briefCues = (): Cue[] => [
  { at: 0, sound: 'whoosh', volume: 0.3 },
  { at: 18, sound: 'ping', volume: 0.35 },
];

export const CREW: Record<'rfq' | 'rates' | 'compare' | 'quote' | 'won' | 'docs' | 'watch' | 'bills' | 'brief', SceneDef> = {
  rfq: { Component: Rfq, cues: rfqCues, enter: 'zoom' },
  rates: { Component: Rates, cues: ratesCues, enter: 'whip' },
  compare: { Component: Compare, cues: compareCues, enter: 'whip' },
  quote: { Component: Quote, cues: quoteCues, enter: 'whip' },
  won: { Component: Won, cues: wonCues, enter: 'whip' },
  docs: { Component: Docs, cues: docsCues, enter: 'whip' },
  watch: { Component: Watch, cues: watchCues, enter: 'whip' },
  bills: { Component: Bills, cues: billsCues, enter: 'whip' },
  brief: { Component: Brief, cues: briefCues, enter: 'zoom' },
};

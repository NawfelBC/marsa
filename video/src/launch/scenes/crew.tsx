import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion';
import type { CameraKey } from '../../camera';
import { Cursor, Ring } from '../../overlays';
import { phoneShot, shot, type Box } from '../../shots';
import { RoleBadge } from '../Badge';
import { Character } from '../Character';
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

const key = (at: number, target: Box, pad = 24, anchorY?: number): CameraKey => ({
  at,
  target,
  pad,
  anchorY,
});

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

// Q-1195 (scenario 11's quote, launch-rfq): Arabian Building Supplies, DG paint, Jebel Ali → Rotterdam.
const R = {
  head: { x: 260, y: 30, w: 1150, h: 200 },
  headNarrow: { x: 262, y: 30, w: 560, h: 190 },
  headAndPanel: { x: 260, y: 30, w: 1150, h: 400 },
  panel: { x: 900, y: 220, w: 510, h: 200 },
  route: { x: 270, y: 145, w: 225, h: 60 },
  weight: { x: 1119, y: 260, w: 280, h: 24 },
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
  const wide = dg
    ? portrait
      ? R.headNarrow
      : R.head
    : portrait
      ? { x: 600, y: 120, w: 480, h: 230 }
      : Q.head;
  const detail = dg
    ? portrait
      ? R.panel
      : R.headAndPanel
    : portrait
      ? { x: 840, y: 400, w: 560, h: 180 }
      : { x: 609, y: 280, w: 790, h: 300 };
  return (
    <AbsoluteFill>
      <Screen
        name={name}
        box={L.screen}
        from={18}
        keys={[key(0, wide, 30, 0.42), key(46, detail, 20, 0.5)]}
        overlay={(project) =>
          dg ? (
            <>
              <Ring project={project} b={R.route} from={chipAt[0]! + 4} />
              <Ring project={project} b={R.weight} from={chipAt[2]! + 4} pad={6} />
            </>
          ) : (
            <>
              <Ring project={project} b={Q.kg} from={chipAt[2]! + 4} />
              <Ring project={project} b={Q.kgSource} from={chipAt[2]! + 8} />
            </>
          )
        }
      />
      <Intake
        role="pricing"
        portrait={portrait}
        cards={[
          {
            at: 2,
            node: (
              <JobCard
                kind="mail"
                sub={dg ? 'Arabian Building Supplies' : 'Al Majid Trading'}
                title={
                  dg
                    ? 'RFQ: 2 x 20ft DG paint, Jebel Ali to Rotterdam'
                    : 'Air freight quote, Dubai to Frankfurt'
                }
              />
            ),
          },
        ]}
      />
      {/* 9:16: the chips stack over the screen's lower edge, clear of the caption. */}
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: portrait ? 1000 : L.chipTop,
          display: 'flex',
          flexDirection: portrait ? 'column' : 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: portrait ? 14 : 18,
          flexWrap: 'wrap',
          padding: '0 40px',
        }}
      >
        {chips.map((c, i) => (
          <Pop key={c} at={chipAt[i]!} style={{ position: 'relative' }}>
            <Flag tone="accent" text={c} size={portrait ? 1.2 : 1.25} />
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
const ASKED = [
  'Meridian Container Line',
  'Coral Bay Logistics',
  'Saltmarsh Shipping',
  'Eastgate Feeder Lines',
  'Blue Harbour Lines',
  'Hanse Forwarding',
  'Maas Cargo Partners',
  'Dhow Point Shipping',
];
const ANSWERS: Array<'mail' | 'pdf' | 'xlsx' | 'whatsapp' | null> = [
  'mail',
  'mail',
  'pdf',
  'mail',
  'xlsx',
  'mail',
  'whatsapp',
  null,
];

// The batch approval (launch-batch), measured on its desktop capture.
const B = {
  head: { x: 600, y: 120, w: 810, h: 170 },
  plan: { x: 610, y: 292, w: 788, h: 204 },
  approve: { x: 808, y: 234, w: 150, h: 31 },
};

function Rates({ scene, portrait }: SceneProps) {
  const frame = useCurrentFrame();
  const L = crewLayout(portrait);
  const batch = captured('launch-batch');
  // "asks your own suppliers" → the batch, approved; "and chases the quiet ones" → the answers come back.
  const click = wordFrame(scene, 6);
  const out = click + 10;
  const back = wordFrame(scene, 8);
  const quiet = wordFrame(scene, 10);
  const centre = L.intake;
  // On an ellipse around the badge in 16:9; in two columns of four either side of it in 9:16.
  const spots = ASKED.map((_, i) => {
    if (portrait) return [i < 4 ? 270 : 810, [450, 610, 930, 1090][i % 4]!] as [number, number];
    const a = -Math.PI / 2 + Math.PI / ASKED.length + (2 * Math.PI * i) / ASKED.length;
    return [centre[0] + Math.cos(a) * 650, centre[1] + Math.sin(a) * 270] as [number, number];
  });
  const approve = bx('launch-batch', 'approve', B.approve);
  const showScreen = frame < out;
  return (
    <AbsoluteFill>
      {showScreen ? (
        batch ? (
          <Screen
            name="launch-batch"
            box={L.screen}
            from={20}
            keys={
              portrait
                ? [
                    key(0, { x: 600, y: 120, w: 520, h: 160 }, 16, 0.45),
                    key(click - 22, { x: 610, y: 292, w: 560, h: 210 }, 12, 0.5),
                  ]
                : [key(0, B.head, 24, 0.45), key(click - 22, { x: 600, y: 160, w: 810, h: 340 }, 16, 0.5)]
            }
            overlay={(project) => <Cursor project={project} b={approve} from={click - 18} clickAt={click} />}
          />
        ) : (
          <ScreenPlaceholder label="batch approval of rate requests (scenario 11)" box={L.screen} from={20} />
        )
      ) : (
        <AbsoluteFill>
          <svg width="100%" height="100%" style={{ position: 'absolute', inset: 0 }}>
            {spots.map(([x, y], i) => {
              const t = interpolate(frame, [out + i, out + i + 8], [0, 1], { ...clamp, easing: easeOut });
              return (
                <line
                  key={i}
                  x1={centre[0]}
                  y1={centre[1]}
                  x2={centre[0] + (x - centre[0]) * t}
                  y2={centre[1] + (y - centre[1]) * t}
                  style={{ stroke: T.line2 }}
                  strokeWidth={2}
                  strokeDasharray="6 8"
                />
              );
            })}
          </svg>
          {spots.map(([x, y], i) => {
            const answered = ANSWERS[i];
            const arrive = back + i * 2;
            return (
              <Pop key={ASKED[i]} at={out + i + 4} style={{ left: x, top: y, translate: '-50% -50%' }}>
                <div style={{ display: 'grid', justifyItems: 'center', gap: 8, fontFamily: 'Geist' }}>
                  <span
                    style={{
                      padding: '10px 18px',
                      borderRadius: 12,
                      background: T.surface,
                      border: `1px solid ${T.line2}`,
                      color: T.text,
                      fontWeight: 600,
                      fontSize: portrait ? 26 : 23,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {ASKED[i]}
                  </span>
                  {frame >= arrive ? (
                    answered ? (
                      <Flag
                        tone="ok"
                        text={{ mail: 'Email', pdf: 'PDF', xlsx: 'Excel', whatsapp: 'WhatsApp' }[answered]}
                        size={0.85}
                      />
                    ) : frame >= quiet ? (
                      <Flag tone="accent" text="Follow-up drafted" size={0.85} />
                    ) : (
                      <Flag tone="muted" text="No reply" size={0.85} />
                    )
                  ) : null}
                </div>
              </Pop>
            );
          })}
          <div style={{ position: 'absolute', left: centre[0], top: centre[1], translate: '-50% -50%' }}>
            <RoleBadge role="procurement" size={L.badge * 1.4} pulses={[back + 6, quiet]} />
          </div>
        </AbsoluteFill>
      )}
      {showScreen ? (
        <Intake
          role="procurement"
          portrait={portrait}
          settle={22}
          cards={[
            {
              at: 2,
              node: <JobCard kind="mail" sub="Rates needed" title="Jebel Ali to Rotterdam, 2 x 20ft DG" />,
            },
          ]}
        />
      ) : null}
    </AbsoluteFill>
  );
}

const ratesCues = (scene: SceneProps['scene']): Cue[] => [
  { at: 0, sound: 'click', volume: 0.35 },
  { at: 4, sound: 'whoosh', volume: 0.35 },
  { at: wordFrame(scene, 6), sound: 'click', volume: 0.5 },
  { at: wordFrame(scene, 6) + 10, sound: 'whoosh', volume: 0.3 },
  ...[0, 1, 2, 3, 4, 5, 6].map((i) => ({
    at: wordFrame(scene, 8) + i * 2,
    sound: 'ping' as const,
    volume: 0.14,
  })),
  { at: wordFrame(scene, 10), sound: 'tick', volume: 0.45 },
];

// ---- 9. Compare ------------------------------------------------------------------------------------

// The comparison on Q-1195 (launch-compare). Positions come from the capture's boxes.
const FALLBACK = { x: 269, y: 1344, w: 818, h: 120 };

/** "AED 13,596.83" → 13596.83, from the text the capture recorded for a box. */
function aed(text: string | undefined): number | null {
  const m = text?.match(/AED ([\d,]+(?:\.\d+)?)/);
  return m ? Number(m[1]!.replace(/,/g, '')) : null;
}

function Compare({ scene, portrait }: SceneProps) {
  const frame = useCurrentFrame();
  const L = crewLayout(portrait);
  if (!captured('launch-compare')) {
    return (
      <AbsoluteFill>
        <ScreenPlaceholder
          label="procurement comparison: all-in AED, flags, recommended (scenario 11)"
          box={L.screen}
        />
        <div style={{ position: 'absolute', left: L.settled[0], top: L.settled[1], translate: '-50% -50%' }}>
          <RoleBadge role="procurement" size={L.badge} />
        </div>
      </AbsoluteFill>
    );
  }
  const s = shot('landscape', 'launch-compare');
  const rec = s.boxes.recommended;
  const card = s.boxes.recommendedCard ?? FALLBACK;
  const total = aed(rec?.text);
  const supplier = rec?.text?.match(/Recommended: (.+?) ·/)?.[1];
  const coral = s.boxes.coral ?? FALLBACK;
  const meridian = s.boxes.meridian ?? FALLBACK;
  const flag = s.boxes.noLocal ?? FALLBACK;
  const words = s.boxes.words;
  const allIn = wordFrame(scene, 5);
  const missing = wordFrame(scene, 9);
  const flagged = wordFrame(scene, 11);
  const focus = { x: 270, y: coral.y, w: 818, h: words ? Math.min(words.y + words.h - coral.y, 360) : 120 };
  return (
    <AbsoluteFill>
      <Screen
        name="launch-compare"
        box={L.screen}
        swing={{ x: 18, y: 26 }}
        keys={
          portrait
            ? [
                key(0, { x: 269, y: card.y, w: 560, h: card.h }, 14, 0.45),
                key(allIn - 6, { x: 520, y: coral.y, w: 560, h: 130 }, 12, 0.5),
                key(missing - 6, { x: 270, y: focus.y, w: 560, h: focus.h }, 12, 0.5),
              ]
            : [
                key(0, { x: 269, y: card.y, w: 818, h: coral.y + 120 - card.y }, 20, 0.45),
                key(missing - 6, focus, 16, 0.5),
              ]
        }
        overlay={(project) => (
          <>
            {rec ? (
              <Ring
                project={project}
                b={rec}
                from={wordFrame(scene, 3)}
                until={missing - 6}
                tone="ok"
                pad={6}
              />
            ) : null}
            <Ring project={project} b={flag} from={flagged - 4} tone="crit" pad={6} />
          </>
        )}
      />
      <div style={{ position: 'absolute', left: L.settled[0], top: L.settled[1], translate: '-50% -50%' }}>
        <RoleBadge role="procurement" size={L.badge} />
      </div>
      {total !== null && supplier ? (
        <Pop
          at={wordFrame(scene, 3)}
          until={missing - 4}
          style={{ left: 0, right: 0, top: L.chipTop, display: 'flex', justifyContent: 'center' }}
        >
          <Flag
            tone="ok"
            size={portrait ? 1.15 : 1.15}
            text={`Recommended: ${supplier} · AED ${(total * interpolate(frame, [wordFrame(scene, 3), allIn + 6], [0, 1], { ...clamp, easing: easeOut })).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} all-in`}
          />
        </Pop>
      ) : null}
      <Pop
        at={flagged}
        style={{ left: 0, right: 0, top: L.chipTop, display: 'flex', justifyContent: 'center' }}
      >
        <Flag tone="crit" text="No local charges stated (THC, documents)" size={portrait ? 1.05 : 1.1} />
      </Pop>
    </AbsoluteFill>
  );
}

const compareCues = (scene: SceneProps['scene']): Cue[] => [
  { at: 0, sound: 'whoosh', volume: 0.3 },
  { at: wordFrame(scene, 3), sound: 'tick', volume: 0.4 },
  { at: wordFrame(scene, 11), sound: 'tick', volume: 0.5 },
];

// ---- 10. The quote, approved ------------------------------------------------------------------------

// Q-1194's price, scrolled into view (launch-margin): measured on its desktop capture.
const M = {
  optionB: { x: 1223, y: 344, w: 176, h: 28 },
  margin: { x: 610, y: 650, w: 788, h: 40 },
  price: { x: 610, y: 690, w: 788, h: 40 },
  table: { x: 609, y: 340, w: 790, h: 400 },
};

/** Scene 10's job: scenario 11's DG quote when captured, else Q-1194 (seeded). */
function quoteJob() {
  if (captured('launch-draft-sent')) {
    const d = shot('landscape', 'launch-draft-margin').boxes;
    return {
      top: 'launch-draft',
      margin: 'launch-draft-margin',
      sent: 'launch-draft-sent',
      customer: 'Arabian Building Supplies',
      table: d.breakdown ?? M.table,
      marginRow: d.margin ?? M.margin,
      option: null,
      approve: bx('launch-draft', 'approve', { x: 1027, y: 235, w: 152, h: 32 }),
      sentBox: bx('launch-draft-sent', 'sent', { x: 1329, y: 134, w: 70, h: 20 }),
    };
  }
  return {
    top: 'launch-quote',
    margin: 'launch-margin',
    sent: 'launch-sent',
    customer: 'Al Majid Trading',
    table: M.table,
    marginRow: M.margin,
    option: M.optionB,
    approve: bx('launch-quote', 'approve', { x: 1027, y: 235, w: 152, h: 32 }),
    sentBox: bx('launch-sent', 'sent', { x: 1329, y: 134, w: 70, h: 20 }),
  };
}

function Quote({ scene, portrait }: SceneProps) {
  const frame = useCurrentFrame();
  const job = quoteJob();
  // "You pick one." → the option; "Marsa drafts the quote." → its margin; "You approve." → the click.
  const drafts = wordFrame(scene, 3);
  const approveIn = wordFrame(scene, 6) - 10;
  const click = wordFrame(scene, 8) + 2;
  const box: Box = portrait ? { x: 40, y: 830, w: 1000, h: 410 } : { x: 640, y: 196, w: 1130, h: 640 };
  const stage: Box = portrait ? { x: -40, y: 250, w: 1160, h: 580 } : { x: -40, y: 360, w: 760, h: 380 };
  const phase = frame < approveIn ? 'price' : frame < click + 4 ? 'approve' : 'sent';
  const lower = { x: job.marginRow.x, y: job.marginRow.y - 60, w: job.marginRow.w, h: 140 };
  return (
    <AbsoluteFill>
      <div style={{ position: 'absolute', left: stage.x, top: stage.y, width: stage.w, height: stage.h }}>
        <Character keys={[{ at: -30, pose: 'approve' }]} clickAt={click} />
      </div>
      {phase === 'price' ? (
        <Screen
          name={job.margin}
          box={box}
          keys={
            portrait
              ? [
                  key(0, { x: job.table.x, y: job.table.y, w: 520, h: 160 }, 16, 0.5),
                  key(drafts, { x: lower.x, y: lower.y, w: 560, h: lower.h }, 12, 0.5),
                ]
              : [key(0, job.table, 20, 0.5), key(drafts, lower, 16, 0.5)]
          }
          overlay={(project) => (
            <>
              {job.option ? <Ring project={project} b={job.option} from={wordFrame(scene, 1)} /> : null}
              <Ring project={project} b={job.marginRow} from={drafts + 8} />
            </>
          )}
        />
      ) : phase === 'approve' ? (
        <Screen
          name={job.top}
          // A shorter window, ending under the buttons: the line below them is about evidence the draft
          // doesn't store (its figures are computed), which needs explaining the video has no time for.
          box={portrait ? { ...box, h: 300 } : { ...box, y: box.y + 140, h: 360 }}
          from={approveIn}
          swing={{ x: 0, y: 8 }}
          keys={[
            key(
              0,
              {
                x: job.approve.x - (portrait ? 260 : 420),
                y: job.approve.y - 75,
                w: portrait ? 460 : 810,
                h: 107,
              },
              12,
              portrait ? 0.5 : 0.73,
            ),
          ]}
          overlay={(project) => (
            <Cursor project={project} b={job.approve} from={approveIn + 2} clickAt={click} />
          )}
        />
      ) : (
        <Screen
          name={job.sent}
          box={portrait ? { ...box, h: 260 } : { ...box, y: box.y + 140, h: 300 }}
          from={click + 2}
          swing={{ x: 0, y: 0 }}
          keys={[
            key(
              0,
              {
                x: job.sentBox.x - (portrait ? 720 : 730),
                y: job.sentBox.y - 20,
                w: portrait ? 790 : 810,
                h: 90,
              },
              12,
              0.65,
            ),
          ]}
          overlay={(project) => <Ring project={project} b={job.sentBox} from={click + 8} tone="ok" />}
        />
      )}
      {phase === 'price' ? (
        <Pop
          at={drafts + 10}
          style={{ left: portrait ? 540 : 1205, top: portrait ? 1262 : 852, translate: '-50% 0' }}
        >
          <Flag tone="accent" text="Margin computed by Marsa, not by the AI" size={portrait ? 1.05 : 1} />
        </Pop>
      ) : null}
      {phase === 'sent' ? (
        <Pop
          at={click + 6}
          style={{ left: portrait ? 540 : 1205, top: portrait ? 1262 : 852, translate: '-50% 0' }}
        >
          <Flag tone="ok" text={`Sent to ${job.customer}`} size={portrait ? 1.3 : 1.1} />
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
  const dg = captured('launch-draft-sent');
  const who = dg ? 'Lina Haddad · Arabian Building Supplies' : 'Hassan Al Majid · Al Majid Trading';
  return (
    <AbsoluteFill>
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: portrait ? 620 : 300,
          display: 'grid',
          justifyItems: 'center',
          gap: portrait ? 44 : 36,
        }}
      >
        <Pop at={0} style={{ position: 'relative' }}>
          <div style={{ fontFamily: 'Geist' }}>
            <div style={{ fontSize: portrait ? 32 : 28, color: T.text2, fontWeight: 600, marginBottom: 12 }}>
              {who}
            </div>
            <div
              style={{
                background: T.surface,
                border: `1px solid ${T.line2}`,
                borderRadius: 28,
                borderTopLeftRadius: 6,
                padding: portrait ? '28px 38px' : '24px 34px',
                fontSize: portrait ? 64 : 58,
                fontWeight: 650,
                color: T.text,
              }}
            >
              OK, go ahead.
            </div>
          </div>
        </Pop>
        <Pop at={12} style={{ position: 'relative' }}>
          <Flag tone="ok" text="Won" size={portrait ? 2 : 1.8} />
        </Pop>
        <Pop at={30} style={{ position: 'relative' }}>
          <Flag tone="muted" text="Booking with the carrier: your team" size={portrait ? 1.25 : 1.1} />
        </Pop>
      </div>
    </AbsoluteFill>
  );
}

const wonCues = (): Cue[] => [
  { at: 0, sound: 'ping', volume: 0.3 },
  { at: 12, sound: 'chime', volume: 0.3 },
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
            ? [
                key(0, { x: 260, y: 40, w: 560, h: 260 }, 16, 0.45),
                key(caught - 10, { x: 262, y: 170, w: 560, h: 130 }, 12, 0.5),
              ]
            : [
                key(0, { x: 260, y: 40, w: 1150, h: 300 }, 20, 0.45),
                key(caught - 10, { x: 260, y: 160, w: 1150, h: 150 }, 16, 0.5),
              ]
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
        cards={docs.map((d, i) => ({
          at: 2 + i * 6,
          node: <JobCard kind="pdf" sub={d.sub} title={d.title} width={420} />,
          from: [-200 - i * 80, (portrait ? 700 : 300) + i * 120] as [number, number],
        }))}
      />
      <Pop
        at={caught + 4}
        style={{ left: 0, right: 0, top: L.chipTop, display: 'flex', justifyContent: 'center' }}
      >
        <Flag
          tone="crit"
          text="Gross weight: 18,400 kg on the B/L, 18,040 kg on the packing list"
          size={portrait ? 0.95 : 1}
        />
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

// ---- 13. Disruption Watch ----------------------------------------------------------------------------

// Scenario 13 (launch-advisory): Meridian's war risk surcharge, read by the Shipment Controller and matched
// against the open quotes and shipments on Meridian. Measured on launch-advisory-desktop (1440 × 810 CSS px).
// 9:16 uses the 390 px phone layout (launch-advisory-phone), where each job lists its AED impact.
const A = {
  head: { x: 260, y: 40, w: 1150, h: 340 },
  affects: { x: 269, y: 135, w: 1130, h: 230 },
  phoneHead: { x: 0, y: 60, w: 390, h: 330 },
  // The page width sets the zoom (no side margins), so ~355 px of the page show: just the four rows.
  phoneAffects: { x: 0, y: 198, w: 390, h: 364 },
};

function Watch({ scene, portrait }: SceneProps) {
  const L = crewLayout(portrait);
  // "Marsa shows which jobs are hit": the camera goes to the jobs as it is said.
  const hit = wordFrame(scene, 7);
  if (!captured('launch-advisory')) {
    return (
      <AbsoluteFill>
        <ScreenPlaceholder
          label="Disruption Watch: advisory impact card (scenario 13)"
          box={L.screen}
          from={hit}
        />
      </AbsoluteFill>
    );
  }
  const affects = bx('launch-advisory', 'affects', A.affects);
  // The card's own count ("2 open quotes, 2 shipments affected"), as the screen shows it.
  const headline =
    shot('landscape', 'launch-advisory').boxes.headline?.text ?? 'Open quotes and shipments affected';
  return (
    <AbsoluteFill>
      <Screen
        name="launch-advisory"
        box={L.screen}
        from={26}
        swing={{ x: 16, y: 24 }}
        capture={portrait ? 'phone' : 'desktop'}
        keys={
          portrait
            ? [key(0, A.phoneHead, 12, 0.5), key(hit - 10, A.phoneAffects, 0, 0.5)]
            : [key(0, A.head, 20, 0.45), key(hit - 10, A.affects, 16, 0.5)]
        }
        // In 9:16 the rows fill the screen edge to edge: the chip names them, no ring.
        overlay={(project) => (portrait ? null : <Ring project={project} b={affects} from={hit} pad={8} />)}
      />
      <Intake
        role="shipment"
        portrait={portrait}
        settle={28}
        cards={[
          {
            at: 2,
            node: (
              <JobCard
                kind="mail"
                sub="Carrier advisory · Meridian Container Line"
                title="War Risk Surcharge, Arabian Gulf"
                width={portrait ? 760 : 640}
              />
            ),
          },
        ]}
      />
      <Pop
        at={hit + 4}
        style={{ left: 0, right: 0, top: L.chipTop, display: 'flex', justifyContent: 'center' }}
      >
        <Flag tone="warn" text={headline} size={portrait ? 1.1 : 1} />
      </Pop>
    </AbsoluteFill>
  );
}

const watchCues = (scene: SceneProps['scene']): Cue[] => [
  { at: 2, sound: 'ping', volume: 0.3 },
  { at: 4, sound: 'whoosh', volume: 0.25 },
  { at: wordFrame(scene, 7), sound: 'tick', volume: 0.5 },
];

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
      <AbsoluteFill
        style={{
          translate: `${-whip * 120}%  0`,
          filter: whip > 0 && whip < 1 ? `blur(${(1 - Math.abs(whip - 0.5) * 2) * 16}px)` : undefined,
        }}
      >
        <Screen
          name="launch-invoice"
          box={L.screen}
          from={26}
          keys={
            portrait
              ? [
                  key(0, { x: 260, y: 40, w: 560, h: 260 }, 16, 0.45),
                  key(wordFrame(scene, 5), { x: 262, y: 260, w: 560, h: 130 }, 12, 0.5),
                ]
              : [
                  key(0, { x: 260, y: 40, w: 1150, h: 340 }, 20, 0.45),
                  key(wordFrame(scene, 5), { x: 260, y: 240, w: 820, h: 160 }, 16, 0.5),
                ]
          }
          overlay={(project) => <Ring project={project} b={waiting} from={wordFrame(scene, 6)} tone="crit" />}
        />
        <Intake
          role="payables"
          portrait={portrait}
          cards={[
            {
              at: 2,
              node: <JobCard kind="pdf" sub="Gulf Line Haulage" title="Invoice INV-20931" width={460} />,
            },
          ]}
        />
        <Pop
          at={wordFrame(scene, 6) + 4}
          style={{ left: 0, right: 0, top: L.chipTop, display: 'flex', justifyContent: 'center' }}
        >
          <Flag tone="crit" text="Waiting time AED 600: not in the quote" size={portrait ? 1.1 : 1} />
        </Pop>
      </AbsoluteFill>
      {frame >= second ? (
        <AbsoluteFill style={{ translate: `${(1 - whip) * 120}% 0` }}>
          <Screen
            name="launch-cost"
            box={L.screen}
            from={second}
            swing={{ x: 0, y: 0 }}
            keys={[
              key(
                0,
                portrait ? { x: 600, y: 110, w: 720, h: 210 } : { x: 600, y: 110, w: 810, h: 200 },
                20,
                0.45,
              ),
            ]}
            overlay={(project) => (
              <Ring project={project} b={cost} from={wordFrame(scene, 9)} tone="accent" />
            )}
          />
          <div
            style={{ position: 'absolute', left: L.settled[0], top: L.settled[1], translate: '-50% -50%' }}
          >
            <RoleBadge role="cost" size={L.badge} from={second + 4} />
          </div>
          <Pop
            at={wordFrame(scene, 10)}
            style={{ left: 0, right: 0, top: L.chipTop, display: 'flex', justifyContent: 'center' }}
          >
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
      <div
        style={{
          position: 'absolute',
          left: phone.x - 18,
          top: phone.y - 18,
          width: phone.w + 36,
          height: phone.h + 36,
          perspective: 1600,
        }}
      >
        <div
          style={{
            position: 'absolute',
            inset: 0,
            borderRadius: 64,
            background: '#050506',
            border: `2px solid ${T.line2}`,
            transform: `rotateY(${(1 - t) * -70}deg) rotateZ(${(1 - t) * 8}deg)`,
            opacity: Math.min(1, t * 2),
            boxShadow: '0 50px 120px -30px rgba(0,0,0,.95)',
          }}
        >
          <div style={{ position: 'absolute', inset: 18, borderRadius: 48, overflow: 'hidden' }}>
            <Screen
              name="launch-brief"
              capture="phone"
              box={{ x: 0, y: 0, w: phone.w, h: phone.h }}
              swing={{ x: 0, y: 0 }}
              keys={[key(0, { x: brief.x, y: brief.y - 120, w: brief.w, h: brief.h + 120 }, 10, 0.5)]}
              drift={0.04}
            />
          </div>
        </div>
      </div>
      <div
        style={{
          position: 'absolute',
          left: portrait ? 0 : 1220,
          right: portrait ? 0 : undefined,
          top: portrait ? 250 : 420,
          display: 'flex',
          justifyContent: 'center',
        }}
      >
        <RoleBadge role="chief" size={portrait ? 52 : 48} from={6} />
      </div>
    </AbsoluteFill>
  );
}

const briefCues = (): Cue[] => [
  { at: 0, sound: 'whoosh', volume: 0.3 },
  { at: 18, sound: 'ping', volume: 0.35 },
];

export const CREW: Record<
  'rfq' | 'rates' | 'compare' | 'quote' | 'won' | 'docs' | 'watch' | 'bills' | 'brief',
  SceneDef
> = {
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

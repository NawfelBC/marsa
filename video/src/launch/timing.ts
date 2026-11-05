// Scene order and lengths for the launch video. The voice sets the timing: a scene lasts at least its
// voice line plus a breath, rounded up to whole beats (120 BPM, 15 frames) so cuts land on the music.
// Until a line is generated (scripts/voice.mjs writes vo.json), its length is estimated from its words.
import { LINES, mergeShown, type VoLine } from './script.ts';
import vo from './vo.json' with { type: 'json' };

export const FPS = 30;
export const BEAT = 15;
/** The frame of "lost" where the record scratches and the picture freezes (the music stops with it). */
export const LOST_FREEZE = 20;
/** The frame of "turn" where the logo's dot lands (the music drops with it): two beats in. */
export const LOGO_DROP = 30;

export interface Word {
  text: string;
  startMs: number;
  endMs: number;
  timestampMs: number;
  confidence: number | null;
}

interface VoEntry {
  durationMs: number;
  words: Word[];
}

export type LaunchSceneId =
  | 'calm'
  | 'flood'
  | 'chase'
  | 'lost'
  | 'turn'
  | 'rail'
  | 'rfq'
  | 'rates'
  | 'compare'
  | 'quote'
  | 'won'
  | 'docs'
  | 'watch'
  | 'bills'
  | 'brief'
  | 'trust'
  | 'end';

interface SceneSpec {
  id: LaunchSceneId;
  /** The voice line (same id as in script.ts), if the scene has one. */
  line?: string;
  /** When the voice starts, in seconds from the scene's start. */
  voAt?: number;
  /** Seconds of picture after the line ends. */
  breath?: number;
  /** Shortest the scene may be, in seconds. */
  min?: number;
  /** Big on-screen words of its own (the RFQ slams, "Lost. Again.", lines typed in sync): no caption. */
  noCaptions?: boolean;
}

const SPECS: SceneSpec[] = [
  { id: 'calm', line: 'calm', voAt: 0.5, breath: 0.4, min: 3 },
  { id: 'flood', line: 'flood', voAt: 0.1, breath: 0.3, noCaptions: true },
  { id: 'chase', line: 'chase', voAt: 0.1, breath: 0.3 },
  // The customer's message lands, the record scratches and the frame freezes; the voice plays over it.
  { id: 'lost', line: 'lost', voAt: 0.8, breath: 0.9, noCaptions: true },
  // One beat of silence, the logo draws, then the voice; the tagline is its own big text.
  { id: 'turn', line: 'turn', voAt: 1.2, breath: 0.4, noCaptions: true },
  { id: 'rail', min: 1.5 },
  { id: 'rfq', line: 'rfq', voAt: 0.1, breath: 0.4 },
  { id: 'rates', line: 'rates', voAt: 0.1, breath: 0.2 },
  { id: 'compare', line: 'compare', voAt: 0, breath: 0.6 },
  { id: 'quote', line: 'quote', voAt: 0.1, breath: 0.4 },
  { id: 'won', line: 'won', voAt: 0.2, breath: 1.2 },
  { id: 'docs', line: 'docs', voAt: 0.1, breath: 0.4 },
  { id: 'watch', line: 'watch', voAt: 0.1, breath: 0.4 },
  { id: 'bills', line: 'bills', voAt: 0.3, breath: 0.4 },
  { id: 'brief', line: 'brief', voAt: 0.1, breath: 0.4 },
  { id: 'trust', line: 'trust', voAt: 0.1, breath: 0.6, noCaptions: true },
  { id: 'end', line: 'end', voAt: 0.3, breath: 1.4, noCaptions: true },
];

const index = vo as Record<string, VoEntry>;
/** Speaking rate for lines not generated yet (the chosen voice at speed 0.95 measured about 2.4). */
const WORDS_PER_S = 2.4;

function estimate(line: VoLine): VoEntry {
  const tokens = line.text.split(/\s+/);
  const per = 1000 / WORDS_PER_S;
  return {
    durationMs: Math.round(tokens.length * per),
    words: mergeShown(
      tokens.map((t, i) => ({
        text: i === 0 ? t : ` ${t}`,
        startMs: Math.round(i * per),
        endMs: Math.round((i + 0.85) * per),
        timestampMs: Math.round((i + 0.4) * per),
        confidence: null,
      })),
      line.show,
    ),
  };
}

export interface LaunchScene {
  id: LaunchSceneId;
  from: number;
  duration: number;
  /** Frame (scene-relative) the voice starts. */
  voFrom: number;
  /** Absent when the scene has no voice line. */
  vo?: VoEntry & { id: string; generated: boolean };
  noCaptions: boolean;
}

export const LAUNCH: LaunchScene[] = SPECS.reduce<LaunchScene[]>((acc, spec) => {
  const line = spec.line ? LINES.find((l) => l.id === spec.line && l.enabled !== false) : undefined;
  const entry = line ? (index[line.id] ?? estimate(line)) : undefined;
  const voFrom = Math.round((spec.voAt ?? 0) * FPS);
  const needed = voFrom + ((entry?.durationMs ?? 0) / 1000 + (spec.breath ?? 0.5)) * FPS;
  const frames = Math.max(needed, (spec.min ?? 0) * FPS);
  const prev = acc[acc.length - 1];
  acc.push({
    id: spec.id,
    from: prev ? prev.from + prev.duration : 0,
    duration: Math.ceil(frames / BEAT) * BEAT,
    voFrom,
    vo: line && entry ? { ...entry, id: line.id, generated: Boolean(index[line.id]) } : undefined,
    noCaptions: spec.noCaptions ?? false,
  });
  return acc;
}, []);

export const LAUNCH_FRAMES = LAUNCH.reduce((sum, s) => sum + s.duration, 0);

export function launchScene(id: LaunchSceneId): LaunchScene {
  return LAUNCH.find((s) => s.id === id)!;
}

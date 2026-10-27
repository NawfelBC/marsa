// Scene lengths are counted in beats so cuts land on the music's beat (README › Music).
// At 120 BPM and 30 fps a beat is exactly 15 frames; another tempo rescales every scene to whole frames.
export const FPS = 30;
export const BPM = 120;
/** Seconds into music.mp3 of the first downbeat, so beat 0 of the video lines up with it. */
export const MUSIC_OFFSET_S = 0;

export const framesPerBeat = (FPS * 60) / BPM;
const beats = (n: number) => Math.round(n * framesPerBeat);

export const SCENES = [
  { id: 'title', beats: 6 },
  { id: 'inbox', beats: 6 },
  { id: 'pricing', beats: 18 },
  { id: 'documents', beats: 16 },
  { id: 'invoice', beats: 12 },
  { id: 'montage', beats: 22 },
  { id: 'approve', beats: 8 },
  { id: 'brief', beats: 8 },
  { id: 'end', beats: 10 },
] as const;

export type SceneId = (typeof SCENES)[number]['id'];

export const TIMELINE = SCENES.reduce<Array<{ id: SceneId; from: number; duration: number }>>(
  (acc, scene) => {
    const prev = acc[acc.length - 1];
    acc.push({ id: scene.id, from: prev ? prev.from + prev.duration : 0, duration: beats(scene.beats) });
    return acc;
  },
  [],
);

export const TOTAL_FRAMES = TIMELINE.reduce((sum, s) => sum + s.duration, 0);
/** How long a scene fades in over the one before it. Scenes overlap by this much at each cut. */
export const CROSSFADE = 8;
export const beatFrames = beats;

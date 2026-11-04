// The launch video's voice-over, one line per scene. scripts/voice.mjs reads this file (Node strips the
// types) and writes public/vo/<id>.mp3 + <id>.json; the scenes take their length from those timings.
// Keep it importable by plain Node: no imports, no enums.

export interface VoLine {
  id: string;
  /** Storyboard scene number (README › Launch video). */
  scene: number;
  /** What the voice says. Changing it regenerates only this line. */
  text: string;
  /** Spoken words shown differently in the captions ("usemarsa dot com" → "usemarsa.com"). */
  show?: Array<{ say: string; as: string }>;
  /** Off while the feature it describes isn't in the app (Disruption Watch until M16 lands). */
  enabled?: boolean;
}

/** ElevenLabs settings for every line: part of the cache key, so a change regenerates everything. */
export const VOICE = {
  /** Picked from the scene 5 samples (README › Voice). */
  voiceId: '',
  modelId: 'eleven_multilingual_v2',
  outputFormat: 'mp3_44100_128',
  // A little slower than default: many viewers are not native English speakers.
  settings: { stability: 0.5, similarity_boost: 0.75, style: 0.2, use_speaker_boost: true, speed: 0.95 },
  seed: 27102026,
};

/** Premade voices tried for the scene 5 line: calm, confident, clear accents. */
export const VOICE_CANDIDATES = [
  { name: 'daniel', voiceId: 'onwK4e9ZLuTAKqWW03F9', note: 'British male, steady broadcaster' },
  { name: 'brian', voiceId: 'nPczCjzI2devNBz1zQrb', note: 'American male, deep and warm' },
  { name: 'alice', voiceId: 'Xb7hH8MSUJpSbSDYk0k2', note: 'British female, clear educator' },
];

export const LINES: VoLine[] = [
  { id: 'calm', scene: 1, text: 'Every freight quote starts the same way.' },
  { id: 'flood', scene: 2, text: 'A request lands. Then another. And another.' },
  { id: 'chase', scene: 3, text: 'To price just one, your pricing desk chases five suppliers… and waits.' },
  { id: 'lost', scene: 4, text: 'By the time the prices are in, the customer has moved on.' },
  { id: 'turn', scene: 5, text: 'Meet Marsa. An AI crew for freight forwarders.' },
  { id: 'rfq', scene: 7, text: 'The Pricing Officer reads every request the moment it lands.' },
  {
    id: 'rates',
    scene: 8,
    text: 'The Procurement Officer asks your own suppliers, and chases the ones who go quiet…',
  },
  {
    id: 'compare',
    scene: 9,
    text: '…then lines up every offer, all-in, in dirhams, with anything missing flagged.',
  },
  { id: 'quote', scene: 10, text: 'You pick one. Marsa drafts the quote. You approve.' },
  { id: 'won', scene: 11, text: 'Job won.' },
  {
    id: 'docs',
    scene: 12,
    text: 'The Documentation Officer checks every invoice, packing list and bill of lading, before customs does.',
  },
  {
    id: 'watch',
    scene: 13,
    text: 'When a carrier changes the rules, Marsa shows which jobs are hit.',
    enabled: false,
  },
  { id: 'bills', scene: 14, text: 'When the bills arrive, it catches overcharges, and costs you forgot to bill.' },
  { id: 'brief', scene: 15, text: 'And every morning, the owner gets the day in one message.' },
  {
    id: 'trust',
    scene: 16,
    text: 'Nothing goes out without your OK. And it works with the tools you already use.',
  },
  {
    id: 'end',
    scene: 17,
    text: 'Marsa. Faster quotes. Fewer mistakes. Book a demo at usemarsa dot com.',
    show: [{ say: 'usemarsa dot com.', as: 'usemarsa.com' }],
  },
];

/** Merges spoken words into how they should read in the captions (`show`), in place of the spoken ones. */
export function mergeShown<W extends { text: string; startMs: number; endMs: number }>(
  words: W[],
  show: VoLine['show'] = [],
): W[] {
  const out = [...words];
  for (const { say, as } of show) {
    const parts = say.split(/\s+/);
    for (let i = 0; i + parts.length <= out.length; i++) {
      if (parts.every((p, j) => out[i + j]!.text.trim() === p)) {
        const lead = out[i]!.text.startsWith(' ') ? ' ' : '';
        out.splice(i, parts.length, { ...out[i]!, text: lead + as, endMs: out[i + parts.length - 1]!.endMs });
      }
    }
  }
  return out;
}

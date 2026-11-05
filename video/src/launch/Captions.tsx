import { useCurrentFrame, useVideoConfig } from 'remotion';
import { launchLayout } from './layout';
import { T } from './theme';
import type { Word } from './timing';

// Burned-in captions from the voice's word timings: 2–5 words at a time, the word being spoken in the
// accent. Pages break after punctuation so a sentence never runs on into the next one's first words.

const MAX_WORDS = 4;

function pages(words: Word[]): Word[][] {
  const out: Word[][] = [];
  let page: Word[] = [];
  words.forEach((w, i) => {
    page.push(w);
    const next = words[i + 1];
    const stop = /[.,…?!:]$/.test(w.text.trim());
    // Never leave one word stranded on its own page.
    const lastFew = next && words.length - i - 1 === 1;
    if ((page.length >= MAX_WORDS && !lastFew) || (stop && page.length >= 2) || !next) {
      out.push(page);
      page = [];
    } else if (stop && page.length === 1 && out.length === 0 && next) {
      // A one-word opening sentence ("Marsa.") keeps its own page.
      out.push(page);
      page = [];
    }
  });
  return out;
}

/** `from`: the scene frame the voice starts. */
export function Captions({ words, from }: { words: Word[]; from: number }) {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const { caption } = launchLayout(width, height);
  const ms = ((frame - from) / fps) * 1000;
  const all = pages(words);
  const i = all.findIndex((p, k) => {
    const next = all[k + 1];
    return (
      ms >= p[0]!.startMs - 80 && (next ? ms < next[0]!.startMs - 80 : ms < p[p.length - 1]!.endMs + 500)
    );
  });
  const page = all[i];
  if (!page) return null;
  const pageIn = (ms - (page[0]!.startMs - 80)) / 120;
  return (
    <div
      style={{
        position: 'absolute',
        left: (width - caption.maxW) / 2,
        width: caption.maxW,
        top: caption.centerY,
        translate: `0 ${-50 + (1 - Math.min(1, pageIn)) * 8}%`,
        opacity: Math.min(1, pageIn),
        display: 'flex',
        justifyContent: 'center',
        flexWrap: 'wrap',
        columnGap: '0.28em',
        fontFamily: 'Geist',
        fontWeight: 800,
        fontSize: caption.fontSize,
        lineHeight: 1.12,
        letterSpacing: '-0.025em',
        textAlign: 'center',
        textShadow: '0 4px 24px rgba(0,0,0,.85), 0 1px 3px rgba(0,0,0,.9)',
      }}
    >
      {page.map((w) => {
        const spoken = ms >= w.startMs - 40;
        const current = spoken && ms < w.endMs + 60;
        return (
          <span key={w.startMs} style={{ color: current ? T.accentText : spoken ? T.text : T.text2 }}>
            {w.text.trim()}
          </span>
        );
      })}
    </div>
  );
}

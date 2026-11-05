# Credits

## Software

- [Remotion](https://www.remotion.dev) 4.0.539: free licence (individuals and companies with up to 3 employees; see `docs/DECISIONS.md` B98).
- Geist (SIL Open Font License 1.1), the variable file the app self-hosts (`apps/web/app/fonts/`).

## Music

`public/music.mp3`: "Marsa demo bed", composed for this video and rendered note by note by `scripts/music.mjs`. It is a 120 BPM minimal electronic bed (Am–F–C–G), with no third-party audio and no AI. It is ours to use anywhere.

To use a Pixabay track instead, replace the file and record it here:

| Track   | Artist   | Source                    | Licence                                                                 |
| ------- | -------- | ------------------------- | ----------------------------------------------------------------------- |
| (title) | (artist) | (pixabay.com/music/… URL) | [Pixabay Content License](https://pixabay.com/service/license-summary/) |

`public/music-launch.mp3` (launch video): composed for it by `scripts/music.mjs --launch`, same instruments, no third-party audio and no AI. It is ours to use anywhere. To use a track of your own, put it at `public/music-launch.mp3`, delete `public/music-launch.json` (so it is never regenerated), and record it here.

## Voice (launch video)

`public/vo/*.mp3`: ElevenLabs text to speech, premade voice "Brian", model `eleven_v4` (`scripts/voice.mjs`). The current files were made on the free plan, which does not allow commercial use. Regenerate them on a paid plan before publishing (README › Launch video › Voice).

## Sound effects

| File                                                          | Source                                           | Licence                    |
| ------------------------------------------------------------- | ------------------------------------------------ | -------------------------- |
| `public/sfx/click.wav`                                        | Synthesised with ffmpeg (`scripts/sfx.mjs`)      | Ours, no third-party audio |
| `public/sfx/whoosh.wav`                                       | Synthesised with ffmpeg (`scripts/sfx.mjs`)      | Ours, no third-party audio |
| `public/sfx/chime.wav`                                        | Synthesised with ffmpeg (`scripts/sfx.mjs`)      | Ours, no third-party audio |
| `public/sfx/{ping,typing,buzz,scratch,riser,impact,tick}.wav` | Synthesised sample by sample (`scripts/sfx.mjs`) | Ours, no third-party audio |

## Screens

Every screen is a screenshot of Marsa itself, running the seeded demo tenant (fictional company, people and documents).

# Marsa demo video

A 53-second silent-friendly demo of every crew member, made with [Remotion](https://www.remotion.dev) from real screenshots of the seeded demo tenant (Kanzara Cargo Services, 27 Oct 2026 09:46 Dubai). Outputs:

- `out/marsa-demo-16x9.mp4`: 1920×1080, for laptops and the website
- `out/marsa-demo-9x16.mp4`: 1080×1920, for WhatsApp and phones

Both are 30 fps, H.264 with AAC audio, and under 20 MB (the render fails if either is bigger).

## Re-render after the app's design changes (one command)

```
cd video && pnpm install && pnpm all
```

`pnpm all` captures the screens again, then renders both formats. It needs Docker's `postgres-test` (port 5433, `docker compose up -d`), `psql`, `ffmpeg` and Playwright's Chromium (`pnpm exec playwright install chromium`). It does not touch `apps/web/.next` or the dev database.

1. **`pnpm capture`** (`scripts/capture.mjs`):
   - Builds the committed HEAD in a separate git worktree (`$TMPDIR/marsa-video-app`, or `VIDEO_APP_DIR`).
   - Resets and seeds a `marsa_video` database.
   - Serves the build on port 3300 with the clock pinned and AI answered from recordings.
   - Shoots every screen at 1440×810 (DPR 2) and 390×844 (DPR 3) into `public/screens/`.
   - Records the boxes of the elements each scene zooms to in `public/screens/manifest.json`.

   `--skip-build` reuses the last build. If a screen's markup changed and a box can't be found, the script says which; fix the text or selector in `capture.mjs`. `--lenient` reports every missing box instead of stopping at the first.
2. **`pnpm render`** (`scripts/render.mjs`):
   - Renders both formats.
   - Normalises the audio to −14 LUFS when there is music.
   - Writes `out/`.

   `--only 16x9` or `--only 9x16` renders one format.
3. **`pnpm stills`** renders the frames that matter in both formats to `.capture/stills/`, with a contact sheet per format. Check them before sharing.

`pnpm studio` opens Remotion Studio for scrubbing and tweaking.

Colours and the Geist type come from the app itself: `src/Root.tsx` imports `packages/ui/styles/marsa.css` (dark tokens, set by `src/fonts.ts`) and the font file in `apps/web/app/fonts/`, so a token change shows up in the next render.

## How it is put together

| File | What |
|---|---|
| `src/timeline.ts` | Scene order and lengths in beats (120 BPM, 15 frames a beat) |
| `src/scenes.tsx` | The nine scenes: camera moves, rings, cursor, captions, sound cues |
| `src/camera.tsx` | A screenshot seen through an eased camera, never zoomed past its own pixels |
| `src/overlays.tsx` | Ring, spotlight, cursor, caption, role chip, fact chip |
| `src/Video.tsx` | Scenes with cross-fades, music and effects |

Storyboard: title (0–3 s) · work piling up (3–6) · Pricing Officer (6–15) · Documentation Officer (15–23) · Accounts Payable Officer (23–29) · nine more crew members, one beat pair each (29–40) · Approve (40–44) · Chief of Staff brief (44–48) · end card (48–53). The screens that stand in for ones the app does not have are listed in `docs/DECISIONS.md` (B98).

## Music

`public/music.mp3` is our own track, written by `scripts/music.mjs`: a calm 120 BPM bed whose sections follow the scenes. Drums come in on the first cut, there is a lift through the crew montage, and the drums drop out for the end card. `pnpm render` writes it if the file is missing; `pnpm music` writes it again.

To use another track (for example from Pixabay), put an instrumental MP3 of at least 55 s at `public/music.mp3` and record it in `CREDITS.md`. If its tempo is not 120 BPM, set `BPM` in `src/timeline.ts`. If its first downbeat is not at 0 s, set `MUSIC_OFFSET_S`. The music fades in over the title and out over the end card, and the final mix is normalised to −14 LUFS.

## Sound effects

`public/sfx/{click,whoosh,chime}.wav` are synthesised by `scripts/sfx.mjs`. Replace them with Pixabay effects of the same names, credit them in `CREDITS.md`, and render again.

# Marsa demo video

A 53-second silent-friendly demo of every crew member, made with [Remotion](https://www.remotion.dev) from real screenshots of the seeded demo tenant (Kanzara Cargo Services, 27 Oct 2026 09:46 Dubai). Outputs:

- `out/marsa-demo-16x9.mp4`: 1920×1080, for laptops and the website
- `out/marsa-demo-9x16.mp4`: 1080×1920, for WhatsApp and phones

Both are 30 fps, H.264 with AAC audio, and under 20 MB (the render fails if either is bigger).

## Re-render after the app's design changes (one command)

```
cd video && pnpm install --ignore-workspace && pnpm all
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

# Launch video (in progress)

A ~70-second launch-style video for owners and pricing managers of Dubai forwarders, made for WhatsApp and LinkedIn with the sound off: a pricing desk drowning in quote requests, Marsa arrives, and one job goes through every stage. Compositions `Launch16x9` and `Launch9x16` (folder "Launch" in Studio). The demo video above is unchanged.

| File | What |
|---|---|
| `src/launch/script.ts` | The voice-over, one line per scene, and the ElevenLabs voice settings |
| `scripts/voice.mjs` | `pnpm launch:voice`: one ElevenLabs request per line (`/with-timestamps`), saved as `public/vo/<id>.mp3` + `.json` (word timings) |
| `src/launch/timing.ts` | Scene lengths from the voice: line + breath, rounded up to whole beats; estimated until a line is generated |
| `src/launch/Character.tsx` | "Your pricing desk": the flat-vector character, poses blended with springs (`LaunchCharacterPoses`, `LaunchCharacterFlow`) |
| `src/launch/Rail.tsx` | The 9-step journey rail and HUD |
| `src/launch/Captions.tsx` | Karaoke captions from the word timings |
| `scripts/launch-stills.mjs` | `pnpm launch:stills`: one still per scene in both formats + contact sheets, in `.capture/launch/` |

## Voice

- The key lives in `video/.env` as `ELEVENLABS_API_KEY` (git-ignored). It needs text-to-speech and voices permissions.
- A line is regenerated only when its text, voice, model or settings change. The cache key is stored in its `.json`, so the free plan's credits go only on changed lines.
- `node scripts/voice.mjs --samples --models eleven_multilingual_v2,eleven_v4` writes the scene 5 line in each candidate voice to `.capture/voice-samples/`.
- **Before publishing:** regenerate the voice on a paid ElevenLabs plan. Free-plan audio may not be used commercially.

## Honesty notes

- **Scene 13 (Disruption Watch) is cut.** M16 isn't built. Its line is `enabled: false` in `script.ts`. When M16 lands, set it to `true`, add the scene back in `timing.ts`, and capture the advisory impact card.
- **Scene 14 says "waiting time never billed"**, not "storage never billed". The seed's unbilled cost is AED 600 of waiting time (Cost Controller); there is no seeded storage charge.
- **The DG Class 3 RFQ (Jebel Ali → Rotterdam, 2 × 20ft paint) is demo scenario 11**, injected from `/ops/demo`. Its rate requests, supplier replies and comparison are the same job. The documents and invoice scenes use other seeded shipments (KCS-10342, INV-20931).
- **Placeholders:** grey, dashed and labelled "SCREEN: …". They stand in for screens that aren't captured yet; they never imitate one.

Install with `pnpm install --ignore-workspace` (pnpm 10 no longer reads `ignore-workspace` from `.npmrc`). Without the flag, pnpm adds `video` to the root workspace lockfile.

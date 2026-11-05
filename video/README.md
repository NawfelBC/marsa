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

# Launch video

An 84-second launch-style video for owners and pricing managers of Dubai forwarders, made for WhatsApp and LinkedIn with the sound off. A pricing desk drowns in quote requests, Marsa arrives, and one job goes through every stage. The compositions are `Launch16x9` and `Launch9x16` (folder "Launch" in Studio). The demo video above is unchanged and keeps its own screens.

```
pnpm launch:voice     # regenerate changed voice lines (ElevenLabs), then the timeline follows
pnpm launch:music     # rewrite public/music-launch.mp3 for the current timeline
pnpm launch:stills    # one still per scene, both formats, contact sheets in .capture/launch/
pnpm launch:render    # out/marsa-launch-16x9.mp4 and -9x16.mp4 (−14 LUFS, each under 20 MB)
TZ=UTC VIDEO_APP_NOW= VIDEO_SMTP_PORT=1026 node scripts/capture.mjs --launch-only   # the launch-* screens
TZ=UTC VIDEO_APP_NOW= VIDEO_SMTP_PORT=1026 node scripts/capture.mjs --advisory-only  # only scene 13's advisory
```

| File | What |
|---|---|
| `src/launch/script.ts` | The voice-over, one line per scene, and the ElevenLabs voice and settings |
| `src/launch/timing.ts` | Scene lengths from the voice: the line plus a breath, rounded up to whole beats |
| `src/launch/scenes/` | `chaos.tsx` (scenes 1–4), `brand.tsx` (5, 6, 16, 17), `crew.tsx` (7–15) |
| `src/launch/Character.tsx` | "Your pricing desk": a flat-vector character whose poses are blended with springs (`LaunchCharacterPoses`, `LaunchCharacterFlow`) |
| `src/launch/Rail.tsx` | The 9-step journey rail and HUD |
| `src/launch/Captions.tsx` | Karaoke captions from the word timings (hidden where a scene has its own big text) |
| `src/launch/motion.tsx` | Scene shell (whip, zoom-through), 3D screens over `camera.tsx`, flying cards with motion blur |
| `scripts/voice.mjs` | ElevenLabs `/with-timestamps`, one file per line, cached by text + voice + settings |
| `scripts/sfx.mjs`, `scripts/music.mjs --launch` | The effects and the music, synthesised (CREDITS.md) |

## Voice

- **Voice and model:** Brian (premade) on `eleven_v4`, speed 0.95. The key is `ELEVENLABS_API_KEY` in `video/.env`, which is git-ignored.
- **Cache:** a line is regenerated only when its text, voice, model or settings change.
- **Loudness:** every line is normalised to about −16 LUFS when it is saved (ElevenLabs delivers around −21), so the voice sits above the music. The launch render limits the effects' peaks before the final −14 LUFS pass, so that pass applies one linear gain.
- **After regenerating:** run `pnpm launch:music` (the render also does it when the timeline changed), then check the stills.
- **Before publishing:** regenerate the voice on a paid ElevenLabs plan, because free-plan audio may not be used commercially. To do it, delete `public/vo/*.json` and run `pnpm launch:voice`.

## What is real and what is a placeholder

**Real (captured from the app, `public/screens/launch-*`, seeded demo tenant):**

- Q-1194, the fallback for scenes 7 and 10: the evidence links each number to the customer's words, and it goes from "Approve & send" to "Sent".
- The document check on KCS-10342: the B/L says 18,400 kg, the packing list 18,040 kg.
- The supplier invoice INV-20931: AED 600 of waiting time not in the quote.
- The Cost Controller's "Bill AED 600 of waiting time".
- The owner's WhatsApp brief.

**Real, from demo scenario 11** (Q-1195: DG Class 3 paint for Arabian Building Supplies, Jebel Ali → Rotterdam):

- **Shots:** `launch-rfq`, `launch-batch`, `launch-compare`, `launch-draft`, `launch-draft-margin`, `launch-draft-sent`, and `launch-followup` (the evidence for "Follow-up drafted", not shown).
- **How the capture runs it:** from `/ops/demo` with supplier replies on Fast. Maas Cargo's WhatsApp reply is pasted by Sara, and "+2 days" brings Dhow Point's follow-up.
- **Running it the way `demo:check` does:** demo clock unpinned (`VIDEO_APP_NOW=`), `TZ=UTC`, replay mode. Otherwise the recorded AI answers don't match, because the deadlines and the generated attachments carry the time.
- **Fallback:** if the scenario can't run, the capture says why and the scenes fall back. Scene 7 shows Q-1194, scenes 8 and 9 show labelled placeholders, and scene 10 shows Q-1194. This is `captured()` in `scenes/kit.tsx`.
- **Replies vary:** 6 or 7 of the 8 suppliers answer in a capture. The Saltmarsh PDF's recording doesn't match yet; Dhow Point is silent by script.
- **Figures in chips are quoted from the capture's own box text:** the recommended supplier and its AED all-in (`launch-compare` › `recommended`).

**Real, from demo scenario 13** (`launch-advisory`, scene 13, Disruption Watch):

- Meridian's "Customer Advisory: War Risk Surcharge, Arabian Gulf" as the Shipment Controller read it.
- The card's own count ("2 open quotes, 2 shipments affected") with the AED impact on each.
- The notices and revised quotes drafted to Approvals.
- The chip quotes the card's heading from the capture (`launch-advisory` › `headline`).
- The capture runs the scenario from `/ops/demo` and waits for the drafts. It records its app commit as `advisoryCommit` in the manifest.

**Diagrams (allowed, and not imitations of a screen):**

- the whole chaos section, a dramatisation
- the suppliers being asked and answering, with each channel as scripted in the demo (email, PDF, Excel, WhatsApp, and Dhow Point silent)
- the "OK, go ahead." bubble
- the big Approve press, made with the kit's own button

**Placeholders:**

- None in the current render.
- **Fallbacks:** scenes 8 and 9 fall back to labelled placeholders if scenario 11 isn't captured, and scene 13 does the same if scenario 13 isn't.

## Re-capture when

- **Scenario 11 or 13 changes in the app:** run `--launch-only` for all the launch screens, or `--advisory-only` for scene 13 alone. The advisory framing is measured (`A` in `crew.tsx`), so check those stills.
- **The app's design changes:** run `--launch-only` again. The boxes the scenes zoom to come from the manifest; the Q-1194 boxes are measured (`Q` in `crew.tsx`), so check those stills.

## Seen while capturing (app, not video)

- **At 1440 px, Q-1195's price breakdown overflows its panel.** The long line "Destination delivery: Delivery RTM terminal to your buyer, 2x20 DG paint" pushes the AED column past the edge. `launch-draft-margin` is therefore captured at 1680 px.
- **With the demo clock unpinned, the quote's History shows the real date** ("5 Nov 01:30"), not the demo's. The scenes frame above it.

## Honesty notes

- **Scene 14** says "waiting time not in the quote" and "not billed yet", as the screens do. The seed has no storage charge.
- **Booking, customs and delivery** stay grey on the rail and are labelled "your team".
- **Tools:** Marsa works alongside email, Zoho Books and a TMS. The TMS link is export or deep link, and no direct carrier integration is claimed.
- **No invented data:** no stats, logos, testimonials or real people. All names are the demo tenant's fictional ones.
- **Time compressed:** scene 8 shows the suppliers' answers within seconds; in the demo they take 35 s to 3 min.
- **Framing around one real line:** in scene 10, the DG draft's approval screen also says "No number in this draft has stored evidence". Its figures are computed by Marsa's pricing code, not extracted. The approve and sent shots are framed above that line, because it would need explaining.
- **Scene 11 is a diagram:** "OK, go ahead.", then "Won", then booking by your team. No shipment screen is shown, because none was captured for this job.

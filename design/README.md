# Marsa design reference

This folder holds the approved design of Marsa: every app screen on desktop and phone, the operator console,
the Outlook panel, the owner's WhatsApp brief, the empty/loading/error states, the foundations sheet and
the marketing landing page. The files are **reference designs**, not production code. The real UI is built
as React components in `packages/ui` on `packages/ui/styles/marsa.css`, and must look the same.

`IMPLEMENTATION.md` is the contract: how to read the files, the tokens, the components, light and dark,
the content rules and the screen → route map. Read it before changing any screen.

Names, numbers and companies in the designs (Kanzara Cargo Services, Faisal Rahman, quote Q-1194, shipment
KCS-10318…) are the demo seed (`docs/09-demo.md`). In the app they always come from the seed or live data,
never from UI code; where a design shows another value, the seed wins.

## Folder layout

```
design/
  IMPLEMENTATION.md   the contract (§3 maps every file to its route)
  screens/*.dc.html   one file per screen: the visual source of truth (desktop 1440 px, phone 390 px,
                      Outlook panel 380 px)
  reference/          <Screen>.light.png and <Screen>.dark.png, rendered from screens/ (pnpm design:render)
  canvas.json         the design canvas layout (titles only)
  shots/              local screenshots and diffs from pnpm design:shots (git-ignored)
```

## Working with the files

1. `pnpm design:render [--only Main,PhoneHome]` renders the designs into `reference/` with the self-hosted
   Geist fonts, in both themes. Re-run it if a design file changes.
2. `pnpm design:serve [--seed]` runs the app on the seeded E2E database with the business clock at the
   canonical anchor (Tue 27 Oct 2026, 09:46 Dubai), so the screens show the designs' data.
3. `pnpm design:shots --route /app --desktop Main --phone PhoneHome` captures the route at 1440 and 390 in
   both themes and reports the share of differing pixels against the references (diff images in `shots/`).
4. Each route renders the desktop layout at 768 px and wider and the phone layout (`Phone*` files) below,
   on the same URL. `/app/more` is the only phone-only route.
5. The `<helmet>` CSS in each file is the spec; inline `style=""` values are exact layout values. Shared
   rules live in `marsa.css`; page-specific layout goes in the page's components, never as new colours.

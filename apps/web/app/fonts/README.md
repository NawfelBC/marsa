# Fonts

Self-hosted variable fonts (decision B5; redesign v2), both under the SIL Open Font License (`OFL-Geist.txt`):

- `geist-wght.woff2`: Geist, weights 100–900 (the app uses 400, 500, 550, 600 and 700).
- `geist-mono-wght.woff2`: Geist Mono, weights 100–900, for identifiers only (container and B/L numbers,
  trace codes, prompt keys, job names, keyboard hints).

Both are the upstream variable files from the `geist` npm package (`dist/fonts/geist-sans/Geist-Variable.woff2`,
`dist/fonts/geist-mono/GeistMono-Variable.woff2`, version 1.8.2), unsubsetted: they cover Latin, the arrows
used in routes ("→") and the math signs. "⌘" and "✓" are not in the font and fall back to the system face.

Arabic text in emails and drafts falls back to the system Arabic font.

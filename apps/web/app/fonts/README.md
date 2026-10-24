# Fonts

Self-hosted variable fonts (decision B5), both under the SIL Open Font License (texts in this folder):

- `manrope-wght.woff2`: Manrope, weights 200–800.
- `jetbrains-mono-wght.woff2`: JetBrains Mono, weights 100–800.

They are subsets of the upstream variable fonts from github.com/google/fonts (`ofl/manrope/Manrope[wght].ttf`, `ofl/jetbrainsmono/JetBrainsMono[wght].ttf`). The subset keeps Basic Latin, Latin-1, general punctuation, the euro and trademark signs, arrows (the "→" in routes), and the math signs used in the UI (×, −, ÷, ≤, ≥). The packaged Fontsource subsets were not used because they leave out "→", which then fell back to Arial.

Regenerate with fontTools (`pip install fonttools brotli`):

```sh
U="U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+2074,U+20AC,U+2122,U+2190-2199,U+21D2,U+2212,U+2215,U+2248,U+2260,U+2264-2265,U+2713,U+2715"
pyftsubset 'Manrope[wght].ttf' --unicodes="$U" --flavor=woff2 --layout-features='*' --output-file=manrope-wght.woff2
pyftsubset 'JetBrainsMono[wght].ttf' --unicodes="$U" --flavor=woff2 --layout-features='*' --output-file=jetbrains-mono-wght.woff2
```

Arabic text in emails and drafts falls back to the system Arabic font; an Arabic face can be added here if the demo needs one.

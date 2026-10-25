# Golden sets

One folder per prompt key (`06-ai-layer.md` §14, sizes and thresholds in `10-testing.md` §4). Each case is
a folder with:

- `input.json`: the prompt's input object, exactly as `callAi()` receives it;
- `files/` (optional): input files, referenced from `expected.json`;
- `expected.json`: `{ "fields": { "<field>": { "value", "scorer", "critical"? , "tolerance"? } }, "tags": [] }`.
  Scorers: `exact`, `normalizedId`, `numeric`, `fuzzyText`, `setMatch`. For `setMatch` on a list of objects,
  the actual values compared are the objects' `value` properties.

`pnpm eval --suite <promptKey>` runs a suite; `--provider fake` replays the recordings (CI) and
`--record` refreshes them from Gemini. Cases added from the operator console live in `eval_cases`.

Sets (10-testing §4.1 sizes): `message.classify` 122 cases (24 Arabic or mixed), `message.link_shipment` 41.
Cases 001–013 of `message.classify` are hand-made; the rest are generated from `packages/fixtures/src/golden`
by `pnpm fixtures:generate` (edit the data there, never the generated folders). After changing cases or
prompts, run `pnpm fixtures:record` (or `pnpm eval --suite <key> --record`) to refresh the recordings.

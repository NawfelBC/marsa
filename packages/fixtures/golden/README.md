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

The `message.classify` set has 13 cases for M3 (the runner and scorers). It grows to the 120 cases
(at least 15% Arabic or mixed) that 10-testing §4.1 requires before the prompt is used in the demo (M5).

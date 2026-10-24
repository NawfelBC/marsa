# @marsa/core

Pure domain logic with no IO: freight maths, pricing engine, checks, VAT, rules schema, country packs, the crew catalogue, state machines, formatting, trace ids and the env schema.

Rules:

- No imports from other `@marsa/*` packages and no IO libraries (enforced by ESLint).
- Every function is deterministic and covered by table-driven tests (`*.test.ts` next to the code); coverage ≥ 95%.
- Money is integer minor units plus a currency code; format with `format/money.ts`, never inline.
- Use the `Clock` abstraction instead of `new Date()` in logic that depends on "now".

Entry points: `@marsa/core` (everything), plus `@marsa/core/env`, `/format`, `/trace`, `/crew`, `/copy`.

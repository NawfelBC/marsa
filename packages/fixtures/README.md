# @marsa/fixtures

Synthetic data for the demo, tests and evaluations (09-demo §2):

- `src/demo/identity.ts`: the fictional demo company, its users, organizations and the fixed-point shipments. The one file to edit if a demo name collides with a real company.
- `recordings/`: recorded AI responses for offline mode and CI (`pnpm fixtures:record`).
- `golden/`: evaluation sets (10-testing §4). Generated cases come from `src/golden` via `pnpm fixtures:generate`; document generators arrive in M6.

Data only: depends on `@marsa/core` for enum types.

import { CANONICAL_ANCHOR, type Anchor } from '@marsa/core/anchor';
import { addDays } from '@marsa/core/time';

// The demo scenario check (`pnpm demo:check`, 09 §3.3, D21): its own database and ports, so the
// scenarios can change the demo freely while the main E2E suite reads the canonical state.

export const SCENARIOS_DATABASE_URL =
  process.env.SCENARIOS_DATABASE_URL ?? 'postgres://marsa:marsa@localhost:5433/marsa_scenarios';
/** Days the seed's anchor moves from the canonical one: the ±30-day replay check (D21). */
export const SHIFT_DAYS = Number(process.env.SCENARIO_SHIFT_DAYS ?? 0);
/** Live AI recorded into packages/fixtures/recordings (needs GEMINI_API_KEY): `--record`. */
export const RECORD = process.env.SCENARIO_RECORD === '1';

/** Another time of day for the anchor (a demo reset at 15:30 rather than 09:46): `SCENARIO_ANCHOR_TIME`. */
export const ANCHOR_TIME = process.env.SCENARIO_ANCHOR_TIME ?? CANONICAL_ANCHOR.time;

export function scenarioAnchor(): Anchor {
  return { ...CANONICAL_ANCHOR, date: addDays(CANONICAL_ANCHOR.date, SHIFT_DAYS), time: ANCHOR_TIME };
}

/** Canonical values (seed:verify) hold at the canonical anchor only. */
export const CANONICAL = SHIFT_DAYS === 0 && ANCHOR_TIME === CANONICAL_ANCHOR.time;

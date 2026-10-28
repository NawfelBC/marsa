// User-facing sentences that must be identical everywhere they appear (D29). Never retype them.

export const DATA_LOCATION_STATEMENT =
  "Your data is stored in the UAE. We use paid AI services that don't train on your data.";

export const NOTHING_LEAVES_STATEMENT = "Nothing leaves Marsa without a person's approval.";

/** A document whose reading waits for the AI provider; a retry from /ops/jobs reads it again. */
export const WAITING_FOR_AI_DOCUMENT = 'Waiting for AI: the provider was unavailable, retry from /ops/jobs';

/** A demo tenant past DEMO_DAILY_AI_CALL_LIMIT: shown instead of a Gemini call. */
export const DEMO_AI_LIMIT_REACHED = 'Demo limit reached for today: the AI crew has paused.';

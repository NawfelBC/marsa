// User-facing sentences that must be identical everywhere they appear (D29). Never retype them.

export const DATA_LOCATION_STATEMENT =
  "Your data is stored in the UAE. The AI providers we use don't keep it for training.";

export const NOTHING_LEAVES_STATEMENT = "Nothing leaves Marsa without a person's approval.";

/** A document whose reading waits for the AI provider; a retry from /ops/jobs reads it again. */
export const WAITING_FOR_AI_DOCUMENT = 'Waiting for AI: the provider was unavailable, retry from /ops/jobs';

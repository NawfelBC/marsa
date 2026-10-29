// @marsa/ai (06-ai-layer): callAi() is the only entry point crew code uses. Providers, the registry and
// the cost table are exported for the runtime set-up in the apps and for the operator console.
export {
  callAi,
  demoCallsToday,
  type AiOutcome,
  type AiRuntime,
  type CallArgs,
  type CallContext,
} from './call';
export { budgetState, mayRun, SpendCache, type BudgetState } from './budget';
export { costUsd, pricingFrom, DEFAULT_PRICING, type PricingTable } from './cost';
export {
  PROMPTS,
  isPromptKey,
  type PromptInput,
  type PromptKey,
  type PromptOutput,
} from './prompts/definitions';
export { PromptRegistry, promptRegistry, type PromptVersion } from './prompts/registry';
export { COMMON_SYSTEM_RULES, renderPrompt } from './prompts/render';
export { parseTenantAiConfig, ProviderSet, type AiEnv, type TenantAiConfig } from './provider/factory';
export {
  FixtureMissingError,
  MemoryFixtureStore,
  DirectoryFixtureStore,
  type FixtureStore,
  type Recording,
} from './provider/fake';
export {
  LlmError,
  type LlmErrorKind,
  type LlmFile,
  type LlmProvider,
  type LlmResult,
  type StructuredRequest,
  type Tier,
} from './provider/types';
export { createAiRuntime, paidTierRequired } from './runtime';
export { SMOKE_CASES, type SmokeCase } from './smoke';
export { replayAiCall, type ReplayOptions, type ReplayResult, type ReplaySource } from './replay';
export { draftExpectation, Expected, goldenRoot, goldenSuites } from './eval/golden';
export { EVAL_THRESHOLDS } from './eval/runner';
export { runSuite, type SuiteRun } from './eval/suite';
export { findRecordingsDir } from './provider/recordings-dir';
export { documentConfidence, verifyEvidence, type EvidenceFlag } from './document-checks';
export { CRITICAL_FIELDS, DOC_TYPES, type DocType } from './schemas/documents';
export { checkInvoiceExtraction, invoiceConfidence } from './invoice-checks';
export { embedTexts, EMBED_DIMENSIONS, type EmbedOutcome } from './embed';

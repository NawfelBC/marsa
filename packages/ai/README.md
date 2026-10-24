# @marsa/ai

The provider-agnostic AI layer (06-ai-layer.md): `LlmProvider` interface, `GeminiProvider`, `FakeLlmProvider` with fixture record/replay, the prompt registry, and `callAi()`, the only entry point crew code uses. Every call is recorded in `ai_calls`.

Built in milestone M3. Depends on `core`, `observability`, `db`.

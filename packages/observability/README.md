# @marsa/observability

Server-only logging and run context (07-observability §1–2).

- `createLogger({ service, env, level, pretty })`: pino JSON lines; every call requires an `event` field; secrets, personal data and message bodies are redacted; the ambient context (`traceId`, `tenantId`, `userId`, `job`, `crewRole`) is added to every line.
- `runWithContext(ctx, fn)` / `getContext()` / `currentTraceId()`: AsyncLocalStorage context for one request, job or scheduled run. Nested contexts inherit the outer `traceId`.
- `hashIdentifier(email)`: `h:` + 10 hex chars, for correlating addresses in logs without exposing them.

Depends only on `@marsa/core`.

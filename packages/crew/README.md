# @marsa/crew

The 13 crew members as idempotent job handlers, combining `core` logic, `callAi()`, `db` repositories and adapters (02-features §3). Each pipeline has integration tests with a scripted AI provider. Nothing here sends outside the tenant: drafts become approvals through `shared/propose.ts`.

- `operations-coordinator/` (M5): `processMessage` sorts one stored message (02 §3.1 steps 2–8): ignore rules, the sender, thread and reference links decided in code (`@marsa/core/linking`), `message.classify`, the `message.link_shipment` fallback, `link_message` approvals for uncertain links, and the follow-up work for other crew members. `settings.ts` reads its `tenant_crew.settings` (extra reference patterns, free-mail domains, ignored senders).

The worker runs these pipelines (`apps/worker/src/jobs`).

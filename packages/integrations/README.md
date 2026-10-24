# @marsa/integrations

Adapters for every outside service, each behind an interface with a real and a fake/demo implementation (04-architecture §8): email (graph, gmail, demo), system mailer (smtp, fake), WhatsApp (cloud, simulator), accounting (zoho, export), TMS (export, mock), storage (local, azure).

Apps never import a concrete adapter; they use the factory that reads tenant connection config. External send/post methods are called only by the approval executor (D4).

Built from milestone M1 (mailer) onward.

Export convention (enforced by ESLint and `scripts/architecture.test.mjs`): the package root (`@marsa/integrations`) exports interfaces, the adapter factory and `internalNotify`; concrete adapters are exported only under `@marsa/integrations/adapters/*`, which apps may not import.

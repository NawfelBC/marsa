# @marsa/worker

The background process: pg-boss job handlers and cron schedules (04-architecture §4–5). Same Docker image as the web app, different command (`node apps/worker/dist/index.js`).

- `pnpm dev` (from the root) runs it with hot reload next to the web app.
- Every handler is wrapped by `wrapHandler`, which restores `{ traceId, tenantId, job }` into the run context so logs, audit rows and AI calls share the job's trace.
- Health: writes `worker_heartbeats` every 30 s, runs the `worker.heartbeat` cron job every minute through the queue, and serves `GET /health` on `WORKER_HEALTH_PORT` (default 3001).
- `pnpm --filter @marsa/worker build` bundles the workspace packages into `dist/index.js` with esbuild; npm dependencies stay external.

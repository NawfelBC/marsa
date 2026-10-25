# @marsa/jobs

The queue registry (`JOBS`: retry limits, expiry, system crons, which jobs may never be re-run) and a
pg-boss client (`createQueue`) for the web app and the worker. `send()` adds the current traceId, tenant
and parent job from the run context (07-observability §1.2); the tenant never comes from the caller's
payload. Only the worker runs jobs and maintains the queue schema.

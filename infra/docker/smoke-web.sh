#!/usr/bin/env sh
# Smoke check of the web image as the demo runs it (docs/DEPLOY.md): host-based routing, /api/health,
# the worker started inside the container (RUN_WORKER_IN_WEB) and a clean stop on SIGTERM.
#   infra/docker/smoke-web.sh [image]        (default marsa-web:local)
# No database is needed: the routes checked here do not touch it, and the worker retries its connection.
set -eu

image=${1:-marsa-web:local}
name=marsa-web-smoke-$$
port=${SMOKE_PORT:-3999}

cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
trap cleanup EXIT

docker run -d --name "$name" -p "$port:3000" \
  -e APP_ENV=demo -e APP_URL=https://app.usemarsa.com -e AUTH_URL=https://app.usemarsa.com \
  -e MARKETING_URL=https://usemarsa.com \
  -e DATABASE_URL=postgres://smoke:smoke@127.0.0.1:1/smoke \
  -e AUTH_SECRET=smoke-only-auth-secret-not-used-anywhere-0000 \
  -e ENCRYPTION_KEY=Y2ktb25seS1lbmNyeXB0aW9uLWtleS0zMi1ieXRlcyE= \
  -e AI_PROVIDER=fake -e MAILER_DRIVER=fake -e 'MAIL_FROM=Marsa <no-reply@usemarsa.com>' \
  -e RUN_WORKER_IN_WEB=true -e NEXT_MANUAL_SIG_HANDLE=true \
  "$image" >/dev/null

start=$(date +%s)
until curl -fsS "http://127.0.0.1:$port/api/health" >/dev/null 2>&1; do
  if [ $(($(date +%s) - start)) -gt 60 ]; then
    docker logs "$name" | tail -40
    echo "FAIL: /api/health did not answer within 60 s"
    exit 1
  fi
  sleep 0.2
done
echo "ok   /api/health answered $(($(date +%s) - start)) s after start"

fail=0
# expect <host> <path> <status> [location]
expect() {
  out=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' -H "Host: $1" "http://127.0.0.1:$port$2")
  code=${out%% *}
  location=${out#* }
  if [ "$code" != "$3" ] || { [ -n "${4:-}" ] && [ "$location" != "$4" ]; }; then
    echo "FAIL $1$2: got $code $location, want $3 ${4:-}"
    fail=1
  else
    echo "ok   $1$2 -> $code ${4:-}"
  fi
}

expect usemarsa.com / 200
expect usemarsa.com /login 308 https://app.usemarsa.com/login
expect usemarsa.com /app 308 https://app.usemarsa.com/app
expect www.usemarsa.com /pricing 308 https://usemarsa.com/pricing
expect app.usemarsa.com / 307 https://app.usemarsa.com/app
expect app.usemarsa.com /login 200
expect unknown.example.org / 200
expect 10.0.0.1 /api/health 200

if docker logs "$name" 2>&1 | grep -q 'web.worker_started'; then
  echo "ok   the worker started inside the web container"
else
  echo "FAIL the worker did not start inside the web container"
  fail=1
fi

docker stop -t 30 "$name" >/dev/null
status=$(docker inspect -f '{{.State.ExitCode}}' "$name")
if [ "$status" = "0" ] && docker logs "$name" 2>&1 | grep -q 'web.stopping'; then
  echo "ok   SIGTERM stopped the worker and the server cleanly"
else
  docker logs "$name" 2>&1 | tail -20
  echo "FAIL stop: exit code $status"
  fail=1
fi
exit $fail

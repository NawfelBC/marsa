#!/usr/bin/env sh
# Waits until the web app serves the commit just deployed, then until it is ready (docs/DEPLOY.md).
#   infra/scripts/wait-for-version.sh <web url> <commit>
# The old revision keeps answering /api/health/ready while the new one starts (about 6 minutes on the
# demo), so readiness alone said "deployed" while the old code still served (B98). Three answers in a row
# from the new commit mean the old replicas no longer take traffic.
set -eu
url=$1
commit=$2
seen=0
i=0
while [ $i -lt 60 ]; do
  serving=$(curl -fsS "$url/api/health" 2>/dev/null | sed -n 's/.*"commit":"\([^"]*\)".*/\1/p' || true)
  if [ "$serving" = "$commit" ]; then
    seen=$((seen + 1))
    if [ $seen -ge 3 ] && curl -fsS "$url/api/health/ready"; then
      echo
      exit 0
    fi
  else
    seen=0
  fi
  i=$((i + 1))
  sleep 10
done
echo "Still not serving $commit after 10 minutes (last answer: ${serving:-none}): $url"
exit 1

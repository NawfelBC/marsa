#!/usr/bin/env sh
# Starts a Container Apps job and waits for it (docs/DEPLOY.md): the migrations, or the demo seed.
#   infra/scripts/run-job.sh <job> <resource group> [image]
# With an image, the job is pointed at it first (the deploy runs the new migrations before the apps move).
set -eu
job=$1
rg=$2
image=${3:-}

if [ -n "$image" ]; then
  az containerapp job update --name "$job" --resource-group "$rg" --image "$image" >/dev/null
fi
run=$(az containerapp job start --name "$job" --resource-group "$rg" --query name -o tsv)
echo "$job: started $run"
i=0
while [ $i -lt 90 ]; do
  status=$(az containerapp job execution show --name "$job" --resource-group "$rg" --job-execution-name "$run" --query properties.status -o tsv)
  echo "$job: $status"
  [ "$status" = "Succeeded" ] && exit 0
  [ "$status" = "Failed" ] && exit 1
  i=$((i + 1))
  sleep 10
done
echo "$job: still running after 15 minutes"
exit 1

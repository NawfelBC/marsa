#!/usr/bin/env sh
# The Deploy workflow, run from a laptop (docs/DEPLOY.md, "Deploying from a laptop"): for when GitHub
# Actions can't run. Builds the three images from a clean checkout of a commit (never the working tree,
# so uncommitted edits stay out), pushes them, migrates, applies Terraform with the new tag and waits
# for readiness.
#   infra/scripts/deploy-local.sh [environment] [commit]     defaults: demo, HEAD
# Needs: Docker, az (signed in), terraform, gh (with write:packages for ghcr.io), and the environment's
# infra/terraform/backend.<env>.hcl and <env>.tfvars.
set -eu
envname=${1:-demo}
root=$(git rev-parse --show-toplevel)
tag=$(git -C "$root" rev-parse "${2:-HEAD}")
tf="$root/infra/terraform"
src=$(mktemp -d)
trap 'git -C "$root" worktree remove --force "$src" >/dev/null 2>&1 || true' EXIT

echo "Deploying $tag to $envname"
git -C "$root" worktree add --detach --force "$src" "$tag" >/dev/null

terraform -chdir="$tf" init -input=false -reconfigure -backend-config="backend.$envname.hcl" >/dev/null
value() {
  echo "$1" | terraform -chdir="$tf" console -var-file="$envname.tfvars" -var image_tag=unused |
    grep -vE '^(Acquiring|Releasing) state lock|^$' | tail -n 1 | tr -d '"'
}
server=$(value local.image_prefix)
if [ "$(value var.use_acr)" = "true" ]; then
  az acr login --name "$server"
else
  gh auth token | docker login ghcr.io --username "$(gh api user --jq .login)" --password-stdin >/dev/null
fi

for target in web worker tools; do
  echo "Building $target"
  docker build --platform linux/amd64 --file "$src/infra/docker/Dockerfile" --target "$target" \
    --build-arg MARSA_VERSION="$tag" --build-arg MARSA_COMMIT="$tag" \
    --tag "$server/marsa-$target:$tag" --quiet "$src" >/dev/null
  # A home connection drops now and then; a push resumes from the layers already sent.
  n=1
  until docker push --quiet "$server/marsa-$target:$tag" >/dev/null; do
    [ $n -ge 4 ] && exit 1
    echo "Push of $target failed, retrying ($n)"
    n=$((n + 1))
    sleep 10
  done
done

rg=$(terraform -chdir="$tf" output -raw resource_group)
# The new schema first, with the new tools image, while the old revisions still serve.
"$root/infra/scripts/run-job.sh" "$(terraform -chdir="$tf" output -raw migrate_job)" "$rg" \
  "$server/marsa-tools:$tag"

# Fewer parallel calls and a few tries: Azure's API resets connections from a home line now and then.
# A failed apply that still saved its state is safe to repeat; one that could not save it is not.
n=1
until terraform -chdir="$tf" apply -auto-approve -parallelism=2 -input=false \
  -var-file="$envname.tfvars" -var "image_tag=$tag"; do
  if [ -f "$tf/errored.tfstate" ]; then
    echo "Terraform could not save its state: run 'terraform state push errored.tfstate' in infra/terraform"
    exit 1
  fi
  [ $n -ge 3 ] && exit 1
  echo "Apply failed, retrying ($n)"
  n=$((n + 1))
  sleep 15
done

"$root/infra/scripts/wait-for-version.sh" "$(terraform -chdir="$tf" output -raw web_url)" "$tag"
echo "Deployed $tag"

# Each deploy leaves ~6 GB of images and cache behind. Older tags stay in the registry for rollbacks,
# so only this deploy's images are kept locally, plus enough build cache to keep the next build quick.
docker images --format '{{.Repository}}:{{.Tag}}' | grep -E "^$server/marsa-(web|worker|tools):" |
  grep -v ":$tag\$" | xargs docker rmi >/dev/null 2>&1 || true
docker image prune --force >/dev/null 2>&1 || true
docker builder prune --force --keep-storage 5GB >/dev/null 2>&1 || true

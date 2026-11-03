# syntax=docker/dockerfile:1
# Marsa's images (04-architecture §12): one build of the monorepo, three targets.
#   web     the Next.js app (ingress)            docker build --target web .
#   worker  the job runner (no ingress)          docker build --target worker .
#   tools   migrations, seed, seed:verify        docker build --target tools .
# The workspace layout is kept: the seed and the offline AI replay read packages/fixtures/recordings and
# packages/fixtures/committed, found from the working directory like in development.

ARG NODE_VERSION=24
FROM node:${NODE_VERSION}-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH COREPACK_HOME=/corepack NEXT_TELEMETRY_DISABLED=1 TURBO_TELEMETRY_DISABLED=1
# pnpm is fetched once here, so the images run with the network off (the offline demo).
COPY package.json /tmp/package.json
RUN corepack enable && cd /tmp && corepack install && chmod -R a+rX /corepack
WORKDIR /app

# The build runs on the builder's own platform. On an ARM laptop building amd64 images it is native, not
# emulated: under Docker's Rosetta emulation Node runs with --no-opt, which Next.js copies into its
# workers' NODE_OPTIONS, where Node refuses it. In CI both platforms are the same and nothing changes.
FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-bookworm-slim AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH COREPACK_HOME=/corepack NEXT_TELEMETRY_DISABLED=1 TURBO_TELEMETRY_DISABLED=1
COPY package.json /tmp/package.json
RUN corepack enable && cd /tmp && corepack install
WORKDIR /app
# Dependencies first, so the layer is reused while only sources change.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
RUN pnpm fetch --frozen-lockfile
COPY . .
RUN pnpm install --frozen-lockfile --offline
ARG MARSA_VERSION=0.0.0
ARG MARSA_COMMIT=unknown
ENV MARSA_VERSION=$MARSA_VERSION MARSA_COMMIT=$MARSA_COMMIT
# The build needs a valid environment to import the config; these values exist only in this stage.
# CPUs and heap fit a 6 GB Docker VM and a CI runner; pass BUILD_CPUS=1 BUILD_HEAP_MB=1536 for a 2 GB one.
# Next's build cache lives in a cache mount: it speeds up the next build and never ships in an image.
ARG BUILD_CPUS=2
ARG BUILD_HEAP_MB=3072
RUN --mount=type=cache,id=marsa-next-cache,target=/app/apps/web/.next/cache \
    APP_ENV=production APP_URL=https://build.invalid DATABASE_URL=postgres://build:build@localhost/build \
    AUTH_SECRET=build-only-secret-not-used-at-runtime-000000 ENCRYPTION_KEY=YnVpbGQtb25seS1rZXktbm90LXVzZWQtcnVudGltZSE= \
    AI_PROVIDER=fake NODE_OPTIONS=--max-old-space-size=$BUILD_HEAP_MB NEXT_BUILD_CPUS=$BUILD_CPUS \
    pnpm turbo build --filter=@marsa/web --filter=@marsa/worker --concurrency=1

# The built app without dependencies. .next/node_modules stays: Turbopack's links to external packages,
# which resolve against the dependencies layer.
FROM build AS app
RUN mkdir /out && tar -C /app --anchored --no-wildcards-match-slash --exclude=./node_modules \
    --exclude='./apps/*/node_modules' --exclude='./packages/*/node_modules' -cf - . | tar -C /out -xf -

# Only the manifests, so the install below is reused for as long as no dependency changes.
FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-bookworm-slim AS manifests
COPY . /src
RUN cd /src && mkdir /out && \
    find . -name node_modules -prune -o \( -name package.json -o -name pnpm-lock.yaml -o -name pnpm-workspace.yaml -o -name .npmrc \) -print | \
    xargs -I{} cp --parents {} /out

# The dependencies on the target platform, so native packages (argon2, esbuild, sharp) match it.
FROM base AS deps
COPY --from=manifests /out /app
RUN pnpm fetch --frozen-lockfile && pnpm install --frozen-lockfile --offline

# Two layers: the dependencies (about 1 GB, unchanged between most deploys, so neither pushed nor pulled
# again) and the app (the part a code change replaces).
FROM base AS runtime
ENV NODE_ENV=production
COPY --from=deps --chown=node:node /app /app
COPY --from=app --chown=node:node /out /app
# Local file storage (STORAGE_DRIVER=local, the offline demo): owned by the app's user, so a new volume
# mounted here can be written (B234). Azure uses Blob Storage and never writes here.
RUN mkdir -p /data/files && chown node:node /data/files
USER node

FROM runtime AS web
WORKDIR /app/apps/web
EXPOSE 3000
ENV PORT=3000 HOSTNAME=0.0.0.0
CMD ["node_modules/.bin/next", "start", "--port", "3000"]

FROM runtime AS worker
WORKDIR /app/apps/worker
EXPOSE 3001
CMD ["node", "dist/index.js"]

FROM runtime AS tools
WORKDIR /app
CMD ["pnpm", "db:migrate"]

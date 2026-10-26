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

FROM base AS build
# Dependencies first, so the layer is reused while only sources change.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
RUN pnpm fetch --frozen-lockfile
COPY . .
RUN pnpm install --frozen-lockfile --offline
ARG MARSA_VERSION=0.0.0
ARG MARSA_COMMIT=unknown
ENV MARSA_VERSION=$MARSA_VERSION MARSA_COMMIT=$MARSA_COMMIT
# The build needs a valid environment to import the config; these values exist only in this stage.
# One build at a time with a bounded heap: it fits a 2 GB Docker VM (a laptop's default).
RUN APP_ENV=production APP_URL=https://build.invalid DATABASE_URL=postgres://build:build@localhost/build \
    AUTH_SECRET=build-only-secret-not-used-at-runtime-000000 ENCRYPTION_KEY=YnVpbGQtb25seS1rZXktbm90LXVzZWQtcnVudGltZSE= \
    AI_PROVIDER=fake NODE_OPTIONS=--max-old-space-size=1536 NEXT_BUILD_CPUS=1 \
    pnpm turbo build --filter=@marsa/web --filter=@marsa/worker --concurrency=1

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app /app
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

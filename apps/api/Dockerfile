# syntax=docker/dockerfile:1

# ============================================================================
# @twinid/api — multi-stage image (closes audit F56)
#
# This is a pnpm WORKSPACE build: the context MUST be the repo root, not
# apps/api. Build from the repo root:
#
#   docker build -f apps/api/Dockerfile -t twinid-api .
#
# Runtime layout note: @twinid/db and @twinid/shared are consumed as
# TypeScript sources (their package.json "main" points at src/index.ts, and
# neither ships a build for consumers). `node dist/main.js` works because
# Node 24 type-strips .ts files, and pnpm links workspace packages by symlink
# so their real paths sit OUTSIDE node_modules (Node refuses to type-strip
# inside node_modules). Two consequences:
#   1. The base image must stay on Node >= 24 (do not downgrade to 20/22).
#   2. The runtime stage must preserve the workspace layout (root
#      node_modules + packages/* sources), NOT a flattened `pnpm deploy` copy.
#
# Debian slim (not alpine) so argon2's glibc N-API prebuild is used as-is.
# ============================================================================

FROM node:24-slim AS base
ENV PNPM_HOME="/pnpm" \
    PATH="/pnpm:$PATH" \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0
# corepack pins pnpm from the "packageManager" field in package.json.
RUN corepack enable
WORKDIR /app

# ----------------------------------------------------------------------------
# Stage: build — full install (dev deps included), compile db + api to dist
# ----------------------------------------------------------------------------
FROM base AS build

# Manifests first so the install layer caches until a dependency changes.
# ALL workspace manifests are required: pnpm maps every lockfile importer even
# for a filtered install.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/db/package.json packages/db/
COPY packages/shared/package.json packages/shared/
COPY packages/jobs/package.json packages/jobs/

RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "@twinid/api..."

# Sources for the api and its workspace deps only.
COPY packages/db packages/db
COPY packages/shared packages/shared
COPY packages/jobs packages/jobs
COPY apps/api apps/api

# db first (mirrors `pnpm -r build` topological order), then the api → dist.
RUN pnpm --filter @twinid/db build && pnpm --filter @twinid/api build

# ----------------------------------------------------------------------------
# Stage: prod-deps — clean production-only node_modules for the runtime
# ----------------------------------------------------------------------------
FROM base AS prod-deps

COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/db/package.json packages/db/
COPY packages/shared/package.json packages/shared/
COPY packages/jobs/package.json packages/jobs/

RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod --filter "@twinid/api..."

# ----------------------------------------------------------------------------
# Stage: runtime
# ----------------------------------------------------------------------------
FROM node:24-slim AS runtime

ENV NODE_ENV=production \
    PORT=4000

WORKDIR /app

# Workspace skeleton + prod node_modules (symlink layout preserved by COPY).
COPY --from=prod-deps --chown=node:node /app ./
# Workspace deps run from TypeScript source at runtime (see header note).
COPY --from=build --chown=node:node /app/packages/db/src packages/db/src
COPY --from=build --chown=node:node /app/packages/shared/src packages/shared/src
COPY --from=build --chown=node:node /app/packages/jobs/src packages/jobs/src
# The compiled API.
COPY --from=build --chown=node:node /app/apps/api/dist apps/api/dist

# cwd matters: the api loads dotenv relative to cwd. No .env ships in the
# image (.dockerignore) — in production ALL config comes from the environment
# (see DEPLOY.md for the required list; the app fail-fasts on missing prod
# secrets by design).
WORKDIR /app/apps/api

# Non-root: the official image's `node` user (uid 1000).
USER node

EXPOSE 4000

# /health is the cheap liveness probe (never touches the DB). Use /ready
# (DB-probing) for load-balancer target health, not here — a container that is
# alive but waiting on the DB should not be killed and restarted in a loop.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/main.js"]

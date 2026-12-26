# syntax=docker/dockerfile:1

# ============================================================================
# @twinid/api — multi-stage image (closes audit F56)
#
# This is a pnpm WORKSPACE build: the context MUST be the repo root, not
# apps/api. Build from the repo root:
#
#   docker build -f apps/api/Dockerfile -t twinid-api .
#
# Runtime layout note: the API build (apps/api/scripts/build.mjs) BUNDLES the
# workspace packages (@twinid/db, @twinid/shared, @twinid/jobs) into dist/, so the
# runtime needs only dist/, the broker-directory data file in seed/, and the API's
# own production node_modules. (Those packages are TypeScript sources with `.js`
# import specifiers, which plain `node` cannot resolve — do not go back to loading
# them from source at runtime.)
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

# Typecheck + bundle the API (workspace packages are inlined into dist/).
RUN pnpm --filter @twinid/api build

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
# The bundled API (workspace packages inlined) and the data file it reads.
COPY --from=build --chown=node:node /app/apps/api/dist apps/api/dist
COPY --from=build --chown=node:node /app/apps/api/seed apps/api/seed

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

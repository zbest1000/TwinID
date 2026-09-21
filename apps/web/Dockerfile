# syntax=docker/dockerfile:1

# ============================================================================
# @twinid/web — Next.js 14 (App Router) multi-stage image (closes audit F56)
#
# pnpm WORKSPACE build: the context MUST be the repo root, not apps/web.
# Build from the repo root:
#
#   docker build -f apps/web/Dockerfile \
#     --build-arg NEXT_PUBLIC_API_URL=https://api.example.com \
#     -t twinid-web .
#
# NEXT_PUBLIC_API_URL is a BUILD-TIME argument: Next.js inlines NEXT_PUBLIC_*
# values into the client bundle at `next build`. Changing it later requires a
# rebuild, not just a new env var. (next.config.js also reads it at runtime
# for the CSP connect-src header — the runtime ENV below keeps both in sync;
# override at run only in lockstep with a matching build.)
#
# next.config.js does not opt into `output: 'standalone'`, so the runtime
# keeps a real node_modules (production deps only) and runs `next start`.
# ============================================================================

FROM node:25-slim AS base
ENV PNPM_HOME="/pnpm" \
    PATH="/pnpm:$PATH" \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0
# corepack pins pnpm from the "packageManager" field in package.json.
RUN corepack enable
WORKDIR /app

# ----------------------------------------------------------------------------
# Stage: build — full install (dev deps: tailwind/postcss/types), next build
# ----------------------------------------------------------------------------
FROM base AS build

# ALL workspace manifests are required: pnpm maps every lockfile importer even
# for a filtered install.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/db/package.json packages/db/
COPY packages/shared/package.json packages/shared/
COPY packages/jobs/package.json packages/jobs/

RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "@twinid/web..."

COPY packages/shared packages/shared
COPY apps/web apps/web

ARG NEXT_PUBLIC_API_URL=http://localhost:4000
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL \
    NEXT_TELEMETRY_DISABLED=1

RUN pnpm --filter @twinid/web build

# ----------------------------------------------------------------------------
# Stage: prod-deps — production-only node_modules for `next start`
# ----------------------------------------------------------------------------
FROM base AS prod-deps

COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/db/package.json packages/db/
COPY packages/shared/package.json packages/shared/
COPY packages/jobs/package.json packages/jobs/

RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod --filter "@twinid/web..."

# ----------------------------------------------------------------------------
# Stage: runtime
# ----------------------------------------------------------------------------
FROM node:25-slim AS runtime

ARG NEXT_PUBLIC_API_URL=http://localhost:4000
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL \
    PORT=3000

WORKDIR /app

# Workspace skeleton + prod node_modules (symlink layout preserved by COPY).
COPY --from=prod-deps --chown=node:node /app ./
# @twinid/shared is linked by source (its "main" is src/index.ts); anything it
# contributes to pages is already bundled into .next, this keeps resolution sane.
COPY --from=build --chown=node:node /app/packages/shared/src packages/shared/src
# Build output + static assets + runtime config (headers/CSP).
COPY --from=build --chown=node:node /app/apps/web/.next apps/web/.next
COPY --from=build --chown=node:node /app/apps/web/public apps/web/public
COPY --from=build --chown=node:node /app/apps/web/next.config.js apps/web/next.config.js

WORKDIR /app/apps/web

# Non-root: the official image's `node` user (uid 1000).
USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# `next start` honors PORT. Invoked via node directly so no shell/pnpm is
# needed in the final image.
CMD ["node", "node_modules/next/dist/bin/next", "start"]

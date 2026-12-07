# Build context: monorepo root
# The landing is a static export (RNX-405, D533): the image only builds it; there is no server to run.
# Usage: docker build -f apps/landing/Dockerfile --build-arg NEXT_PUBLIC_CHAT_URL=https://chat.renovix.id --output type=local,dest=out .
# The build fails when NEXT_PUBLIC_CHAT_URL is missing: the sign-in and sign-up links are inlined at build time.

# ─── Stage 1a: Install dependencies from bun.lock ───
# Same Bun version as CI; alpine (musl) to match the node:alpine stages.
FROM mirror.gcr.io/oven/bun:1.3.11-alpine AS install
WORKDIR /app

# A frozen install of the workspace root needs every workspace manifest bun.lock lists.
COPY package.json bun.lock bunfig.toml ./
COPY apps/api/package.json ./apps/api/
COPY apps/api-e2e/package.json ./apps/api-e2e/
COPY apps/back-office/package.json ./apps/back-office/
COPY apps/chat/package.json ./apps/chat/
COPY apps/landing/package.json ./apps/landing/
COPY libs/ui/package.json ./libs/ui/

# --frozen-lockfile fails the build when bun.lock does not match the manifests.
# --linker hoisted gives the flat, npm-style node_modules the build and runtime stages expect.
RUN bun install --frozen-lockfile --ignore-scripts --linker hoisted

# ─── Stage 1b: Node base with the installed dependencies ───
FROM mirror.gcr.io/library/node:22-alpine AS deps
WORKDIR /app

COPY --from=install /app ./
COPY prisma/schema.prisma ./prisma/schema.prisma
COPY prisma.config.ts ./prisma.config.ts

# ─── Stage 2: Build ───
FROM deps AS builder

COPY . .
COPY --from=deps /app/node_modules ./node_modules

ARG NEXT_PUBLIC_CHAT_URL
ENV NEXT_PUBLIC_CHAT_URL=${NEXT_PUBLIC_CHAT_URL}
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production

RUN cd apps/landing && npx next build

# ─── Stage 3: The exported site only ───
# `docker build --output` writes these files to the host (out/), for the S3 sync in RNX-414.
FROM scratch AS export
COPY --from=builder /app/apps/landing/out /

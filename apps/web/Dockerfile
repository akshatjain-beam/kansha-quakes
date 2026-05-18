# Multi-stage build for the Next.js web app.
# Output: small standalone container (~150 MB).

FROM node:22-alpine AS deps
RUN apk add --no-cache libc6-compat
WORKDIR /workspace
RUN corepack enable && corepack prepare pnpm@10.22.0 --activate

# Copy workspace files for proper symlink resolution.
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY packages/db/package.json packages/db/
COPY packages/shared/package.json packages/shared/
COPY packages/telegram/package.json packages/telegram/

RUN pnpm install --frozen-lockfile

FROM node:22-alpine AS builder
WORKDIR /workspace
RUN corepack enable && corepack prepare pnpm@10.22.0 --activate
COPY --from=deps /workspace/node_modules ./node_modules
COPY --from=deps /workspace/apps/web/node_modules ./apps/web/node_modules
COPY --from=deps /workspace/packages/db/node_modules ./packages/db/node_modules
COPY --from=deps /workspace/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=deps /workspace/packages/telegram/node_modules ./packages/telegram/node_modules
COPY . .

# Build the workspace packages first, then the web app.
RUN pnpm --filter @kansha/shared --filter @kansha/db --filter @kansha/telegram build
RUN pnpm --filter @kansha/web build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nextjs

# Standalone output bundles only what the server needs.
COPY --from=builder /workspace/apps/web/.next/standalone ./
COPY --from=builder /workspace/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder /workspace/apps/web/public ./apps/web/public 2>/dev/null || true

USER nextjs
EXPOSE 3000
CMD ["node", "apps/web/server.js"]

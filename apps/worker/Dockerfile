# Multi-stage build for the Node worker.

FROM node:22-alpine AS deps
RUN apk add --no-cache libc6-compat
WORKDIR /workspace
RUN corepack enable && corepack prepare pnpm@10.22.0 --activate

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
COPY --from=deps /workspace/apps/worker/node_modules ./apps/worker/node_modules
COPY --from=deps /workspace/packages/db/node_modules ./packages/db/node_modules
COPY --from=deps /workspace/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=deps /workspace/packages/telegram/node_modules ./packages/telegram/node_modules
COPY . .

# Build all TypeScript to JS (workspace packages + worker).
RUN pnpm --filter @kansha/shared --filter @kansha/db --filter @kansha/telegram build
RUN pnpm --filter @kansha/worker build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
RUN corepack enable && corepack prepare pnpm@10.22.0 --activate
RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 worker

# Copy the entire workspace; we need pnpm-resolved node_modules + dist outputs.
COPY --from=builder /workspace/package.json /workspace/pnpm-workspace.yaml /workspace/pnpm-lock.yaml /workspace/.npmrc ./
COPY --from=builder /workspace/node_modules ./node_modules
COPY --from=builder /workspace/apps/worker/package.json ./apps/worker/
COPY --from=builder /workspace/apps/worker/dist ./apps/worker/dist
COPY --from=builder /workspace/apps/worker/node_modules ./apps/worker/node_modules
COPY --from=builder /workspace/packages/shared/package.json ./packages/shared/
COPY --from=builder /workspace/packages/shared/dist ./packages/shared/dist
COPY --from=builder /workspace/packages/db/package.json ./packages/db/
COPY --from=builder /workspace/packages/db/dist ./packages/db/dist
COPY --from=builder /workspace/packages/db/migrations ./packages/db/migrations
COPY --from=builder /workspace/packages/db/node_modules ./packages/db/node_modules
COPY --from=builder /workspace/packages/telegram/package.json ./packages/telegram/
COPY --from=builder /workspace/packages/telegram/dist ./packages/telegram/dist

USER worker
CMD ["node", "apps/worker/dist/index.js"]

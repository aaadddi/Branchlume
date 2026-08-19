# Production image for the Next.js app. The BullMQ sync worker has its own
# image (Dockerfile.worker) — see that file for why the two are deliberately
# separate deploys rather than one container running both.
#
# Build:  docker build -t branchlume-web .
# Run:    docker run -p 3000:3000 --env-file .env branchlume-web
#
# Uses Next's `output: "standalone"` (next.config.ts) so the runtime stage
# ships only the traced server + its real dependency subset, instead of the
# whole node_modules tree.

FROM node:26-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# --ignore-scripts: package.json's `postinstall` runs `prisma generate`, which
# needs prisma/schema.prisma — not copied yet at this layer, and copying it
# here would bust the dependency cache on every schema edit. Generation
# happens explicitly in the builder stage below instead.
RUN npm ci --ignore-scripts

FROM node:26-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Placeholder, never used to connect: prisma.config.ts resolves
# env("DATABASE_URL") when the config module loads, so `prisma generate` fails
# without it — and `next build` imports the module graph, where PrismaClient
# throws at import time on a missing URL. Neither step opens a connection.
# instrumentation.ts's assertRequiredEnv() runs at server start, not build, so
# the real value is injected by the platform at runtime.
ENV DATABASE_URL="postgresql://placeholder:placeholder@localhost:5432/placeholder"
ENV NEXT_TELEMETRY_DISABLED=1
# Must run before `next build` — the app imports from src/generated/prisma,
# which is gitignored and therefore absent from the build context.
RUN npx prisma generate
RUN npm run build

FROM node:26-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

# Official Node images ship a non-root `node` user (uid 1000).
USER node

# standalone bundles a minimal server.js plus only the node_modules it traced.
COPY --from=builder --chown=node:node /app/.next/standalone ./
# Neither of these is included in standalone (they're expected to be CDN-served
# in Vercel-style deploys); copied in so the single container serves them too.
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
COPY --from=builder --chown=node:node /app/public ./public

EXPOSE 3000
ENV PORT=3000
# 0.0.0.0, not the default localhost — otherwise the server is unreachable
# from outside the container.
ENV HOSTNAME=0.0.0.0

CMD ["node", "server.js"]

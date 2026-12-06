# syntax=docker/dockerfile:1

# Node 22.12+ is required: Nest packages are ESM-only and load through require(esm)
ARG NODE_VERSION=22-alpine

# --- deps: all dependencies, cached until package-lock.json changes ---
FROM node:${NODE_VERSION} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# --- build: Prisma client + TypeScript -> dist/ ---
# Also used by docker-compose to run migrations (it has the prisma CLI and prisma/)
FROM deps AS build
COPY . .
# prisma.config.ts reads DATABASE_URL; generate does not connect, so a placeholder is enough
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build npx prisma generate \
 && npm run build

# --- prod-deps: runtime dependencies only ---
FROM node:${NODE_VERSION} AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# --- runtime: small image, non-root user ---
FROM node:${NODE_VERSION} AS runtime
ENV NODE_ENV=production \
    APP_ENV=prod \
    APP_PORT=3000
WORKDIR /app
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${APP_PORT}/health" > /dev/null || exit 1
CMD ["node", "dist/main.js"]

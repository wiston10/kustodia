# API de Kustodia. Se construye desde la raíz del repo:  docker build -f apps/api/Dockerfile .
FROM oven/bun:1-alpine AS build
WORKDIR /repo
COPY package.json bun.lock ./
COPY apps/api/package.json apps/api/
COPY packages/shared/package.json packages/shared/
RUN bun install --frozen-lockfile --filter @kustodia/api --filter @kustodia/shared
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN cd apps/api && bun run build

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production MIGRATIONS_DIR=/app/migrations
COPY apps/api/package.json ./package.json
# Solo dependencias de ejecución; @kustodia/shared ya va dentro del bundle
RUN node -e "const p=require('./package.json');delete p.devDependencies;delete p.dependencies['@kustodia/shared'];require('fs').writeFileSync('package.json',JSON.stringify(p))" \
 && npm install --omit=dev --no-audit --no-fund
COPY --from=build /repo/apps/api/dist ./dist
COPY db/migrations ./migrations
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:4000/api/v1/health || exit 1
CMD ["sh", "-c", "node dist/migrate.js && node dist/server.js"]

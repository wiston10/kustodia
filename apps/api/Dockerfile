# API de Kustodia. Se construye desde la raíz del repo:  docker build -f apps/api/Dockerfile .
FROM node:22-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json ./
# Todos los package.json del workspace para que npm ci respete el package-lock.json
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN npm ci --no-audit --no-fund
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN npm run build -w @kustodia/api

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production MIGRATIONS_DIR=/app/migrations
COPY apps/api/package.json ./package.json
# Solo dependencias de ejecución; @kustodia/shared ya va dentro del bundle
RUN node -e "const p=require('./package.json');delete p.devDependencies;delete p.dependencies['@kustodia/shared'];require('fs').writeFileSync('package.json',JSON.stringify(p))" \
 && npm install --omit=dev --no-audit --no-fund
COPY --from=build /repo/apps/api/dist ./dist
COPY --chown=node:node db/migrations ./migrations
RUN chmod -R a+rX /app/migrations
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:4000/api/v1/health || exit 1
CMD ["sh", "-c", "node dist/migrate.js && node dist/server.js"]

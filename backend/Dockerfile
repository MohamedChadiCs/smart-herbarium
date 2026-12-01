# Multi-stage build. NOT yet exercised in this project's CI/sandbox (no Docker available there): treat as a starting point and test it.
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY shared ./shared
COPY backend ./backend
RUN npm ci
RUN npm run build -w backend

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production STORAGE_DIR=/data/storage
COPY package.json package-lock.json ./
COPY shared/package.json ./shared/
COPY backend/package.json ./backend/
RUN npm ci --omit=dev && mkdir -p /data/storage && chown -R node:node /data
COPY --from=build /app/backend/dist ./backend/dist
COPY backend/migrations ./backend/migrations
COPY backend/assets ./backend/assets
USER node
WORKDIR /app/backend
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/server.js"]
